// On a computer: adds songs and works through them one at a time: a draft chart from the full
// mix within moments, then separation and the final chart in the background. On the phone: loads finished songs.
import { useSyncExternalStore } from "react";
import type { Chart } from "./analysis/chart";
import type { Corrections, Stems } from "./analysis/rhythm";
import { STATES, type Posteriors } from "./analysis/chords";
import type { ChartReply, ChartRequest } from "./analysis/worker";
import { RATE } from "./audio/engine";
import { separate } from "./analysis/separate";
import { EXTENSION, KINDS, pack, unpack } from "./bundle";
import { isPhone } from "./native";
import { forAnalysis, fromInt16, readInt16, toInt16 } from "./pcm";
import * as store from "./store";
import type { Song } from "./store";

const MAX_MINUTES = 10; // the decoded song has to fit in a phone's memory
const models = new URL("models/", document.baseURI).href;

export interface Work { id: string; stage: string; progress: number | null }
interface State { songs: Song[] | null; work: Work | null; loading: string | null; error: string | null }
let state: State = { songs: null, work: null, loading: null, error: null };
const listeners = new Set<() => void>();
function set(patch: Partial<State>) { state = { ...state, ...patch }; listeners.forEach(f => f()); }
export const useLibrary = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => state);
export const clearError = () => set({ error: null });

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong with this song.");

async function save(song: Song) {
  await store.putSong(song);
  set({ songs: await store.allSongs() });
}

export async function decode(id: string): Promise<AudioBuffer> {
  const file = await store.getFile(id, "source");
  if (!file) throw new Error("This song's audio is missing. Delete it and add it again.");
  try {
    return await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("That file could not be read as audio.");
  }
}
const channels = (b: AudioBuffer) => [b.getChannelData(0), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)];

let worker: Worker | null = null, last: Promise<unknown> = Promise.resolve();
/** Requests are answered strictly in turn. */
function chartWith(req: Omit<ChartRequest, "models">): Promise<{ chart: Chart; posteriors: Posteriors }> {
  const run = () => new Promise<{ chart: Chart; posteriors: Posteriors }>((resolve, reject) => {
    worker ??= new Worker(new URL("./analysis/worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<ChartReply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data));
    worker.onerror = () => { worker = null; reject(new Error("The analysis stopped unexpectedly. Try again.")); };
    worker.postMessage({ models, ...req } satisfies ChartRequest);
  });
  const p = last.then(run, run);
  last = p;
  return p;
}
const NONE: Corrections = { bpmScale: 1, downbeatShift: 0 };

async function process(song: Song) {
  const step = (stage: string, progress: number | null = null) => set({ work: { id: song.id, stage, progress } });
  // Work that keeps dying must not take the app down on every start.
  if ((song.tries ?? 0) >= 3) throw new Error("Work on this song keeps getting cut off, probably for lack of memory. Close other programs, then try again.");
  song = { ...song, tries: (song.tries ?? 0) + 1 };
  await store.putSong(song);
  if (song.status === "new") {
    step("Reading the song");
    const mix = await decode(song.id);
    if (mix.duration < 10) throw new Error("The song needs to be at least 10 seconds long.");
    if (mix.duration > MAX_MINUTES * 60) throw new Error(`Songs can be up to ${MAX_MINUTES} minutes long.`);
    step("Finding chords and beat");
    const { chart } = await chartWith({ source: "mix", corrections: NONE, stems: { harmonic: forAnalysis(channels(mix)), bass: null, drums: null } });
    // Back to the queue: other new songs get their draft before this one is separated.
    return save({ ...song, status: "draft", chart, tries: 0 });
  }
  step("Separating the guitar", 0);
  const parts = await separate(toInt16(...channels(await decode(song.id))), models, f => step("Separating the guitar", f));
  step("Finishing the chart");
  const stems: Stems = {
    harmonic: forAnalysis(fromInt16(parts.harmonic, 2)), bass: forAnalysis(fromInt16(parts.bass, 1)), drums: forAnalysis(fromInt16(parts.drums, 1)),
  };
  const { chart, posteriors } = await chartWith({ source: "stems", corrections: NONE, stems });
  // The song may have been deleted while this was running.
  if (!(await store.getSong(song.id))) return;
  const pcm = (x: Int16Array) => new Blob([x as Int16Array<ArrayBuffer>]);
  await store.putFiles(song.id, {
    guitar: pcm(parts.harmonic), bass: pcm(toInt16(stems.bass!)), drums: pcm(toInt16(stems.drums!)),
    posteriors: new Blob([posteriors.logp as Float32Array<ArrayBuffer>]),
  });
  await save({ ...song, status: "ready", chart, tries: 0 });
}

let busy = false;
async function work() {
  if (busy) return;
  busy = true;
  for (;;) {
    const songs = await store.allSongs();
    // A playable draft for every song comes before separating any of them.
    const next = songs.findLast(s => s.status === "new") ?? songs.findLast(s => s.status === "draft");
    if (!next) break;
    try { await process(next); } catch (e) {
      console.error(e);
      const now = await store.getSong(next.id);
      if (now) await save({ ...now, status: "failed", error: message(e) });
    }
  }
  busy = false;
  set({ work: null });
}

export async function start() {
  try {
    set({ songs: await store.allSongs() });
    void navigator.storage?.persist?.();
    if (!isPhone) void work(); // carry on with anything interrupted last time
  } catch (e) { set({ songs: [], error: message(e) }); }
}

export async function addSong(file: File) {
  try {
    const data = await file.arrayBuffer(), hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    const id = Array.from(hash.slice(0, 8), b => b.toString(16).padStart(2, "0")).join("");
    const known = await store.getSong(id);
    if (known && known.status !== "failed") return set({ error: `"${known.title}" is already in your songs.` });
    await store.putFiles(id, { source: new Blob([data], { type: file.type }) });
    await save({ id, title: file.name.replace(/\.[^.]+$/, "").slice(0, 200) || "Untitled", added: Date.now(), status: "new" });
    void work();
  } catch (e) { set({ error: message(e) }); }
}
/** Takes song files saved by the laptop app. */
export async function loadSongs(picked: File[]) {
  for (const f of picked) {
    set({ loading: f.name });
    try {
      const { song, files } = await unpack(f);
      await store.putFiles(song.id, files);
      await save({ ...song, added: Date.now(), status: "ready" });
    } catch (e) { set({ error: `${f.name}: ${message(e)}` }); }
  }
  set({ loading: null });
}
/** Saves a finished song as one file to copy to the phone. */
export async function saveForPhone(song: Song) {
  try {
    const files = {} as Record<store.FileKind, Blob>;
    for (const k of KINDS) {
      const b = await store.getFile(song.id, k);
      if (!b) throw new Error("Part of this song is missing. Delete it and add it again.");
      files[k] = b;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(pack(song, files));
    a.download = (song.title.replace(/[^\p{L}\p{N} ._()-]+/gu, " ").trim() || "song") + EXTENSION;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  } catch (e) { set({ error: message(e) }); }
}
export async function retry(song: Song) {
  await save({ ...song, status: song.chart ? "draft" : "new", error: undefined, tries: 0 });
  void work();
}
export async function removeSong(id: string) {
  await store.deleteSong(id);
  localStorage.removeItem(`settings/${id}`);
  set({ songs: await store.allSongs() });
}

/** The separated guitar, left and right, or null while the song is a draft. */
export async function guitarOf(id: string): Promise<Float32Array<ArrayBuffer>[] | null> {
  const blob = await store.getFile(id, "guitar");
  if (!blob) return null;
  return fromInt16(await readInt16(blob), 2);
}

/** Re-chart with the player's beat corrections; no re-separation needed. */
export async function correct(song: Song, corrections: Corrections): Promise<Song> {
  const [g, b, d, p] = await Promise.all((["guitar", "bass", "drums", "posteriors"] as const).map(k => store.getFile(song.id, k)));
  if (!g || !b || !d || !p) throw new Error("Wait until the guitar has been separated.");
  const logp = new Float32Array(await p.arrayBuffer());
  const { chart } = await chartWith({
    source: "stems", corrections, posteriors: { logp, frames: logp.length / STATES },
    stems: { harmonic: forAnalysis(fromInt16(await readInt16(g), 2)), bass: fromInt16(await readInt16(b), 1)[0], drums: fromInt16(await readInt16(d), 1)[0] },
  });
  const next = { ...song, chart };
  await save(next);
  return next;
}

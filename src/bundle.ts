// A finished song as one file, to carry it from the laptop to the phone.
// Layout: "OPNCHRDS", header length (u32 LE), JSON header, then the parts.
import type { FileKind, Song } from "./store";

const MAGIC = "OPNCHRDS", DAMAGED = "That song file is incomplete. Copy it to this device again.";
export const KINDS: FileKind[] = ["source", "guitar", "bass", "drums", "posteriors"];
export const EXTENSION = ".openchords";
interface Header { version: 1; song: Pick<Song, "id" | "title" | "chart">; parts: { kind: FileKind; type: string; size: number }[] }

export function pack(song: Song, files: Record<FileKind, Blob>): Blob {
  const header: Header = {
    version: 1, song: { id: song.id, title: song.title, chart: song.chart },
    parts: KINDS.map(kind => ({ kind, type: files[kind].type, size: files[kind].size })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header)), length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, json.length, true);
  return new Blob([MAGIC, length.buffer, json, ...KINDS.map(k => files[k])], { type: "application/octet-stream" });
}

export async function unpack(file: Blob): Promise<{ song: Header["song"]; files: Record<FileKind, Blob> }> {
  const head = await file.slice(0, 12).arrayBuffer();
  // Files saved before the app was renamed differ only in their first 8 bytes.
  if (![MAGIC, "GTRGUIDE"].includes(new TextDecoder().decode(head.slice(0, 8)))) throw new Error(`That is not an OpenChords song. Choose a file ending in ${EXTENSION}, saved from the laptop app.`);
  if (head.byteLength < 12) throw new Error(DAMAGED);
  const start = 12 + new DataView(head).getUint32(8, true);
  let h: Header;
  try { h = JSON.parse(await file.slice(12, start).text()); } catch { throw new Error(DAMAGED); }
  if (h.version !== 1 || h.song.chart?.version !== 2) throw new Error("That song was saved by a different version of OpenChords. Save it again from the laptop app.");
  if (!/^[0-9a-f]{16}$/.test(h.song.id) || KINDS.some(k => !h.parts.some(p => p.kind === k))
    || start + h.parts.reduce((s, p) => s + p.size, 0) !== file.size) throw new Error(DAMAGED);
  const files = {} as Record<FileKind, Blob>;
  let at = start;
  for (const p of h.parts) {
    // Read now: on Android the picked file may not be readable later.
    files[p.kind] = new Blob([await file.slice(at, at + p.size).arrayBuffer()], { type: p.type });
    at += p.size;
  }
  return { song: h.song, files };
}

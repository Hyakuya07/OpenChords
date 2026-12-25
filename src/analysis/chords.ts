// BTC chord recogniser (Park et al., ISMIR 2019): features and decoding.
// The network itself is passed in, so it can run on any ONNX runtime.
import { SR, cqt } from "./dsp";
import { QUALITIES, type Chord, type Quality } from "./music";

const WIN = SR * 10, STEPS = 108, BINS = 144;
const MEAN = -2.2279878897355596, STD = 1.7191329394436938;
export const FRAME_S = 10 / STEPS;
const VOCAB = ["min", "maj", "dim", "aug", "min6", "maj6", "min7", "minmaj7", "maj7", "7", "dim7", "hdim7", "sus2", "sus4"];
// What a guitarist is asked to fret: rare colours fold into the nearest shape.
const FOLD: Record<string, Quality> = { min6: "min", maj6: "maj", minmaj7: "min", aug: "maj", dim7: "dim", hdim7: "dim" };
export const NONE = 12 * QUALITIES.length;
export const STATES = NONE + 1;

export const unpack = (s: number): Chord | null =>
  s === NONE ? null : { root: Math.floor(s / QUALITIES.length), quality: QUALITIES[s % QUALITIES.length] };

/** Runs the network on one [1, 108, 144] block, returning [108 * 170] probabilities. */
export type ChordNet = (x: Float32Array) => Promise<Float32Array>;

export interface Posteriors { frames: number; logp: Float32Array }

export async function chordPosteriors(y: Float32Array, net: ChordNet, progress = (_: number) => {}): Promise<Posteriors> {
  const frames = Math.ceil(y.length / SR / FRAME_S), logp = new Float32Array(frames * STATES);
  const target = Array.from({ length: 170 }, (_, i) => {
    if (i >= 168) return NONE;
    const q = VOCAB[i % 14];
    return Math.floor(i / 14) * QUALITIES.length + QUALITIES.indexOf(FOLD[q] ?? (q as Quality));
  });
  const row = new Float64Array(STATES), chunks = Math.ceil(y.length / WIN);
  for (let c = 0; c < chunks; c++) {
    const block = new Float32Array(WIN);
    block.set(y.subarray(c * WIN, (c + 1) * WIN));
    const { data } = cqt(block, { fmin: 32.70319566257483, bins: BINS, perOctave: 24, hop: 2048 });
    const x = new Float32Array(STEPS * BINS);
    for (let i = 0; i < x.length; i++) x[i] = (Math.log(data[i] + 1e-6) - MEAN) / STD;
    const p = await net(x);
    for (let t = 0; t < STEPS && c * STEPS + t < frames; t++) {
      row.fill(0);
      for (let i = 0; i < 170; i++) row[target[i]] += p[t * 170 + i];
      for (let s = 0; s < STATES; s++) logp[(c * STEPS + t) * STATES + s] = Math.log(row[s] + 1e-6);
    }
    progress((c + 1) / chunks);
  }
  return { frames, logp };
}

/** Viterbi over beats; cost[i] is the price of a new chord starting on beat i. */
export function decodeChords({ frames, logp }: Posteriors, beats: ArrayLike<number>, cost: number[]): number[] {
  const n = beats.length - 1;
  const edge = Array.from(beats, b => Math.min(frames, Math.max(0, Math.round(b / FRAME_S))));
  let score = new Float64Array(STATES);
  const back: Int16Array[] = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let s = 1; s < STATES; s++) if (score[s] > score[best]) best = s;
    const jump = i ? score[best] - cost[i] : -Infinity, next = new Float64Array(STATES), b = new Int16Array(STATES);
    for (let s = 0; s < STATES; s++) {
      b[s] = score[s] >= jump ? s : best;
      next[s] = Math.max(score[s], jump);
      for (let f = edge[i]; f < Math.min(frames, Math.max(edge[i + 1], edge[i] + 1)); f++) next[s] += logp[f * STATES + s];
    }
    score = next;
    back.push(b);
  }
  let s = score.indexOf(Math.max(...score));
  const path = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) { path[i] = s; s = back[i][s]; }
  return path;
}

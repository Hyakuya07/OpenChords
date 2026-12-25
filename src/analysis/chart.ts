// Stems in, playable chart out. No DOM, no storage: runs in a worker or in tests.
import { SR, estimateTuning } from "./dsp";
import { NONE, decodeChords, unpack, type Posteriors } from "./chords";
import { chooseCapo, chordTones, findKey, type Chord, type Key, type Quality, type Weighted } from "./music";
import { analyzeRhythm, slotTimes, type Corrections, type Stems } from "./rhythm";
import { buildStrums, type PatternSlot, type Strum } from "./strums";
import { transcribe } from "./notes";

export interface ChordSpan extends Chord { t: number; end: number; beat: number }
export interface NoteEvent { t: number; midi: number[] }
export interface Chart {
  version: 2;
  /** "mix": quick look from the full recording. "stems": after separation. */
  source: "mix" | "stems";
  duration: number;
  bpm: number;
  subdivision: number;
  beatsPerBar: number;
  beats: number[];
  bars: number[];
  key: Key;
  /** Most likely capo on the recording. */
  capo: number;
  tuningCents: number;
  pattern: PatternSlot[];
  chords: ChordSpan[];
  strums: Strum[];
  notes: NoteEvent[];
  corrections: Corrections;
}

const PLAIN: Partial<Record<Quality, Quality>> = { "7": "maj", maj7: "maj", min7: "min" };

/** One colour per root: a chord that flickers C/Cmaj7 is one grip. */
function simplify(path: number[]): (Chord | null)[] {
  const count = new Map<string, number>(), id = (r: number, q: Quality) => `${r}${q}`;
  const seq = path.map(unpack);
  for (const c of seq) if (c) count.set(id(c.root, c.quality), (count.get(id(c.root, c.quality)) ?? 0) + 1);
  return seq.map(c => {
    const plain = c && PLAIN[c.quality];
    if (!c || !plain) return c;
    const n = count.get(id(c.root, c.quality))!;
    return n <= 1.5 * (count.get(id(c.root, plain)) ?? 0) ? { root: c.root, quality: plain } : c;
  });
}

const same = (a: Chord | null, b: Chord | null) => a === b || (!!a && !!b && a.root === b.root && a.quality === b.quality);

export function makeChart(stems: Stems, posteriors: Posteriors, source: Chart["source"],
  corrections: Corrections = { bpmScale: 1, downbeatShift: 0 }): Chart {
  const grid = analyzeRhythm(stems, posteriors, corrections), n = grid.beats.length;
  const cost = new Array<number>(n).fill(8);
  grid.bars.forEach((b, i) => {
    cost[b] = 2;
    if (b + 2 < (grid.bars[i + 1] ?? n)) cost[b + 2] = 4;
  });
  const path = decodeChords(posteriors, grid.beats, cost);
  path.push(path[path.length - 1] ?? NONE);
  const seq = simplify(path);

  const chords: ChordSpan[] = [], chordAt = new Array<number>(n).fill(-1), weights: Weighted[] = [];
  for (let i = 0; i < n;) {
    const c = seq[i];
    let j = i;
    while (j < n && same(seq[j], c)) j++;
    if (c) {
      chordAt.fill(chords.length, i, j);
      chords.push({ ...c, t: grid.beats[i], end: grid.beats[Math.min(j, n - 1)], beat: i });
      const w = weights.find(x => same(x.chord, c));
      if (w) w.weight += j - i; else weights.push({ chord: c, weight: j - i });
    }
    i = j;
  }

  const { strums, pattern } = buildStrums(stems.harmonic, grid, chordAt);
  const tuning = estimateTuning(stems.harmonic.subarray(0, 90 * SR)), slots = slotTimes(grid.beats, grid.subdivision);
  // Chord tone > scale tone > anything else: settles close calls only.
  const total = weights.reduce((s, w) => s + w.weight, 0), scale = new Array<number>(12).fill(0);
  for (const w of weights) for (const p of chordTones(w.chord)) scale[p] += w.weight;
  const tones = chords.map(c => new Set(chordTones(c)));
  const picked = transcribe(stems.harmonic, slots, tuning, (k, pc) => {
    const c = chordAt[Math.floor(k / grid.subdivision)];
    return c >= 0 && tones[c].has(pc) ? 1 : scale[pc] > 0.05 * total ? 0.7 : 0.45;
  });
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return {
    version: 2, source, duration: stems.harmonic.length / SR, bpm: Math.round(grid.bpm * 100) / 100,
    subdivision: grid.subdivision, beatsPerBar: grid.beatsPerBar, beats: grid.beats.map(round), bars: grid.bars,
    key: findKey(weights), capo: chooseCapo(weights), tuningCents: Math.round(100 * tuning), pattern,
    chords: chords.map(c => ({ ...c, t: round(c.t), end: round(c.end) })),
    strums: strums.map(s => ({ ...s, t: round(s.t) })),
    notes: slots.map((t, k) => ({ t: round(t), midi: picked[k] })).filter(e => e.midi.length), corrections,
  };
}

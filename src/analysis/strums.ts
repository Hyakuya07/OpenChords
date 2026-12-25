// Strumming pattern: which slots are struck, how hard, and which way.
import { FPS, mean, median, onsetEnvelope, percentile } from "./dsp";
import { LAG, peakNear, slotTimes, type Grid } from "./rhythm";

export type Direction = "D" | "U";
export interface PatternSlot { dir: Direction; accent: number }
export interface Strum { t: number; bar: number; slot: number; dir: Direction; accent: number; chord: number }

/**
 * Pendulum rule: the hand swings steadily, so position fixes direction. A
 * triplet beat is counted down-down-up so every beat starts with a downstroke.
 */
export const direction = (slot: number, sub: number): Direction =>
  sub === 3 ? (slot % 3 === 2 ? "U" : "D") : slot % 2 ? "U" : "D";

function correlation(a: number[], b: number[]): number {
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((v, i) => { ab += (v - ma) * (b[i] - mb); aa += (v - ma) ** 2; bb += (b[i] - mb) ** 2; });
  return ab / (Math.sqrt(aa * bb) + 1e-12);
}

/**
 * Typical strength of each slot in a bar; 0 where the hand misses. Folding the
 * whole song onto one bar is what makes this robust: bleed and separation gaps
 * vary from bar to bar, the strumming hand does not.
 */
export function findPattern(strength: number[], g: Grid): number[] {
  const { subdivision: sub, beatsPerBar: bpb } = g, k = sub * bpb;
  const rows: number[][] = [];
  g.bars.forEach((b, i) => {
    const end = g.bars[i + 1] ?? g.beats.length - 1, row = strength.slice(b * sub, b * sub + k);
    if (end - b === bpb && row.length === k) rows.push(row);
  });
  if (!rows.length) return Array.from({ length: k }, (_, j) => (j % sub ? 0 : 1));
  const level = rows.map(mean), typical = median(level);
  const active = rows.filter((_, i) => level[i] >= 0.5 * typical);
  let med = Array.from({ length: k }, (_, j) => median(active.map(r => r[j])));
  // Most patterns repeat every half bar; share evidence between the halves.
  if (bpb === 4) {
    const a = med.slice(0, k / 2), b = med.slice(k / 2);
    if (correlation(a, b) > 0.85) med = med.map((_, j) => (a[j % (k / 2)] + b[j % (k / 2)]) / 2);
  }
  // Bleed and pads raise a constant floor under every slot; judge what is above.
  const low = Math.min(...med), top = Math.max(...med), above = med.map(v => v - low);
  const ref = 0.5 * (Math.max(...above) + percentile(above, 75)) + 1e-9;
  const out = med.map((v, j) => (above[j] >= 0.27 * ref ? v / (top + 1e-9) : 0));
  out[0] = Math.max(out[0], 0.6);
  return out;
}

/** chordAt[beat] is an index into the chart's chord list, or -1. */
export function buildStrums(harmonic: Float32Array, g: Grid, chordAt: number[]): { strums: Strum[]; pattern: PatternSlot[] } {
  const env = onsetEnvelope(harmonic), sub = g.subdivision, times = slotTimes(g.beats, sub);
  const s = times.map(t => peakNear(env, Math.round((t + LAG) * FPS))), pat = findPattern(s, g);
  const ends = g.bars.map((_, i) => g.bars[i + 1] ?? g.beats.length - 1);
  const level = g.bars.map((a, i) => mean(s.slice(a * sub, ends[i] * sub))), typical = median(level);
  const strums: Strum[] = [];
  g.bars.forEach((a, bar) => {
    // Held or stopped bar: strike only when the chord moves.
    const ringing = level[bar] < 0.4 * typical;
    for (let j = 0; j < (ends[bar] - a) * sub; j++) {
      const beat = a + Math.floor(j / sub), chord = chordAt[beat] ?? -1;
      if (chord < 0) continue;
      const fresh = j % sub === 0 && (j === 0 || chordAt[beat - 1] !== chord), w = ringing ? 0 : pat[j] ?? 0;
      if (w > 0 || fresh) strums.push({ t: times[a * sub + j], bar, slot: j, dir: direction(j, sub), accent: Math.max(w, fresh ? 0.6 : 0), chord });
    }
  });
  return { strums, pattern: pat.map((accent, j) => ({ dir: direction(j, sub), accent })) };
}

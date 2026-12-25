// Note transcription for the tab view: harmonic-sum salience on a constant-Q
// spectrum, read at each strum slot. Reports only clearly struck notes.
import { SR, cqt, percentile } from "./dsp";

const HOP = 256, LOW = 40, HIGH = 79, PER = 3, ROWS = HIGH - LOW + 32, N = HIGH - LOW + 1;
const OFFSETS = [0, 12, 19, 24, 28, 31];
// Tuned for the best balance of ghost and missed notes on synthetic guitar.
const MIN_FUNDAMENTAL = 0.1, MIN_RISE = 0.25, MIN_RELATIVE = 0.8, DECAY = 0.9;

function pick(after: Float64Array, before: Float64Array, floor: number, limit: number, prior: (pc: number) => number): number[] {
  // Work on what is new since before the attack, so ringing strings drop out.
  const fresh = after.map((v, i) => Math.max(0, v - before[i])), res = Float64Array.from(fresh);
  const top = Math.max(...fresh), out: number[] = [];
  let first = 0;
  for (let round = 0; round < limit; round++) {
    let p = -1, best = 0;
    for (let i = 0; i < N; i++) {
      const peak = after[i] >= (after[i - 1] ?? 0) && after[i] >= after[i + 1];
      if (!peak || res[i] < MIN_FUNDAMENTAL * top || fresh[i] <= MIN_RISE * after[i] || after[i] <= floor) continue;
      let s = 0;
      OFFSETS.forEach((o, h) => { s += Math.sqrt(res[i + o]) * 0.75 ** h; });
      s *= prior((LOW + i) % 12);
      if (s > best) { best = s; p = i; }
    }
    if (p < 0 || (first && best < MIN_RELATIVE * first)) break;
    first ||= best;
    out.push(p + LOW);
    for (let i = Math.max(0, p - 1); i <= p + 1; i++) res[i] = 0;
    OFFSETS.forEach((o, h) => { if (h) res[p + o] = Math.max(0, res[p + o] - fresh[p] * DECAY ** h); });
  }
  return out;
}

/** MIDI pitches struck at each slot, strongest first. prior weighs pitch classes by harmony. */
export function transcribe(y: Float32Array, slots: number[], tuning = 0, prior: (slot: number, pc: number) => number = () => 1, limit = 2): number[][] {
  const bins = ROWS * PER;
  const { frames, data } = cqt(y, { fmin: 440 * 2 ** ((LOW - 69 + tuning) / 12), bins, perOctave: 12 * PER, hop: HOP, filterScale: 0.8 });
  const mag = new Float32Array(frames * ROWS), peak = new Float32Array(frames);
  for (let t = 0; t < frames; t++) for (let p = 0; p < ROWS; p++) {
    const c = t * bins + p * PER, v = Math.max(p ? data[c - 1] : 0, data[c], data[c + 1]);
    mag[t * ROWS + p] = v;
    if (v > peak[t]) peak[t] = v;
  }
  const floor = 0.05 * percentile(peak, 95);
  const avg = (a: number, b: number) => {
    const out = new Float64Array(ROWS), n = Math.min(b, frames) - a;
    for (let t = a; t < a + n; t++) for (let p = 0; p < ROWS; p++) out[p] += mag[t * ROWS + p] / n;
    return out;
  };
  return slots.map((t, k) => {
    const f = Math.round((t * SR) / HOP), gap = k + 1 < slots.length ? slots[k + 1] - t : 0.25;
    if (f + 2 >= frames) return [];
    const span = Math.max(4, Math.floor((Math.min(0.16, 0.8 * gap) * SR) / HOP));
    return pick(avg(f + 2, f + 2 + span), avg(Math.max(0, f - 6), Math.max(1, f - 2)), floor, limit, pc => prior(k, pc));
  });
}

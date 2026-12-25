// Beat grid: tempo, feel (straight or triplet), beats and barlines.
import { FFT, FPS, SR, mean, median, onsetEnvelope, percentile } from "./dsp";
import { FRAME_S, STATES, type Posteriors } from "./chords";

// Onset strength peaks this long after the pick meets the string. Players are
// scored in absolute time, so it has to come off the grid.
export const LAG = 0.014;

export interface Grid {
  beats: number[];       // seconds
  bpm: number;
  subdivision: number;   // strum slots per beat: 2, 3 or 4
  beatsPerBar: number;   // 3 or 4
  bars: number[];        // beat index of each barline; bars may be irregular
}

// Weights for trackBeats, chosen on a plateau (4 to 9 and 0.3 to 0.5 all do
// well) by how alike the grids of trimmed and differently separated versions of
// the same songs come out.
const CHANGE = 6;
/** Price of each small tempo step: too cheap, and quiet passages slip half a beat. */
const STEP = 0.3;

export function interp(x: number, ys: ArrayLike<number>): number {
  const n = ys.length;
  if (x <= 0) return ys[0];
  if (x >= n - 1) return ys[n - 1];
  const i = Math.floor(x);
  return ys[i] + (x - i) * (ys[i + 1] - ys[i]);
}

export function slotTimes(beats: number[], sub: number): number[] {
  return Array.from({ length: (beats.length - 1) * sub + 1 }, (_, i) => interp(i / sub, beats));
}

export function peakNear(env: Float32Array, f: number, before = 2, after = 2): number {
  if (f >= env.length) return 0;
  let m = 0;
  for (let i = Math.max(0, f - before); i <= Math.min(env.length - 1, f + after); i++) m = Math.max(m, env[i]);
  return m;
}

/** Tempo and feel whose whole metrical family (sub-beat .. 4 beats) is periodic. */
function findTempo(env: Float32Array): { bpm: number; sub: number } {
  const max = Math.floor(9 * FPS), mu = mean(env);
  let n = 1;
  while (n < env.length + max) n <<= 1;
  const fft = new FFT(n);
  for (let i = 0; i < env.length; i++) fft.re[i] = env[i] - mu;
  fft.run();
  for (let i = 0; i < n; i++) { fft.re[i] = fft.re[i] ** 2 + fft.im[i] ** 2; fft.im[i] = 0; }
  fft.run();
  const ac = Float64Array.from({ length: max }, (_, i) => fft.re[i] / fft.re[0]);
  // Tolerate rounding and slight drift around each lag.
  const at = (lag: number) => {
    const w = Math.max(1, 0.012 * lag);
    let m = -Infinity;
    for (let i = 0; i < 7; i++) m = Math.max(m, interp(lag - w + (w * i) / 3, ac));
    return m;
  };
  let best = { s: -Infinity, bpm: 100, sub: 2 };
  for (let bpm = 50; bpm < 180; bpm += 0.25) {
    const t = (60 * FPS) / bpm, prior = Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.8) ** 2);
    for (const sub of [2, 3]) {
      const s = (at(t / sub) + at(t) + at(2 * t) + at(4 * t)) * prior;
      if (s > best.s) best = { s, bpm, sub };
    }
  }
  // Straight feels this slow are almost always counted twice as fast.
  return best.sub === 2 && best.bpm < 63 ? { bpm: best.bpm * 2, sub: 2 } : best;
}

/** Typical attack profile of a bar, zero-mean, so silence is evidence too. */
function groove(env: Float32Array, beats: number[], bars: number[], bpb: number, sub: number): number[][] {
  const v = slotTimes(beats, sub).map(t => peakNear(env, Math.round(t * FPS)));
  const rows = bars.filter(a => (a + bpb) * sub <= v.length).map(a => v.slice(a * sub, (a + bpb) * sub));
  let g = Array.from({ length: bpb * sub }, (_, j) => median(rows.map(r => r[j])));
  const mu = mean(g);
  g = g.map(x => x - mu);
  const norm = g.reduce((s, x) => s + x * x, 0) / bpb + 1e-9;
  return Array.from({ length: bpb }, (_, b) => g.slice(b * sub, (b + 1) * sub).map(x => x / norm));
}

function fitLine(x: number[], y: number[], keep: boolean[]): [number, number] {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  x.forEach((v, i) => { if (keep[i]) { n++; sx += v; sy += y[i]; sxx += v * v; sxy += v * y[i]; } });
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return [slope, (sy - slope * sx) / n];
}

/**
 * Track beats jointly over (time, tempo, position in bar). Tempo may wander
 * +/-9% but only one small step per beat, so a quiet passage cannot drop or
 * insert a beat. With a groove it follows the shape of the whole bar, which is
 * what survives patterns that rest on a beat. Chords change on beats, so change
 * keeps heavy off-beat strumming from passing as the beat.
 */
export function trackBeats(env: Float32Array, bpm: number, duration: number, change: (t: number) => number, g?: number[][]): number[] {
  const up = 2, fps = FPS * up, n = env.length * up, period = (60 * fps) / bpm;
  const kernel = Array.from({ length: 9 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 8));
  const ks = kernel.reduce((a, b) => a + b);
  const raw = Float64Array.from({ length: n }, (_, i) => interp(i / up, env)), x = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let k = -4; k <= 4; k++) x[i] += ((raw[i + k] ?? 0) * kernel[k + 4]) / ks;

  const span = Math.max(3, Math.round(0.09 * period)), K = 2 * span + 1, q = g ? g.length : 1, S = K * q;
  const periods = Array.from({ length: K }, (_, i) => Math.round(period) - span + i);
  const obs = new Float64Array(n * q);
  for (let f = 0; f < n; f++) for (let i = 0, c = CHANGE * change(f / fps); i < q; i++) {
    let v = c + (g ? 0.3 * x[f] : x[f]);
    if (g) g[i].forEach((w, j) => { v += w * (x[f + Math.round((j * period) / g[i].length)] ?? 0); });
    obs[f * q + i] = v;
  }
  const SKIP = 4; // price of a barline in an unexpected place
  const score = new Float32Array(n * S), back = new Int16Array(n * S).fill(-1);
  const best = new Float64Array(q), step = new Int8Array(q);
  for (let f = 0; f < n; f++) for (let k = 0; k < K; k++) {
    const pen = 0.006 * Math.abs(periods[k] - period), prev = f - periods[k], cell = (f * K + k) * q;
    for (let i = 0; i < q; i++) score[cell + i] = obs[f * q + i] - pen;
    if (prev < 0) continue;
    let top = 0;
    for (let i = 0; i < q; i++) {
      best[i] = -Infinity;
      for (let d = -1; d <= 1; d++) {
        if (k + d < 0 || k + d >= K) continue;
        const v = score[(prev * K + k + d) * q + i] - STEP * Math.abs(d);
        if (v > best[i]) { best[i] = v; step[i] = d; }
      }
      if (best[i] > best[top]) top = i;
    }
    for (let i = 0; i < q; i++) {
      let from = (i + q - 1) % q, v = best[from];
      if (i === 0 && q > 1 && best[top] - SKIP > v) { from = top; v = best[top] - SKIP; }
      if (v > 0) { score[cell + i] += v; back[cell + i] = (step[from] + 1) * q + from; }
    }
  }
  let f = 0, k = 0, i = 0, bv = -Infinity;
  for (let c = Math.max(0, n - periods[K - 1]) * S; c < n * S; c++) {
    if (score[c] > bv) { bv = score[c]; f = Math.floor(c / S); k = Math.floor((c % S) / q); i = c % q; }
  }
  const out = [f / fps];
  for (let b = back[(f * K + k) * q + i]; b >= 0; b = back[(f * K + k) * q + i]) {
    f -= periods[k]; k += Math.floor(b / q) - 1; i = b % q;
    out.push(f / fps);
  }
  let t = out.reverse();
  const idx = t.map((_, j) => j);
  let [slope, icpt] = fitLine(idx, t, t.map(() => true));
  for (let pass = 0; pass < 5; pass++) {
    const r = t.map((v, j) => Math.abs(v - (slope * j + icpt))), lim = Math.max(0.02, 2.5 * median(r));
    [slope, icpt] = fitLine(idx, t, r.map(v => v <= lim));
  }
  const range = (from: number, to: number, by: number) => {
    const a: number[] = [];
    for (let v = from; v < to; v += by) a.push(v);
    return a;
  };
  if (percentile(t.map((v, j) => Math.abs(v - (slope * j + icpt))), 90) < 0.035) {
    // Recorded to a click: the fitted line beats any single noisy beat.
    return range(icpt - slope * Math.floor(icpt / slope), duration + slope, slope);
  }
  const m = t.length, src = t;
  const pad = (j: number) => (j < 0 ? 2 * src[0] - src[-j] : j >= m ? 2 * src[m - 1] - src[2 * (m - 1) - j] : src[j]);
  t = src.map((_, j) => (pad(j - 2) + pad(j - 1) + pad(j) + pad(j + 1) + pad(j + 2)) / 5);
  const p0 = t[1] - t[0], p1 = t[m - 1] - t[m - 2];
  const lead: number[] = [];
  for (let v = t[0] - p0; v > 0; v -= p0) lead.unshift(v);
  return [...lead, ...t, ...range(t[m - 1] + p1, duration + p1, p1)];
}

/** How much the harmony moves at each time, 0..1, comparing reach chord frames either side. */
function harmonyChange({ frames, logp }: Posteriors, times: number[], reach = 6): number[] {
  return times.map(b => {
    const f = Math.round(b / FRAME_S), lo = Math.max(0, f - reach), hi = Math.min(frames, f + reach);
    if (lo >= f || f >= hi || f > frames) return 0;
    let s = 0;
    for (let c = 0; c < STATES; c++) {
      let x = 0, y = 0;
      for (let i = lo; i < f; i++) x += Math.exp(logp[i * STATES + c]);
      for (let i = f; i < hi; i++) y += Math.exp(logp[i * STATES + c]);
      s += Math.abs(x / (f - lo) - y / (hi - f));
    }
    return s / 2;
  });
}

/** Barlines are decoded, not assumed periodic: songs pause, or drop in short bars. */
export function findBars(beats: number[], change: number[], bassEnv: Float32Array, triple: boolean, shift = 0,
): { beatsPerBar: number; bars: number[] } {
  const n = beats.length - 1;
  const bass = beats.slice(0, n).map(b => peakNear(bassEnv, Math.min(bassEnv.length - 1, Math.round(b * FPS)), 2, 3));
  const cm = mean(change.slice(0, n)) + 1e-9, bm = mean(bass) + 1e-9;
  let ev = bass.map((b, i) => Math.min(change[i] / cm, 3) + 0.5 * Math.min(b / bm, 3));
  const mu = mean(ev);
  ev = ev.map(v => v - mu);
  const decode = (bpb: number) => {
    const IRREGULAR = 6; // roughly three bars of clear evidence
    let score = new Array<number>(bpb).fill(0);
    score[0] = ev[0];
    const back = [new Array<number>(bpb).fill(0)];
    for (let i = 1; i < n; i++) {
      const next = new Array<number>(bpb), b = new Array<number>(bpb);
      for (let p = 1; p < bpb; p++) { next[p] = score[p - 1]; b[p] = p - 1; }
      let top = 0;
      const opt = score.map((s, p) => s - (p === bpb - 1 ? 0 : IRREGULAR));
      opt.forEach((v, p) => { if (v > opt[top]) top = p; });
      next[0] = opt[top] + ev[i]; b[0] = top;
      score = next; back.push(b);
    }
    const total = Math.max(...score);
    let p = score.indexOf(total);
    const bars: number[] = [];
    for (let i = n - 1; i >= 0; i--) { if (p === 0) bars.unshift(i); p = back[i][p]; }
    return { mark: total / Math.max(1, bars.length), bars };
  };
  const four = decode(4);
  let beatsPerBar = 4, bars = four.bars;
  // A triplet feel in 3 would be 9/8: too rare to be worth a wrong guess.
  if (!triple) {
    const three = decode(3);
    if (three.mark > four.mark + 0.35) { beatsPerBar = 3; bars = three.bars; }
  }
  return { beatsPerBar, bars: bars.map(b => b + (shift % beatsPerBar)).filter(b => b < n) };
}

/** Are the e/a positions attacked, compared with the gaps either side? */
function hasSixteenths(env: Float32Array, beats: number[]): boolean {
  const level = (frac: number) => {
    const v: number[] = [];
    for (let i = 0; i + 1 < beats.length; i++) {
      const f = Math.round((beats[i] + frac * (beats[i + 1] - beats[i])) * FPS);
      if (f > 1 && f < env.length - 2) v.push(peakNear(env, f, 1, 1));
    }
    return mean(v);
  };
  return level(0.25) + level(0.75) > 0.625 * (level(0.125) + level(0.375) + level(0.625) + level(0.875));
}

export interface Stems { harmonic: Float32Array; bass: Float32Array | null; drums: Float32Array | null }
export interface Corrections { bpmScale: number; downbeatShift: number }

export function analyzeRhythm(s: Stems, chords: Posteriors, fix: Corrections): Grid {
  const harm = onsetEnvelope(s.harmonic), env = Float32Array.from(harm);
  const low = s.bass ? onsetEnvelope(s.bass) : new Float32Array(harm.length);
  const drums = s.drums ? onsetEnvelope(s.drums) : null;
  // Separate envelopes: summed first, a loud pad would mask the drums.
  for (let i = 0; i < env.length; i++) env[i] += (drums?.[i] ?? 0) + 0.5 * (low[i] ?? 0);
  const tempo = findTempo(env), triple = tempo.sub === 3, duration = s.harmonic.length / SR;
  let bpm = tempo.bpm * fix.bpmScale, sub = tempo.sub;
  const moves = harmonyChange(chords, Array.from({ length: chords.frames }, (_, i) => i * FRAME_S), 3);
  // Recognised changes come out about 50 ms early.
  const change = (t: number) => interp((t - 0.05) / FRAME_S, moves);
  let beats = trackBeats(env, bpm, duration, change);
  let bar = findBars(beats, harmonyChange(chords, beats), low, triple);
  const slots = !triple && bpm < 126 && hasSixteenths(harm, beats) ? 4 : sub;
  // Second listen, now knowing the groove.
  beats = trackBeats(env, bpm, duration, change, groove(env, beats, bar.bars, bar.beatsPerBar, slots));
  bpm = 60 / median(beats.slice(1).map((b, i) => b - beats[i]));
  bar = findBars(beats, harmonyChange(chords, beats), low, triple, fix.downbeatShift);
  if (!triple && bpm < 126 && hasSixteenths(harm, beats)) sub = 4;
  return { beats: beats.map(b => Math.max(0, b - LAG)), bpm, subdivision: sub, ...bar };
}

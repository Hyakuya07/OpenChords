// Works out when the player struck the strings, and what they played. Pure
// functions and a small state machine; no Web Audio in here.
import { FFT, hann } from "../analysis/dsp";
import { noteName } from "../analysis/music";

const ffts = new Map<number, FFT>(), windows = new Map<number, Float64Array>();
function magnitudes(x: Float32Array, size: number): Float64Array {
  const fft = ffts.get(size) ?? new FFT(size), n = Math.min(x.length, size), w = windows.get(n) ?? hann(n);
  ffts.set(size, fft); windows.set(n, w);
  fft.re.fill(0); fft.im.fill(0);
  for (let i = 0; i < n; i++) fft.re[i] = x[i] * w[i];
  fft.run();
  return Float64Array.from({ length: size >> 1 }, (_, i) => Math.hypot(fft.re[i], fft.im[i]));
}

/** SuperFlux onset detector fed with a continuous stream. Tuned in tests/hearing.test.ts. */
export class OnsetDetector {
  sensitivity = 0.5;
  level = 0;
  private buf = new Float32Array(1024);
  private pending = new Float32Array(0);
  private past: Float64Array[] = [];
  private flux: number[] = [];
  private last = -1;
  private lastPeak = 0;
  constructor(private sampleRate: number) {}

  /** Samples starting at time t (s). Returns onset times. */
  push(block: Float32Array, t: number): number[] {
    const hop = 256, x = new Float32Array(this.pending.length + block.length), out: number[] = [];
    x.set(this.pending); x.set(block, this.pending.length);
    const start = t - this.pending.length / this.sampleRate;
    let i = 0;
    for (; i + hop <= x.length; i += hop) {
      this.buf.copyWithin(0, hop);
      this.buf.set(x.subarray(i, i + hop), 1024 - hop);
      const o = this.frame(start + (i + hop) / this.sampleRate);
      if (o !== null) out.push(o);
    }
    this.pending = x.slice(i);
    return out;
  }

  private frame(end: number): number | null {
    const size = 1024, hop = 256, sr = this.sampleRate;
    let e = 0;
    for (let i = size - hop; i < size; i++) e += this.buf[i] ** 2;
    this.level = Math.sqrt(e / hop);
    const m = magnitudes(this.buf, size), lo = Math.ceil((150 * size) / sr), hi = Math.floor((6000 * size) / sr);
    // Compare with the loudest neighbour a few frames back, so strings beating
    // against each other do not look like new attacks.
    const ref = this.past.length >= 3 ? this.past.shift()! : null;
    let f = 0;
    for (let k = lo - 1; k <= hi; k++) m[k] = Math.log1p(20 * m[k]);
    if (ref) for (let k = lo; k < hi; k++) f += Math.max(0, m[k] - Math.max(ref[k - 1], ref[k], ref[k + 1]));
    this.past.push(m);
    const h = this.flux;
    h.push(f / (hi - lo));
    if (h.length > 120) h.shift();
    if (h.length < 8) return null;
    const p = h[h.length - 2], old = h.slice(0, -3).sort((a, b) => a - b);
    const base = old[old.length >> 1] * 2.2 + 0.06 * 4 ** (1 - 2 * this.sensitivity);
    // The attack enters at the right edge of the window, so it is about two
    // hops old by the time the flux peaks.
    const at = end - (3 * hop) / sr;
    // Strings still settling after a loud strum must not count as another one.
    const threshold = Math.max(base, 0.4 * this.lastPeak * Math.exp(-(at - this.last) / 0.1));
    if (p > threshold && p >= h[h.length - 3] && p > h[h.length - 1] && at - this.last > 0.07) {
      this.last = at; this.lastPeak = p;
      return at;
    }
    return null;
  }
}

/** Energy per pitch class, from the fundamentals and low harmonics of a guitar. */
export function chroma(x: Float32Array, sampleRate: number): number[] {
  const size = 16384, m = magnitudes(x, size), hz = sampleRate / size, c = new Array<number>(12).fill(0);
  for (let k = Math.ceil(75 / hz); k < 1100 / hz; k++) {
    // Peaks only: window skirts would smear into neighbouring semitones.
    if (m[k] < m[k - 1] || m[k] < m[k + 1]) continue;
    const midi = 69 + 12 * Math.log2((k * hz) / 440), near = Math.round(midi);
    if (Math.abs(midi - near) > 0.4) continue;
    c[((near % 12) + 12) % 12] += Math.sqrt(m[k]) * (k * hz < 350 ? 1 : 350 / (k * hz));
  }
  const n = Math.hypot(...c) || 1;
  return c.map(v => v / n);
}

function template(pcs: number[]): number[] {
  const t = new Array<number>(12).fill(0);
  // Each string also rings its 3rd harmonic (a fifth up) and 5th (a major third).
  for (const p of pcs) { t[p] += 1; t[(p + 7) % 12] += 0.25; t[(p + 4) % 12] += 0.1; }
  const n = Math.hypot(...t);
  return t.map(v => v / n);
}
const RIVALS = Array.from({ length: 24 }, (_, i) => {
  const root = i >> 1, minor = i % 2 === 1;
  return { root, minor, t: template([root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12]) };
});

export interface Verdict { ok: boolean | null; heard: string | null }

/** Is this the expected chord? capo turns what was heard into the shape the player sees. */
export function judgeChord(c: number[], pcs: number[], partial = false, capo = 0): Verdict {
  const dot = (t: number[]) => t.reduce((s, v, i) => s + v * c[i], 0), want = dot(template(pcs));
  const scored = RIVALS.map(r => ({ r, s: dot(r.t) })).reduce((a, b) => (b.s > a.s ? b : a));
  let ok = want >= 0.62 && want >= scored.s - 0.05;
  if (!ok && partial) {
    // Upstrokes catch only a few strings: accept if nothing foreign rings.
    const inside = pcs.reduce((s, p) => s + c[p] ** 2, 0), all = c.reduce((s, v) => s + v * v, 0) || 1;
    ok = inside / all > 0.85;
  }
  return { ok, heard: ok ? null : noteName(scored.r.root - capo) + (scored.r.minor ? "m" : "") };
}

/** Fundamental of a single plucked note as a fractional MIDI pitch (McLeod method), or null. */
export function pitch(x: Float32Array, sampleRate: number, lowest = 70, highest = 1100, clarity = 0.5): number | null {
  const minLag = Math.floor(sampleRate / highest), maxLag = Math.floor(sampleRate / lowest);
  const n = Math.min(x.length - maxLag - 2, 4096);
  if (n < 1024) return null;
  const d = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let ac = 0, e = 0;
    for (let i = 0; i < n; i++) { const a = x[i], b = x[i + lag]; ac += a * b; e += a * a + b * b; }
    d[lag] = e > 0 ? (2 * ac) / e : 0;
  }
  let max = 0;
  const peaks: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (d[lag] > clarity && d[lag] >= d[lag - 1] && d[lag] > d[lag + 1]) { peaks.push(lag); max = Math.max(max, d[lag]); }
  }
  const lag = peaks.find(p => d[p] >= 0.93 * max);
  if (!lag) return null;
  const a = d[lag - 1], b = d[lag], c = d[lag + 1], den = a - 2 * b + c;
  return 69 + 12 * Math.log2(sampleRate / (lag + (den ? (0.5 * (a - c)) / den : 0)) / 440);
}

/** Did the player pluck the tab's note(s)? midis are sounding pitches. */
export function judgeNotes(x: Float32Array, sampleRate: number, midis: number[]): Verdict {
  if (midis.length === 1) {
    const p = pitch(x, sampleRate);
    if (p === null) return { ok: null, heard: null };
    const ok = Math.abs(p - midis[0]) < 0.5;
    return { ok, heard: ok ? null : noteName(Math.round(p)) };
  }
  // Two or more together: every expected pitch class must be clearly present.
  const c = chroma(x, sampleRate), top = Math.max(...c), missing = midis.map(m => m % 12).filter(q => c[q] < 0.3 * top);
  return { ok: !missing.length, heard: missing.length ? `no ${noteName(missing[0])}` : null };
}

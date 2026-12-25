// Signal-processing primitives. The numeric conventions follow librosa, because
// the chord model was trained on its features.

export const SR = 22050;

export function percentile(a: ArrayLike<number>, p: number): number {
  const s = Float64Array.from(a).sort();
  if (!s.length) return 0;
  const x = (s.length - 1) * (p / 100);
  const i = Math.floor(x);
  return i + 1 < s.length ? s[i] + (x - i) * (s[i + 1] - s[i]) : s[i];
}
export const median = (a: ArrayLike<number>) => percentile(a, 50);
export const mean = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
};

/** Reusable complex FFT of a fixed power-of-two size. */
export class FFT {
  readonly re: Float64Array;
  readonly im: Float64Array;
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;
  constructor(readonly n: number) {
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    for (let i = 1; i < n; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0);
  }
  /** Transform this.re / this.im in place. */
  run(): void {
    const { n, re, im, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        const r = re[i], m = im[i];
        re[i] = re[j]; im[i] = im[j]; re[j] = r; im[j] = m;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = i + k, b = a + half;
          const xr = re[b] * cos[t] - im[b] * sin[t], xi = re[b] * sin[t] + im[b] * cos[t];
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
}

/** Periodic Hann window. */
export function hann(n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
}

// --- Onset strength ---------------------------------------------------------
export const HOP = 256;
export const FPS = SR / HOP;
const N_FFT = 1024;
const N_MELS = 128;

function melFilters(fmax: number): { from: number; w: Float64Array }[] {
  const toMel = (f: number) => (f < 1000 ? (3 * f) / 200 : 15 + (Math.log(f / 1000) * 27) / Math.log(6.4));
  const toHz = (m: number) => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));
  const edge = Array.from({ length: N_MELS + 2 }, (_, i) => toHz((toMel(fmax) * i) / (N_MELS + 1)));
  return Array.from({ length: N_MELS }, (_, m) => {
    const [a, b, c] = [edge[m], edge[m + 1], edge[m + 2]];
    const from = Math.max(0, Math.ceil((a * N_FFT) / SR)), to = Math.min(N_FFT / 2, Math.floor((c * N_FFT) / SR));
    const w = new Float64Array(Math.max(0, to - from + 1));
    for (let k = from; k <= to; k++) {
      const f = (k * SR) / N_FFT;
      w[k - from] = (Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * 2) / (c - a);
    }
    return { from, w };
  });
}

/** Median spectral flux over mel bands, scaled so that strong attacks are ~1. */
export function onsetEnvelope(y: Float32Array): Float32Array {
  const frames = 1 + Math.floor(y.length / HOP);
  const fft = new FFT(N_FFT), win = hann(N_FFT), mel = melFilters(8000);
  const db = new Float32Array(frames * N_MELS);
  const pow = new Float64Array(N_FFT / 2 + 1);
  let top = -Infinity;
  // Two real frames per complex transform.
  for (let t = 0; t < frames; t += 2) {
    const o = t * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) {
      fft.re[i] = (y[o + i] ?? 0) * win[i];
      fft.im[i] = (y[o + HOP + i] ?? 0) * win[i];
    }
    fft.run();
    for (let half = 0; half < 2 && t + half < frames; half++) {
      for (let k = 0; k <= N_FFT / 2; k++) {
        const j = (N_FFT - k) % N_FFT;
        const [r, m] = half
          ? [fft.im[k] + fft.im[j], fft.re[j] - fft.re[k]]
          : [fft.re[k] + fft.re[j], fft.im[k] - fft.im[j]];
        pow[k] = (r * r + m * m) / 4;
      }
      for (let b = 0; b < N_MELS; b++) {
        const { from, w } = mel[b];
        let s = 0;
        for (let k = 0; k < w.length; k++) s += w[k] * pow[from + k];
        const v = 10 * Math.log10(Math.max(1e-10, s));
        db[(t + half) * N_MELS + b] = v;
        if (v > top) top = v;
      }
    }
  }
  const floor = top - 80, lead = 1 + N_FFT / (2 * HOP);
  const env = new Float32Array(frames), diff = new Float64Array(N_MELS);
  for (let t = 1; t < frames && t - 1 + lead < frames; t++) {
    for (let b = 0; b < N_MELS; b++) {
      diff[b] = Math.max(0, Math.max(floor, db[t * N_MELS + b]) - Math.max(floor, db[(t - 1) * N_MELS + b]));
    }
    diff.sort();
    env[t - 1 + lead] = (diff[N_MELS / 2 - 1] + diff[N_MELS / 2]) / 2;
  }
  const scale = percentile(env, 99) + 1e-9;
  return env.map(v => v / scale);
}

// --- Constant-Q transform ----------------------------------------------------
let halfBand: Float64Array | null = null;
/** Halve the sample rate (44.1 kHz -> 22.05 kHz, or inside the constant-Q transform). */
export function decimate(x: Float32Array): Float32Array {
  if (!halfBand) {
    // Windowed-sinc low-pass; bins never reach above 0.7 of the new Nyquist.
    const n = 63, c = (n - 1) / 2;
    halfBand = Float64Array.from({ length: n }, (_, i) => {
      const t = i - c, s = t === 0 ? 0.5 : Math.sin((Math.PI * t) / 2) / (Math.PI * t);
      return s * (0.42 + 0.5 * Math.cos((Math.PI * t) / (c + 1)) + 0.08 * Math.cos((2 * Math.PI * t) / (c + 1)));
    });
    const g = halfBand.reduce((a, b) => a + b, 0);
    halfBand = halfBand.map(v => v / g);
  }
  const h = halfBand, c = (h.length - 1) / 2, out = new Float32Array(Math.ceil(x.length / 2));
  for (let i = 0; i < out.length; i++) {
    let s = x[2 * i] * h[c] || 0;
    for (let k = 1; k <= c; k += 1) {
      if (h[c + k] === 0) continue;
      s += h[c + k] * ((x[2 * i - k] ?? 0) + (x[2 * i + k] ?? 0));
    }
    out[i] = s;
  }
  return out;
}

export interface CqtOptions { fmin: number; bins: number; perOctave: number; hop: number; filterScale?: number }

/** Constant-Q magnitudes, row-major [frame][bin], matching librosa.cqt. */
export function cqt(y: Float32Array, o: CqtOptions): { frames: number; data: Float32Array } {
  const frames = 1 + Math.floor(y.length / o.hop), data = new Float32Array(frames * o.bins);
  const r = 2 ** (1 / o.perOctave), alpha = (r * r - 1) / (r * r + 1), Q = (o.filterScale ?? 1) / alpha;
  let x = y, sr = SR, dec = 1;
  // From the highest bin down, halving the sample rate whenever it is safe.
  for (let b = o.bins - 1; b >= 0; b--) {
    const f = o.fmin * 2 ** (b / o.perOctave);
    while (f * (1 + 2 / Q) < 0.17 * sr && o.hop % (dec * 2) === 0) { x = decimate(x); sr /= 2; dec *= 2; }
    const len = (Q * sr) / f, half = Math.floor(len / 2), n = 2 * half + 1;
    const c = new Float64Array(n), s = new Float64Array(n);
    let norm = 0;
    for (let i = 0; i < n; i++) {
      const w = 0.5 + 0.5 * Math.cos((2 * Math.PI * (i - half)) / len);
      const a = (2 * Math.PI * f * (i - half)) / sr;
      c[i] = w * Math.cos(a); s[i] = w * Math.sin(a); norm += w;
    }
    const g = Math.sqrt((Q * SR) / f) / norm, step = o.hop / dec;
    for (let t = 0; t < frames; t++) {
      const at = t * step - half;
      let re = 0, im = 0;
      const i0 = Math.max(0, -at), i1 = Math.min(n, x.length - at);
      for (let i = i0; i < i1; i++) { const v = x[at + i]; re += v * c[i]; im += v * s[i]; }
      data[t * o.bins + b] = Math.hypot(re, im) * g;
    }
  }
  return { frames, data };
}

/** How far the recording is from A440, in semitones (-0.5..0.5). */
export function estimateTuning(y: Float32Array): number {
  const n = 4096, hop = 2048, fft = new FFT(n), win = hann(n), hist = new Float64Array(100);
  const m = new Float64Array(n / 2);
  const lo = Math.ceil((150 * n) / SR), hi = Math.floor((2500 * n) / SR);
  for (let o = 0; o + n <= y.length; o += hop) {
    for (let i = 0; i < n; i++) { fft.re[i] = y[o + i] * win[i]; fft.im[i] = 0; }
    fft.run();
    let top = 0;
    for (let k = lo - 1; k <= hi + 1; k++) { m[k] = Math.log(1e-9 + Math.hypot(fft.re[k], fft.im[k])); top = k === lo - 1 ? m[k] : Math.max(top, m[k]); }
    for (let k = lo; k <= hi; k++) {
      if (m[k] < top - 2.3 || m[k] <= m[k - 1] || m[k] < m[k + 1]) continue;
      const d = (0.5 * (m[k - 1] - m[k + 1])) / (m[k - 1] - 2 * m[k] + m[k + 1]);
      const midi = 69 + 12 * Math.log2(((k + d) * SR) / n / 440), dev = midi - Math.round(midi);
      hist[Math.min(99, Math.floor((dev + 0.5) * 100))] += 1;
    }
  }
  // Smooth circularly: -50 and +50 cents are the same place.
  let best = 50, bv = -1;
  for (let i = 0; i < 100; i++) {
    let v = 0;
    for (let k = -6; k <= 6; k++) v += hist[(i + k + 100) % 100] * (7 - Math.abs(k));
    if (v > bv) { bv = v; best = i; }
  }
  return (best + 0.5) / 100 - 0.5;
}

// Conversions between song time, musical position and practice speed. Song time
// is seconds in the original recording and never changes with speed.

/** Index of the last element <= x, or 0. */
export function search(a: number[], x: number): number {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (a[m] <= x) lo = m; else hi = m - 1;
  }
  return lo;
}

export class TempoMap {
  private first: number;
  private last: number;
  constructor(readonly beats: number[], readonly bars: number[], readonly beatsPerBar: number) {
    this.first = beats[1] - beats[0];
    this.last = beats[beats.length - 1] - beats[beats.length - 2];
  }
  /** Song time -> fractional beat index (extrapolates past both ends). */
  timeToBeat(t: number): number {
    const b = this.beats, n = b.length;
    if (t < b[0]) return (t - b[0]) / this.first;
    if (t >= b[n - 1]) return n - 1 + (t - b[n - 1]) / this.last;
    const i = search(b, t);
    return i + (t - b[i]) / (b[i + 1] - b[i]);
  }
  /** Fractional beat index -> song time. */
  beatToTime(x: number): number {
    const b = this.beats, n = b.length;
    if (x < 0) return b[0] + x * this.first;
    if (x >= n - 1) return b[n - 1] + (x - (n - 1)) * this.last;
    const i = Math.floor(x);
    return b[i] + (x - i) * (b[i + 1] - b[i]);
  }
  /** Counted from 1; bar 0 is anything before the first barline. */
  position(t: number): { bar: number; beat: number } {
    const x = Math.floor(this.timeToBeat(t) + 1e-6);
    if (!this.bars.length || x < this.bars[0]) return { bar: 0, beat: 1 };
    const i = search(this.bars, x);
    return { bar: i + 1, beat: x - this.bars[i] + 1 };
  }
  /** Start time of a bar, counted from 0. */
  barTime(i: number): number {
    const n = this.bars.length;
    return this.beatToTime(i < n ? this.bars[Math.max(0, i)] : this.bars[n - 1] + (i - n + 1) * this.beatsPerBar);
  }
}

export const rateForBpm = (bpm: number, songBpm: number) => bpm / songBpm;
export const bpmForRate = (rate: number, songBpm: number) => rate * songBpm;
/** How long a stretch of the song takes to play at a given speed. */
export const playedSeconds = (songSeconds: number, rate: number) => songSeconds / rate;
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Matches what the player did to what the chart asked for. Judged in real
// seconds, not song seconds: slowing down gives more time between strums but
// does not blur what "in time" means.
import type { Chart } from "../analysis/chart";
import { finger, shapeName, withCapo, type Chord, type Fretted } from "../analysis/music";

export const TIGHT = 0.05;  // indistinguishable from the record
export const GOOD = 0.1;    // counts as in time
export const WINDOW = 0.18; // beyond this it was a different strum

export type Mode = "simple" | "pattern" | "tab";
export type Timing = "tight" | "good" | "rushed" | "dragged" | "missed";
export interface PlayEvent {
  t: number;
  timing: Timing | null;
  /** Right notes? null = not judged (yet). */
  pitch: boolean | null;
  heard: string | null;
  dt: number;
  dir?: "D" | "U";
  accent: number;
  /** Index into chart.chords, for strums. */
  chord?: number;
  /** For tab: sounding pitches and where to fret them. */
  midi?: number[];
  frets?: Fretted[];
}

/** How the player has set up their guitar, and how far the song is transposed to match. */
export interface Setup { capo: number; shift: number }
/** The shape to finger for a chord of the recording. */
export const shapeFor = (c: Chord, s: Setup): Chord => withCapo(c, s.capo - s.shift);

/** One scorable event per moment. */
export function buildEvents(chart: Chart, mode: Mode, setup: Setup): PlayEvent[] {
  const blank = { timing: null, pitch: null, heard: null, dt: 0, accent: 0.8 };
  if (mode === "tab") {
    const notes = chart.notes.map(n => n.midi.map(m => m + setup.shift));
    return finger(notes, setup.capo).flatMap((frets, i) => frets.length
      ? [{ ...blank, t: chart.notes[i].t, frets, midi: notes[i].slice(0, frets.length) }] : []);
  }
  if (mode === "pattern") {
    return chart.strums.map(s => ({ ...blank, t: s.t, dir: s.dir, chord: s.chord, accent: s.accent }));
  }
  // One downstroke per beat, wherever a chord is sounding.
  let c = 0;
  return chart.beats.flatMap(t => {
    while (c < chart.chords.length && chart.chords[c].end <= t + 0.001) c++;
    return chart.chords[c] && chart.chords[c].t <= t + 0.001 ? [{ ...blank, t, dir: "D" as const, chord: c }] : [];
  });
}

export interface Summary {
  judged: number; inTime: number; rushed: number; dragged: number; missed: number;
  right: number; wrong: number; extra: number; score: number;
  /** Median timing error in seconds; negative = ahead of the beat. */
  bias: number;
  /** Shapes that most often go wrong, worst first. */
  trouble: string[];
}

export class Scorer {
  extras: { t: number }[] = [];
  active = false;
  private from = 0;
  constructor(readonly events: PlayEvent[]) {}

  reset(): void {
    this.events.forEach(clear);
    this.extras = [];
    this.active = false;
  }
  /** Forget results in [from, to), e.g. when a loop comes round again. */
  rearm(from: number, to: number): void {
    for (const e of this.events) if (e.t >= from && e.t < to) clear(e);
    this.extras = this.extras.filter(x => x.t < from || x.t >= to);
  }
  /** Begin judging at song time t; earlier events are left unscored. */
  start(t: number): void { this.from = t; this.active = true; }

  /** A strum was heard at song time t. Returns the event it answers, or null if nothing was due. */
  hit(t: number, rate: number): PlayEvent | null {
    if (!this.active) return null;
    const near = this.near(t, WINDOW * rate);
    let best: PlayEvent | null = null, bd = Infinity;
    for (const e of near) {
      const d = Math.abs(t - e.t);
      if (e.timing === null && e.t >= this.from && d < bd) { bd = d; best = e; }
    }
    // Closer to a neighbour that is already answered: that's a double strike.
    if (best && near.some(e => e !== best && e.timing !== null && e.timing !== "missed" && Math.abs(t - e.t) < bd)) best = null;
    if (!best) { this.extras.push({ t }); return null; }
    best.dt = (t - best.t) / rate;
    const a = Math.abs(best.dt);
    best.timing = a <= TIGHT ? "tight" : a <= GOOD ? "good" : best.dt < 0 ? "rushed" : "dragged";
    return best;
  }
  /** Mark everything whose window has closed by song time t as missed. */
  advance(t: number, rate: number): void {
    if (!this.active) return;
    for (const e of this.near(t - 2, 2.5)) {
      if (e.timing === null && e.t >= this.from && e.t < t - WINDOW * rate) e.timing = "missed";
    }
  }
  private near(t: number, w: number): PlayEvent[] {
    const ev = this.events, out: PlayEvent[] = [];
    let lo = 0, hi = ev.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ev[m].t < t - w) lo = m + 1; else hi = m; }
    for (let i = lo; i < ev.length && ev[i].t <= t + w; i++) out.push(ev[i]);
    return out;
  }

  summary(chart: Chart, setup: Setup): Summary {
    const s: Summary = { judged: 0, inTime: 0, rushed: 0, dragged: 0, missed: 0, right: 0, wrong: 0, extra: this.extras.length, score: 0, bias: 0, trouble: [] };
    const by = new Map<string, { n: number; ok: number }>(), dts: number[] = [];
    let points = 0;
    for (const e of this.events) {
      if (e.timing === null) continue;
      s.judged++;
      if (e.timing === "tight" || e.timing === "good") s.inTime++; else s[e.timing]++;
      if (e.pitch === true) s.right++;
      if (e.pitch === false) s.wrong++;
      if (e.timing !== "missed") dts.push(e.dt);
      points += e.timing === "missed" ? 0 : (e.timing === "rushed" || e.timing === "dragged" ? 0.5 : 1) * (e.pitch === false ? 0.4 : 1);
      if (e.chord === undefined) continue;
      const name = shapeName(shapeFor(chart.chords[e.chord], setup)), c = by.get(name) ?? { n: 0, ok: 0 };
      c.n++;
      // Rushing is a timing habit, reported by bias; this is about the grip.
      if (e.timing !== "missed" && e.pitch !== false) c.ok++;
      by.set(name, c);
    }
    s.score = s.judged ? Math.round((100 * points) / s.judged) : 0;
    dts.sort((a, b) => a - b);
    s.bias = dts[dts.length >> 1] ?? 0;
    s.trouble = [...by].filter(([, c]) => c.n >= 4 && c.ok / c.n < 0.7).sort((a, b) => a[1].ok / a[1].n - b[1].ok / b[1].n).map(([n]) => n);
    return s;
  }
}
function clear(e: PlayEvent): void { e.timing = null; e.pitch = null; e.heard = null; e.dt = 0; }

/** Green or red: right moment and, if we could hear it, the right notes. */
export const isGood = (e: PlayEvent) => (e.timing === "tight" || e.timing === "good") && e.pitch !== false;
/** Short verdict shown under each event. */
export function verdict(e: PlayEvent): string {
  if (e.timing === "missed" || e.timing === "rushed" || e.timing === "dragged") return e.timing;
  return e.pitch === false ? (e.heard ? `heard ${e.heard}` : "wrong note") : "";
}

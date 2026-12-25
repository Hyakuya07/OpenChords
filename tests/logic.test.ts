// @ts-nocheck -- terse synthetic-signal helpers
import { test } from "vitest";
import assert from "node:assert/strict";
import { TempoMap, clock, rateForBpm, bpmForRate, playedSeconds } from "../src/audio/timing";
import { Scorer, buildEvents, isGood, verdict } from "../src/audio/scoring";
import { OnsetDetector, chroma, judgeChord, judgeNotes, pitch } from "../src/audio/hearing";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);

test("BPM, timestamp and bar position convert both ways, with tempo drift", () => {
  const beats = [0.3];
  for (let i = 1; i < 200; i++) beats.push(beats[i - 1] + 0.6 + 0.03 * Math.sin(i / 9));
  const bars = [1, 5, 9, 11, 15];
  const m = new TempoMap(beats, bars, 4);
  for (const t of [-1, 0, 0.3, 5.123, 60, 119, 130]) near(m.beatToTime(m.timeToBeat(t)), t, 1e-9);
  assert.deepEqual(m.position(beats[9]), { bar: 3, beat: 1 });
  assert.deepEqual(m.position(beats[12]), { bar: 4, beat: 2 });
  assert.equal(m.position(0.31).bar, 0);
  near(rateForBpm(bpmForRate(0.75, 102.3), 102.3), 0.75, 1e-12);
  assert.equal(playedSeconds(60, 0.5), 120);
  assert.equal(clock(125.9), "2:05");
});

const chart = {
  beats: [0, 1, 2, 3, 4], notes: [],
  chords: [{ t: 0, end: 2, root: 7, quality: "" }, { t: 2, end: 4, root: 0, quality: "" }],
  strums: [0, 1, 2, 3].map(t => ({ t, dir: "D", chord: t < 2 ? 0 : 1, accent: 1 })),
};
const setup = { capo: 0, shift: 0 };

test("rushed, dragged, missed and extra strums are told apart", () => {
  const s = new Scorer(buildEvents(chart, "pattern", setup));
  s.start(0);
  assert.equal(s.hit(0.02, 1).timing, "tight");
  assert.equal(s.hit(0.86, 1).timing, "rushed");
  assert.equal(s.hit(1.5, 1), null);
  assert.equal(s.hit(2.13, 1).timing, "dragged");
  s.advance(3.5, 1);
  const r = s.summary(chart, setup);
  assert.deepEqual([r.judged, r.inTime, r.rushed, r.dragged, r.missed, r.extra], [4, 1, 1, 1, 1, 1]);
  assert.equal(verdict(s.events[1]), "rushed");
  assert.equal(isGood(s.events[1]), false);
});

test("timing is judged in real seconds at any speed", () => {
  for (const [rate, want] of [[1, "good"], [0.5, "dragged"]]) {
    const s = new Scorer(buildEvents(chart, "pattern", setup));
    s.start(0);
    assert.equal(s.hit(1.08, rate).timing, want); // 80 ms vs 160 ms late
  }
});

test("a double strike does not steal the next strum", () => {
  const fast = { ...chart, strums: [0, 0.15, 0.3].map(t => ({ t, dir: "D", chord: 0, accent: 1 })) };
  const s = new Scorer(buildEvents(fast, "pattern", setup));
  s.start(0);
  s.hit(0, 1);
  assert.equal(s.hit(0.07, 1), null);
  assert.equal(s.hit(0.15, 1), s.events[1]);
});

test("wrong chord turns a timed strum red and the loop re-arms it", () => {
  const s = new Scorer(buildEvents(chart, "simple", setup));
  s.start(0);
  const e = s.hit(0, 1);
  e.pitch = false;
  assert.equal(isGood(e), false);
  s.rearm(0, 2);
  assert.equal(e.timing, null);
});

// --- synthetic guitar ------------------------------------------------------
const SR = 48000;
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;
function pluck(out, midi, at, gain = 0.2, len = 1.2) {
  const p = SR / (440 * 2 ** ((midi - 69) / 12)), n = Math.floor(p - 0.5), fr = p - 0.5 - n;
  const y = new Float32Array(Math.floor(len * SR));
  for (let i = 0; i < y.length; i++) {
    const g = k => (k >= 0 ? y[k] : 0);
    y[i] = i < n ? rnd() : 0.997 * 0.5 * ((1 - fr) * g(i - n) + g(i - n - 1) + fr * g(i - n - 2));
    const o = Math.round(at * SR) + i;
    if (o < out.length) out[o] += gain * y[i];
  }
}
const TUNING = [40, 45, 50, 55, 59, 64];
const SHAPES = {
  C: [-1, 3, 2, 0, 1, 0], D: [-1, -1, 0, 2, 3, 2], E: [0, 2, 2, 1, 0, 0], G: [3, 2, 0, 0, 0, 3],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], Dm: [-1, -1, 0, 2, 3, 1],
  Em: [0, 2, 2, 0, 0, 0], F: [1, 3, 3, 2, 1, 1],
};
const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const tones = n => { const r = NOTE.indexOf(n.replace("m", "")); return [r, (r + (n.endsWith("m") ? 3 : 4)) % 12, (r + 7) % 12]; };
function strum(name, up, out = new Float32Array(SR / 2), at = 0.02) {
  let v = SHAPES[name].map((f, i) => (f < 0 ? null : TUNING[i] + f)).filter(m => m !== null);
  if (up) v = v.reverse().slice(0, 4);
  v.forEach((m, i) => pluck(out, m, at + i * 0.004));
  return out;
}
const windowOf = x => x.subarray(Math.round(0.05 * SR), Math.round(0.05 * SR) + 8192);

test("open chords are accepted as themselves and rejected as others", () => {
  let right = 0, rightN = 0, wrong = 0, wrongN = 0;
  const bad = [];
  for (const played of Object.keys(SHAPES)) for (const up of [false, true]) {
    const c = chroma(windowOf(strum(played, up)), SR);
    for (const asked of Object.keys(SHAPES)) {
      const { ok } = judgeChord(c, tones(asked), up);
      if (asked === played) { rightN++; if (ok) right++; else bad.push(`${played}${up ? " up" : ""} refused`); }
      else if (!up) { wrongN++; if (!ok) wrong++; else bad.push(`${played} passed as ${asked}`); }
    }
  }
  console.log(`  accept ${right}/${rightN}, reject ${wrong}/${wrongN}`, bad.join("; "));
  assert.ok(right / rightN >= 0.94);
  assert.ok(wrong / wrongN >= 0.94);
});

test("single notes are identified across the neck, wrong frets refused", () => {
  for (let m = 40; m <= 76; m += 3) {
    const x = new Float32Array(SR / 2);
    pluck(x, m, 0.02, 0.5);
    near(pitch(windowOf(x), SR), m, 0.3, `midi ${m}`);
    assert.equal(judgeNotes(windowOf(x), SR, [m]).ok, true);
    assert.equal(judgeNotes(windowOf(x), SR, [m + 1]).ok, false);
  }
});

/** Moderate strumming where each chord rings on into the next, undamped. */
export function ringing(from) {
  seed = from;
  const x = new Float32Array(SR * 7), at = [];
  for (let i = 0; i < 20; i++) { at.push(0.5 + i * 0.3); strum(["G", "Em", "C", "D"][i % 4], i % 2 === 1, x, at[i]); }
  for (let i = 0; i < x.length; i++) x[i] += 0.001 * rnd();
  return { x, at };
}

test("onsets are found once each, with small constant delay", () => {
  let miss = 0, ghost = 0, n = 0;
  const err = [];
  for (let k = 1; k <= 8; k++) {
    const { x, at } = ringing(k * 7919), r = detect(x, at);
    miss += r.miss; ghost += r.ghost; n += r.n; err.push(...r.err);
  }
  console.log(`  ringing: ${miss} missed, ${ghost} ghosts of ${n}; error ${Math.min(...err).toFixed(1)} to ${Math.max(...err).toFixed(1)} ms`);
  assert.ok(miss / n <= 0.02 && ghost / n <= 0.02);
  for (const e of err) assert.ok(Math.abs(e) < 15);
});

/** Riptide's pattern in sixteenths; each strum damps the last, upstrokes are softer. */
export function fastStrumming(bpm, upGain, noise = 0.001, bars = 8) {
  seed = bpm * 1000 + Math.round(upGain * 100);
  const step = 60 / bpm / 4, at = [], x = new Float32Array(Math.ceil((1 + bars * 16 * step) * SR));
  for (let b = 0; b < bars * 2; b++) for (const s of [0, 2, 3, 5, 6, 7]) {
    const t = 0.5 + (b * 8 + s) * step, one = new Float32Array(Math.ceil(SR * 0.7));
    strum(["Am", "G", "C", "C"][b % 4], s % 2 === 1, one, 0);
    const from = Math.round(t * SR), g = s % 2 ? upGain : 1;
    for (let i = from; i < x.length; i++) x[i] *= Math.exp(-(i - from) / (0.008 * SR));
    for (let i = 0; i < one.length && from + i < x.length; i++) x[from + i] += g * one[i];
    at.push(t);
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * rnd();
  return { x, at };
}
export function detect(x, at, options) {
  const d = new OnsetDetector(SR, options), got = [];
  for (let i = 0; i + 512 <= x.length; i += 512) got.push(...d.push(x.subarray(i, i + 512), i / SR));
  const err = at.flatMap(a => got.filter(g => Math.abs(g - a) < 0.04).slice(0, 1).map(g => (g - a) * 1000));
  return { miss: at.length - err.length, ghost: got.length - err.length, n: at.length, err };
}

test("soft upstrokes in fast strumming are heard", () => {
  let miss = 0, ghost = 0, n = 0;
  for (const [bpm, g] of [[102, 0.6], [102, 0.35], [120, 0.6]]) {
    const { x, at } = fastStrumming(bpm, g), r = detect(x, at);
    miss += r.miss; ghost += r.ghost; n += r.n;
  }
  console.log(`  fast strumming: ${miss} missed, ${ghost} ghosts of ${n}`);
  assert.ok(miss / n <= 0.05 && ghost / n <= 0.02);
});

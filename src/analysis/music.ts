// Chord vocabulary, keys, capo choice, chord shapes and tab fingering.

export const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const SHARP_SIGNS = SHARPS.map(n => n.replace("#", "♯"));

export type Quality = "maj" | "min" | "7" | "maj7" | "min7" | "sus2" | "sus4" | "dim";
export const QUALITIES: Quality[] = ["maj", "min", "7", "maj7", "min7", "sus2", "sus4", "dim"];
export const INTERVALS: Record<Quality, number[]> = {
  maj: [0, 4, 7], min: [0, 3, 7], "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], dim: [0, 3, 6],
};
const SUFFIX: Record<Quality, string> = {
  maj: "", min: "m", "7": "7", maj7: "maj7", min7: "m7", sus2: "sus2", sus4: "sus4", dim: "dim",
};

export interface Chord { root: number; quality: Quality }
export interface Key { tonic: number; minor: boolean }

const mod = (n: number, m = 12) => ((n % m) + m) % m;

/** Is this key normally written with flats? */
function usesFlats(k: Key): boolean {
  return [1, 3, 5, 8, 10].includes(mod(k.tonic + (k.minor ? 3 : 0)));
}
export const noteName = (pc: number, flats = false) => (flats ? FLATS : SHARP_SIGNS)[mod(pc)];
export const keyName = (k: Key) => `${noteName(k.tonic, usesFlats(k))} ${k.minor ? "minor" : "major"}`;
/** Name of a sounding chord, spelled for the song's key. */
export const soundingName = (c: Chord, k: Key) => noteName(c.root, usesFlats(k)) + SUFFIX[c.quality];
/** Plain label, used to look up shapes. */
export const label = (c: Chord) => SHARPS[mod(c.root)] + SUFFIX[c.quality];
export const chordTones = (c: Chord) => INTERVALS[c.quality].map(i => mod(c.root + i));
/** The shape you finger when a capo sits on the given fret. */
export const withCapo = (c: Chord, capo: number): Chord => ({ root: mod(c.root - capo), quality: c.quality });
export const shapeName = (c: Chord) => label(c).replace("#", "♯");

export const TUNING = [40, 45, 50, 55, 59, 64];
export const MAX_FRET = 15;

/** Low E to high E; -1 = don't play. */
const OPEN: Record<string, number[]> = {
  C: [-1, 3, 2, 0, 1, 0], D: [-1, -1, 0, 2, 3, 2], E: [0, 2, 2, 1, 0, 0], G: [3, 2, 0, 0, 0, 3],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], Dm: [-1, -1, 0, 2, 3, 1], Em: [0, 2, 2, 0, 0, 0],
  F: [1, 3, 3, 2, 1, 1], Bm: [-1, 2, 4, 4, 3, 2], A7: [-1, 0, 2, 0, 2, 0], B7: [-1, 2, 1, 2, 0, 2],
  C7: [-1, 3, 2, 3, 1, 0], D7: [-1, -1, 0, 2, 1, 2], E7: [0, 2, 0, 1, 0, 0], G7: [3, 2, 0, 0, 0, 1],
  Am7: [-1, 0, 2, 0, 1, 0], Em7: [0, 2, 0, 0, 0, 0], Dm7: [-1, -1, 0, 2, 1, 1],
  Cmaj7: [-1, 3, 2, 0, 0, 0], Dmaj7: [-1, -1, 0, 2, 2, 2], Fmaj7: [-1, -1, 3, 2, 1, 0],
  Gmaj7: [3, 2, 0, 0, 0, 2], Amaj7: [-1, 0, 2, 1, 2, 0], Asus2: [-1, 0, 2, 2, 0, 0],
  Asus4: [-1, 0, 2, 2, 3, 0], Dsus2: [-1, -1, 0, 2, 3, 0], Dsus4: [-1, -1, 0, 2, 3, 3], Esus4: [0, 2, 2, 2, 0, 0],
};
const HARDER: Record<string, number> = { F: 3, Bm: 3.5 };
const E_FORM: Partial<Record<Quality, number[]>> = {
  maj: [0, 2, 2, 1, 0, 0], min: [0, 2, 2, 0, 0, 0], "7": [0, 2, 0, 1, 0, 0],
  maj7: [0, 2, 1, 1, 0, 0], min7: [0, 2, 0, 0, 0, 0], sus4: [0, 2, 2, 2, 0, 0],
};
const A_FORM: Record<Quality, number[]> = {
  maj: [-1, 0, 2, 2, 2, 0], min: [-1, 0, 2, 2, 1, 0], "7": [-1, 0, 2, 0, 2, 0], maj7: [-1, 0, 2, 1, 2, 0],
  min7: [-1, 0, 2, 0, 1, 0], sus2: [-1, 0, 2, 2, 0, 0], sus4: [-1, 0, 2, 2, 3, 0], dim: [-1, 0, 1, 2, 1, -1],
};

/** Frets relative to the capo: an open shape if there is one, else the lowest barre. */
export function shape(c: Chord): number[] {
  const open = OPEN[label(c)];
  if (open) return open;
  const move = (form: number[], base: number) => {
    const f = mod(c.root - base);
    return { f, s: form.map(x => (x < 0 ? x : x + f)) };
  };
  const e = E_FORM[c.quality], a = move(A_FORM[c.quality], 9);
  const best = e && move(e, 4).f < a.f ? move(e, 4) : a;
  return best.s;
}

const difficulty = (c: Chord) => HARDER[label(c)] ?? (OPEN[label(c)] ? 1 : 5);

export interface Weighted { chord: Chord; weight: number }

/**
 * The capo fret the song was most likely played with: the one that turns its
 * chords into the easiest open shapes. A capo leaves no direct trace in audio,
 * so this is an inference, though for guitar songs a reliable one.
 */
export function chooseCapo(chords: Weighted[]): number {
  const total = chords.reduce((s, c) => s + c.weight, 0) || 1;
  let best = 0, bc = Infinity;
  for (let capo = 0; capo < 8; capo++) {
    const cost = 0.15 * capo + chords.reduce((s, c) => s + c.weight * difficulty(withCapo(c.chord, capo)), 0) / total;
    if (cost < bc - 1e-9) { bc = cost; best = capo; }
  }
  return best;
}

export function findKey(chords: Weighted[]): Key {
  const diatonic: Record<number, string> = { 0: "maj", 2: "min", 4: "min", 5: "maj", 7: "maj", 9: "min" };
  const isMin = (c: Chord) => c.quality.startsWith("min");
  let tonic = 0, bs = -1;
  for (let t = 0; t < 12; t++) {
    let s = 0;
    for (const { chord, weight } of chords) {
      const have = isMin(chord) ? "min" : "maj";
      if (diatonic[mod(chord.root - t)] === have) s += weight;
      if (chord.root === t && have === "maj") s += 0.15 * weight;
    }
    if (s > bs) { bs = s; tonic = t; }
  }
  const rel = mod(tonic + 9);
  const sum = (root: number, min: boolean) =>
    chords.reduce((s, c) => s + (c.chord.root === root && isMin(c.chord) === min ? c.weight : 0), 0);
  return sum(rel, true) > 1.5 * sum(tonic, false) ? { tonic: rel, minor: true } : { tonic, minor: false };
}

export interface Fretted { string: number; fret: number }

/**
 * Give every note a string and fret, minimising stretch and hand movement.
 * Notes that cannot be held together are dropped, quietest (last) first.
 */
export function finger(events: number[][], capo: number): Fretted[][] {
  const options = (notes: number[]): Fretted[][] => {
    let out: Fretted[][] = [[]];
    for (const m of notes) {
      const next: Fretted[][] = [];
      for (const c of out) for (let s = 0; s < 6; s++) {
        const fret = m - capo - TUNING[s];
        if (fret >= 0 && fret <= MAX_FRET - capo && !c.some(x => x.string === s)) next.push([...c, { string: s, fret }]);
      }
      out = next;
    }
    return out.filter(c => { const f = held(c); return !f.length || Math.max(...f) - Math.min(...f) <= 4; });
  };
  const held = (c: Fretted[]) => c.filter(x => x.fret > 0).map(x => x.fret);
  const hand = (c: Fretted[]) => { const f = held(c); return f.length ? f.reduce((a, b) => a + b) / f.length : null; };
  const local = (c: Fretted[]) => {
    const f = held(c);
    return f.length ? 0.25 * f.reduce((a, b) => a + b) + 0.5 * (Math.max(...f) - Math.min(...f)) : 0;
  };
  const lattice = events.map(e => {
    const notes = [...e];
    let o = options(notes);
    while (!o.length && notes.length) { notes.pop(); o = options(notes); }
    return (o.length ? o : [[]]).sort((a, b) => local(a) - local(b)).slice(0, 24);
  });
  if (!lattice.length) return [];
  let score = lattice[0].map(local), pos = lattice[0].map(hand);
  const back: number[][] = [];
  for (const col of lattice.slice(1)) {
    const s2: number[] = [], p2: (number | null)[] = [], b2: number[] = [];
    for (const c of col) {
      const h = hand(c);
      let j = 0, bc = Infinity;
      score.forEach((s, i) => {
        const p = pos[i], v = s + (h !== null && p !== null ? Math.abs(h - p) : 0);
        if (v < bc) { bc = v; j = i; }
      });
      s2.push(bc + local(c)); p2.push(h ?? pos[j]); b2.push(j);
    }
    score = s2; pos = p2; back.push(b2);
  }
  let i = score.indexOf(Math.min(...score));
  const path = [i];
  for (let k = back.length - 1; k >= 0; k--) path.push((i = back[k][i]));
  return path.reverse().map((p, k) => lattice[k][p]);
}

// Charts made from stems split with separate.worker.ts's model and settings
// must match charts made from the reference separation (more overlap).
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { chordPosteriors } from "../src/analysis/chords";
import { makeChart } from "../src/analysis/chart";
import { shapeName, withCapo } from "../src/analysis/music";
import { forAnalysis, fromInt16 } from "../src/pcm";
import { chordNet } from "./parity";

const root = new URL("..", import.meta.url).pathname;
for (const [song, bpm] of [["riptide", 101.93], ["perfect", 63.34]] as const) {
  const dir = `${root}tests/reference/${song}/`;
  test.skipIf(!existsSync(dir + "light/harmonic.pcm"))(`${song} from 10% overlap stems`, async () => {
    const pcm = (k: string, c: number) => { const b = readFileSync(`${dir}light/${k}.pcm`); return forAnalysis(fromInt16(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), c)); };
    const f32 = (k: string) => { const b = readFileSync(`${dir}${k}.f32`); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
    const chart = async (h: Float32Array, bass: Float32Array, drums: Float32Array) =>
      makeChart({ harmonic: h, bass, drums }, await chordPosteriors(h.map((v, i) => v + bass[i]), await chordNet()), "stems");
    const c = await chart(pcm("harmonic", 2), pcm("bass", 1), pcm("drums", 1)), ref = await chart(f32("harmonic"), f32("bass"), f32("drums"));
    const at = (l: { t: number; end: number }[], t: number) => l.findIndex(x => x.t <= t && t < x.end);
    let same = 0, n = 0;
    for (let t = 1; t < c.duration - 1; t += 0.05, n++) {
      const a = at(c.chords, t), b = at(ref.chords, t);
      if ((a < 0 ? "" : shapeName(withCapo(c.chords[a], c.capo))) === (b < 0 ? "" : shapeName(withCapo(ref.chords[b], ref.capo)))) same++;
    }
    const onGrid = c.beats.filter(b => ref.beats.some(r => Math.abs(r - b) < 0.05)).length / c.beats.length;
    console.log(`${song}: ${c.bpm} BPM capo ${c.capo} agreement ${(100 * same / n).toFixed(1)}% beats ${(100 * onGrid).toFixed(0)}% pattern ${c.pattern.map(p => (p.accent ? p.dir : "-")).join("")}`);
    expect(same / n).toBeGreaterThan(0.9);
    expect(c.capo).toBe(1);
    expect(Math.abs(c.bpm / bpm - 1)).toBeLessThan(0.02);
    expect(onGrid).toBeGreaterThan(0.9);
  }, 120_000);
}

// Compares this implementation with reference output from the original Python
// version. References come from copyrighted recordings, so they are not in git;
// without them these tests are skipped.
import { existsSync, readFileSync } from "node:fs";
import { InferenceSession, Tensor, env } from "onnxruntime-web";
import { expect, test } from "vitest";
import { FRAME_S, chordPosteriors, type ChordNet } from "../src/analysis/chords";
import { makeChart, type Chart } from "../src/analysis/chart";
import { onsetEnvelope } from "../src/analysis/dsp";
import { shapeName, withCapo } from "../src/analysis/music";

const root = new URL("..", import.meta.url).pathname;
env.wasm.numThreads = 1;
export async function chordNet(): Promise<ChordNet> {
  const s = await InferenceSession.create(new Uint8Array(readFileSync(root + "public/models/btc.onnx")));
  return async x => (await s.run({ x: new Tensor("float32", x, [1, 108, 144]) })).p.data as Float32Array;
}
const f32 = (p: string) => { const b = readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.length / 4).slice(); };

const names = (c: Chart) => c.chords.map(x => shapeName(withCapo(x, c.capo)));
/** Share of time during which two charts show the same chord. */
function agreement(a: { t: number; end: number; name: string }[], b: { t: number; end: number; name: string }[], dur: number) {
  const at = (l: typeof a, t: number) => l.find(x => x.t <= t && t < x.end)?.name;
  let same = 0, n = 0;
  for (let t = 1; t < dur - 1; t += 0.05) { n++; if (at(a, t) === at(b, t)) same++; }
  return same / n;
}

export function compare(song: string, expected: { capo: number; bpm: number; sub: number; loop: string[]; loops: number; agree: number }) {
  const dir = `${root}tests/reference/${song}/`, run = test.skipIf(!existsSync(dir + "chart.json"));
  run(`${song}: matches the reference and the taught arrangement`, async () => {
    const [harmonic, bass, drums] = ["harmonic", "bass", "drums"].map(k => f32(`${dir}${k}.f32`));
    const ref = JSON.parse(readFileSync(dir + "chart.json", "utf8")), duration = harmonic.length / 22050;
    const e = onsetEnvelope(harmonic), e0 = f32(dir + "env.f32");
    let worst = 0;
    for (let i = 0; i < e0.length; i++) worst = Math.max(worst, Math.abs(e[i] - e0[i]));
    const net = await chordNet(), check = async (source: "stems" | "mix") => {
      const y = harmonic.map((v, i) => v + bass[i] + (source === "mix" ? drums[i] : 0));
      let t0 = performance.now();
      const post = await chordPosteriors(y, net), t1 = performance.now() - t0;
      t0 = performance.now();
      const c = makeChart(source === "stems" ? { harmonic, bass, drums } : { harmonic: y, bass: null, drums: null }, post, source);
      const t2 = performance.now() - t0, lp = f32(dir + "logp.f32");
      let d = 0, n = 0;
      for (let f = 0; f < post.frames; f++) for (let s = 0; s < 97; s++) { d += Math.abs(Math.exp(post.logp[f * 97 + s]) - Math.exp(lp[f * 97 + s])); n = f + 1; }
      const near = c.beats.map(b => Math.min(...ref.beats.map((r: number) => Math.abs(r - b)))).sort((a, b) => a - b);
      const nm = names(c), k = expected.loop.length, loops = nm.filter((_, i) => expected.loop.every((x, j) => nm[i + j] === x)).length;
      const agree = agreement(c.chords.map((x, i) => ({ ...x, name: nm[i] })), ref.chords, duration);
      console.log(`${song}/${source}: ${c.bpm} BPM sub ${c.subdivision} capo ${c.capo} tuning ${c.tuningCents}c loops ${loops}/${k} | chord agreement ${(100 * agree).toFixed(1)}% | beat diff p50 ${(1000 * near[near.length >> 1]).toFixed(0)} p95 ${(1000 * near[Math.floor(near.length * 0.95)]).toFixed(0)} ms | envelope max diff ${worst.toFixed(4)} | posterior L1/frame ${(d / n).toFixed(3)} | notes ${c.notes.length} vs ${new Set(ref.notes.map((x: { t: number }) => x.t)).size} | chords ${(t1 / 1000).toFixed(1)}s chart ${(t2 / 1000).toFixed(1)}s`);
      console.log(`   pattern ${c.pattern.map(p => (p.accent ? p.dir : "-")).join("")} ref ${ref.pattern.map((p: { dir: string; accent: number }) => (p.accent ? p.dir : "-")).join("")}`);
      const moved = (o: number) => c.beats.slice(1, -1).reduce((sum, b, i) => {
        const f = Math.round((b + o * (c.beats[i + 2] - b) - 0.05) / FRAME_S), p = (g: number, x: number) => Math.exp(post.logp[g * 97 + x] ?? -99);
        let v = 0;
        for (let x = 0; x < 97; x++) v += Math.abs(p(f - 2, x) - p(f + 1, x));
        return sum + v;
      }, 0), onBeat = moved(0) / moved(0.5);
      console.log(`   chord change on / between beats: ${onBeat.toFixed(2)}`);
      return { c, agree, loops, onBeat };
    };
    const s = await check("stems"), m = await check("mix");
    expect(worst).toBeLessThan(0.01);
    // Riptide differs on purpose: the original slipped off the beat in two
    // quiet passages, which following the chord changes puts right.
    expect(s.agree).toBeGreaterThan(expected.agree);
    // Independent of the reference: chords must change on beats, not between.
    expect(s.onBeat).toBeGreaterThan(2);
    for (const r of [s, m]) {
      expect(r.c.capo).toBe(expected.capo);
      expect(Math.abs(r.c.bpm / expected.bpm - 1)).toBeLessThan(0.02);
      expect(r.c.subdivision).toBe(expected.sub);
      expect(r.loops).toBeGreaterThanOrEqual(expected.loops);
    }
  }, 120_000);
}

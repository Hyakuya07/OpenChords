// Splits a song with HT-Demucs on the CPU, a segment at a time, keeping the
// playable part (guitar + piano + other), the bass and the drums.
import { Tensor, loadModel } from "./ort";

const SEGMENT = 343980, FADE = Math.floor(SEGMENT * 0.1), STRIDE = SEGMENT - FADE;

self.onmessage = async ({ data: { models, mix } }: MessageEvent<{ models: string; mix: Int16Array }>) => {
  try {
    const s = await loadModel(models + "htdemucs_6s.onnx", { graphOptimizationLevel: "disabled", enableCpuMemArena: false, enableMemPattern: false });
    const total = mix.length / 2, harmonic = new Int16Array(total * 2), bass = new Int16Array(total), drums = new Int16Array(total);
    const tail = Array.from({ length: 4 }, () => new Float32Array(FADE)), seg = Array.from({ length: 4 }, () => new Float32Array(SEGMENT));
    const s16 = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32768)));
    for (let start = 0; start < total; start += STRIDE) {
      const n = Math.min(SEGMENT, total - start), last = start + SEGMENT >= total, x = new Float32Array(2 * SEGMENT);
      for (let i = 0; i < n; i++) { x[i] = mix[(start + i) * 2] / 32768; x[SEGMENT + i] = mix[(start + i) * 2 + 1] / 32768; }
      const y = (await s.run({ mix: new Tensor("float32", x, [1, 2, SEGMENT]) })).stems.data as Float32Array;
      const at = (stem: number, c: number, i: number) => y[(stem * 2 + c) * SEGMENT + i];
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 2; c++) seg[c][i] = at(2, c, i) + at(4, c, i) + at(5, c, i);
        seg[2][i] = (at(1, 0, i) + at(1, 1, i)) / 2;
        seg[3][i] = (at(0, 0, i) + at(0, 1, i)) / 2;
        if (start && i < FADE) { const w = (i + 0.5) / FADE; for (let c = 0; c < 4; c++) seg[c][i] = seg[c][i] * w + tail[c][i] * (1 - w); }
      }
      for (let i = 0; i < (last ? n : STRIDE); i++) {
        harmonic[(start + i) * 2] = s16(seg[0][i]); harmonic[(start + i) * 2 + 1] = s16(seg[1][i]);
        bass[start + i] = s16(seg[2][i]); drums[start + i] = s16(seg[3][i]);
      }
      self.postMessage({ progress: Math.min(1, (start + n) / total) });
      if (last) break;
      seg.forEach((v, c) => tail[c].set(v.subarray(STRIDE)));
    }
    self.postMessage({ harmonic, bass, drums }, { transfer: [harmonic.buffer, bass.buffer, drums.buffer] });
  } catch (e) {
    console.error(e);
    self.postMessage({ error: "The instruments could not be separated. There may not be enough free memory." });
  }
};

// 16-bit PCM <-> float helpers.
import { decimate } from "./analysis/dsp";

export function toInt16(...channels: Float32Array[]): Int16Array<ArrayBuffer> {
  const k = channels.length, out = new Int16Array(channels[0].length * k);
  channels.forEach((c, j) => { for (let i = 0; i < c.length; i++) out[i * k + j] = Math.max(-32768, Math.min(32767, Math.round(c[i] * 32768))); });
  return out;
}
export function fromInt16(x: Int16Array, channels: number): Float32Array<ArrayBuffer>[] {
  return Array.from({ length: channels }, (_, j) => {
    const out = new Float32Array(Math.floor(x.length / channels));
    for (let i = 0; i < out.length; i++) out[i] = x[i * channels + j] / 32768;
    return out;
  });
}
export const readInt16 = async (b: Blob) => new Int16Array(await b.arrayBuffer());

/** Mono 22.05 kHz, the rate the analysis works at, from 44.1 kHz channels. */
export function forAnalysis(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return decimate(channels[0]);
  const [l, r] = channels, m = new Float32Array(l.length);
  for (let i = 0; i < m.length; i++) m[i] = (l[i] + r[i]) / 2;
  return decimate(m);
}

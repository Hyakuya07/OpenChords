// Chord recognition and charting, off the main thread.
import { chordPosteriors, type ChordNet, type Posteriors } from "./chords";
import { makeChart, type Chart } from "./chart";
import { Tensor, loadModel } from "./ort";
import type { Corrections, Stems } from "./rhythm";

export interface ChartRequest {
  models: string;
  source: Chart["source"];
  stems: Stems;
  corrections: Corrections;
  /** Reuse earlier chord posteriors, e.g. when only the beat is corrected. */
  posteriors?: Posteriors;
}
export type ChartReply = { chart: Chart; posteriors: Posteriors } | { error: string };

let net: Promise<ChordNet> | null = null;
const getNet = (base: string) => (net ??= loadModel(base + "btc.onnx").then(s => async x =>
  (await s.run({ x: new Tensor("float32", x, [1, 108, 144]) })).p.data as Float32Array));

self.onmessage = async ({ data }: MessageEvent<ChartRequest>) => {
  let reply: ChartReply;
  try {
    const { stems, source, corrections } = data;
    let posteriors = data.posteriors;
    if (!posteriors) {
      const y = stems.harmonic.slice();
      if (stems.bass) for (let i = 0; i < y.length; i++) y[i] += stems.bass[i] ?? 0;
      posteriors = await chordPosteriors(y, await getNet(data.models));
    }
    reply = { chart: makeChart(stems, posteriors, source, corrections), posteriors };
  } catch (e) {
    console.error(e);
    reply = { error: "The chords and beat could not be worked out for this recording." };
  }
  self.postMessage(reply);
};

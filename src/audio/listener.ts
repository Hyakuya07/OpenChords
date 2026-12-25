// Microphone -> timed onsets, and the recent sound for pitch checks.
import { audio } from "./engine";
import { OnsetDetector } from "./hearing";

let worklet: Promise<void> | null = null;

export class Listener {
  readonly detector = new OnsetDetector(audio().sampleRate);
  onOnset: (t: number) => void = () => {};
  level = 0;
  private ring = new Float32Array(Math.ceil(audio().sampleRate / 512) * 512);
  private end = 0;
  private waiting: { from: number; until: number; done: (x: Float32Array) => void }[] = [];
  private node: AudioWorkletNode | null = null;
  private source: AudioNode | null = null;
  private stream: MediaStream | null = null;

  /** source replaces the microphone in tests. */
  async start(source?: AudioNode): Promise<void> {
    await audio().resume();
    if (!source) {
      // Voice processing would eat strums, so it must all be off.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }
    this.source = source ?? audio().createMediaStreamSource(this.stream!);
    await (worklet ??= audio().audioWorklet.addModule(new URL("mic.worklet.js", document.baseURI).href));
    this.node = new AudioWorkletNode(audio(), "mic", { numberOfOutputs: 0 });
    this.node.port.onmessage = e => this.block(e.data);
    this.source.connect(this.node);
  }
  private block({ t, x }: { t: number; x: Float32Array }): void {
    const sr = audio().sampleRate;
    this.ring.copyWithin(0, x.length);
    this.ring.set(x, this.ring.length - x.length);
    this.end = t + x.length / sr;
    for (const o of this.detector.push(x, t)) this.onOnset(o);
    this.level = Math.max(this.detector.level, this.level * 0.92);
    this.waiting = this.waiting.filter(w => {
      if (this.end < w.until) return true;
      const at = (c: number) => Math.max(0, this.ring.length - Math.round((this.end - c) * sr));
      w.done(this.ring.slice(at(w.from), at(w.until)));
      return false;
    });
  }
  /** Resolves with the sound from just after an onset, skipping the pick noise. */
  after(onset: number, seconds: number): Promise<Float32Array> {
    return new Promise(done => this.waiting.push({ from: onset + 0.03, until: onset + 0.03 + seconds, done }));
  }
  /** The most recent samples. */
  recent(n: number): Float32Array { return this.ring.slice(this.ring.length - n); }
  stop(): void {
    if (this.node) this.node.port.onmessage = null;
    if (this.node) this.source?.disconnect(this.node);
    this.stream?.getTracks().forEach(t => t.stop());
  }
}

/** Turns a failed start() into something the player can act on. */
export function micError(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError") return "Microphone access is blocked. Allow it in your settings, then try again.";
  if (name === "NotFoundError") return "No microphone was found. Connect one, then try again.";
  return "The microphone could not be started. Close other apps that use it, then try again.";
}

// Playback: both stems through one time-stretcher, so they can never drift
// apart, plus the metronome. Also the single source of truth for "where in the
// song are we?", for any moment on the audio clock.
import type { TempoMap } from "./timing";

// The separation model works at 44.1 kHz; using it everywhere avoids resampling.
export const RATE = 44100;
const LEAD = 0.15; // schedule this far ahead so the stretcher can prime itself

interface StretchNode extends AudioWorkletNode {
  schedule(s: { active: boolean; output?: number; input?: number; rate?: number; semitones?: number }): Promise<void>;
  addBuffers(b: Float32Array[], transfer?: Transferable[]): Promise<number>;
  dropBuffers(): Promise<void>;
}
type StretchFactory = (ctx: BaseAudioContext, o: AudioWorkletNodeOptions) => Promise<StretchNode>;

let context: AudioContext | null = null;
/** One AudioContext for the whole app. */
export const audio = () => (context ??= new AudioContext({ latencyHint: "interactive", sampleRate: RATE }));
/** Seconds between a sample being rendered and being heard. */
export const outputDelay = () => audio().outputLatency || audio().baseLatency || 0;

interface Anchor { at: number; pos: number; rate: number }

export class Engine {
  readonly ctx = audio();
  readonly guitar = this.ctx.createGain();
  readonly backing = this.ctx.createGain();
  private clicks = this.ctx.createGain();
  playing = false;
  rate = 1;
  pos = 0;
  click = false;
  loop: { start: number; end: number } | null = null;
  duration = 0;
  private semitones = 0;
  private node: StretchNode | null = null;
  private anchors: Anchor[] = [{ at: 0, pos: 0, rate: 0 }];
  private nextClick: number | null = null;
  private countEnd = 0;
  private clickFloor = 0;
  private voices = new Set<OscillatorNode>();

  constructor(public map: TempoMap) {
    this.clicks.gain.value = 0.5;
    for (const g of [this.guitar, this.backing, this.clicks]) g.connect(this.ctx.destination);
  }

  /** guitar may be missing before separation: then the whole mix plays as backing. */
  async load(mix: AudioBuffer, guitar: Float32Array<ArrayBuffer>[] | null): Promise<void> {
    // The library builds its worklet from its own source text, which bundling
    // would break, so it is loaded as is.
    const url = new URL("vendor/SignalsmithStretch.mjs", document.baseURI).href;
    const create = (await import(/* @vite-ignore */ url)).default as StretchFactory;
    const right = (b: AudioBuffer) => b.getChannelData(b.numberOfChannels > 1 ? 1 : 0), n = mix.length;
    const back = [mix.getChannelData(0).slice(), right(mix).slice()];
    const chans = [...back];
    if (guitar) {
      const g = guitar.map(c => { if (c.length === n) return c; const o = new Float32Array(n); o.set(c.subarray(0, n)); return o; });
      // Subtracting keeps guitar + backing identical to the recording.
      back.forEach((b, c) => { for (let i = 0; i < n; i++) b[i] -= g[c][i]; });
      chans.push(...g);
    }
    this.duration = mix.duration;
    this.node = await create(this.ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [chans.length] });
    await this.node.addBuffers(chans, chans.map(c => c.buffer as ArrayBuffer));
    const split = this.ctx.createChannelSplitter(chans.length);
    this.node.connect(split);
    [this.backing, this.guitar].slice(0, chans.length / 2).forEach((gain, i) => {
      const merge = this.ctx.createChannelMerger(2);
      split.connect(merge, i * 2, 0);
      split.connect(merge, i * 2 + 1, 1);
      merge.connect(gain);
    });
  }

  /** Song time rendered at audio-clock time c. */
  songTime(c: number): number {
    if (!this.playing) return this.pos;
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.at <= c) a = x;
    return a.pos + (c - a.at) * a.rate;
  }
  /** Song time the player is hearing right now. */
  get heard(): number { return this.songTime(this.ctx.currentTime - outputDelay()); }
  /** Audio-clock time at which song time t is rendered (valid from the latest anchor on). */
  clockTime(t: number): number {
    const a = this.anchors[this.anchors.length - 1];
    return a.at + (t - a.pos) / a.rate;
  }

  /** Start at the current position after countIn beats of clicks. */
  play(countIn = 0): void {
    if (this.playing || !this.node) return;
    const m = this.map, from = countIn ? m.beatToTime(Math.ceil(m.timeToBeat(this.pos) - 1e-6) - countIn) : this.pos;
    const at = this.ctx.currentTime + LEAD + (this.pos - from) / this.rate;
    this.anchors = [{ at, pos: this.pos, rate: this.rate }];
    this.playing = true;
    void this.node.schedule({ active: true, output: at, input: this.pos, rate: this.rate, semitones: this.semitones });
    this.countEnd = this.pos - 1e-3;
    this.nextClick = Math.ceil(m.timeToBeat(from) - 1e-6);
    this.clickFloor = this.ctx.currentTime;
    this.tick();
  }
  pause(): void {
    if (!this.playing) return;
    this.pos = Math.min(Math.max(0, this.heard), this.duration);
    this.playing = false;
    void this.node?.schedule({ active: false, output: this.ctx.currentTime });
    for (const v of this.voices) v.stop();
    this.voices.clear();
  }
  seek(t: number): void {
    const was = this.playing;
    this.pause();
    this.pos = Math.min(Math.max(0, t), this.duration);
    if (was) this.play();
  }
  setRate(rate: number): void {
    if (this.playing) this.jump(this.ctx.currentTime + LEAD, null, rate);
    this.rate = rate;
  }
  setSemitones(s: number): void {
    if (s === this.semitones) return;
    this.semitones = s;
    if (this.playing) this.jump(this.ctx.currentTime + LEAD, null, this.rate);
  }
  private jump(at: number, pos: number | null, rate: number): void {
    const p = pos ?? this.songTime(at);
    this.anchors = this.anchors.filter(a => a.at < at).slice(-3);
    this.anchors.push({ at, pos: p, rate });
    void this.node?.schedule({ active: true, output: at, input: p, rate, semitones: this.semitones });
    this.nextClick = null;
  }

  /** Call often while playing: loops and metronome are scheduled just ahead. */
  tick(): void {
    if (!this.playing) return;
    const now = this.ctx.currentTime, a = this.anchors[this.anchors.length - 1];
    if (this.loop && a.at <= now && a.pos < this.loop.end) {
      const end = this.clockTime(this.loop.end);
      if (end - now < LEAD * 1.5) this.jump(Math.max(end, now + 0.02), this.loop.start, this.rate);
    }
    this.scheduleClicks(now, now + 0.12);
  }
  private scheduleClicks(now: number, until: number): void {
    const m = this.map, a = this.anchors[this.anchors.length - 1];
    this.nextClick ??= Math.ceil(m.timeToBeat(this.songTime(Math.max(a.at, now))) - 1e-3);
    for (;;) {
      const t = m.beatToTime(this.nextClick), c = this.clockTime(t);
      if (c >= until) break;
      const counting = t < this.countEnd;
      if (c >= this.clickFloor && (this.click || counting)) this.beep(c, !counting && m.position(t + 0.001).beat === 1 ? 1600 : 1050);
      this.nextClick++;
    }
  }
  beep(at: number, freq: number): void {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.8, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    o.connect(g).connect(this.clicks);
    o.start(at); o.stop(at + 0.06);
    this.voices.add(o);
    o.onended = () => this.voices.delete(o);
  }
  dispose(): void {
    this.pause();
    void this.node?.dropBuffers();
    this.node?.disconnect();
    for (const g of [this.guitar, this.backing, this.clicks]) g.disconnect();
  }
}

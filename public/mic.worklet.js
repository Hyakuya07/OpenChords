// Ships raw microphone samples, stamped with the audio clock, to the page.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(512);
    this.n = 0;
  }
  process(inputs) {
    const x = inputs[0][0];
    if (!x) return true;
    if (this.n === 0) this.t = currentTime;
    this.buf.set(x, this.n);
    this.n += x.length;
    if (this.n >= this.buf.length) {
      this.port.postMessage({ t: this.t, x: this.buf.slice() });
      this.n = 0;
    }
    return true;
  }
}
registerProcessor("mic", Mic);

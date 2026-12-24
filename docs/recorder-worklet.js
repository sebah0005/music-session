// Captura el micrófono con el número de muestra exacto del reloj de audio.
class Recorder extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; this.frame = 0; }
  process([input]) {
    const x = input[0];
    if (!this.n) this.frame = currentFrame;
    if (x) this.buf.set(x, this.n); else this.buf.fill(0, this.n, this.n + 128);
    this.n += 128;
    if (this.n >= 2048) { const b = this.buf; this.port.postMessage({ frame: this.frame, data: b }, [b.buffer]); this.buf = new Float32Array(2048); this.n = 0; }
    return true;
  }
}
registerProcessor('recorder', Recorder);

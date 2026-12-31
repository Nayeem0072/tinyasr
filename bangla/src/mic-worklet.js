// Microphone input to 16 kHz mono in 40 ms chunks: linear interpolation, over a 3-tap average when the input rate is
// at least twice as high.
registerProcessor("mic", class extends AudioWorkletProcessor {
  step = sampleRate / 16000;
  t = 0;         // next output position, relative to this block
  prevIn = 0;    // last input sample of the block before
  prevOut = 0;   // the same after averaging
  out = [];
  process([input]) {
    const c = input[0];
    if (!c) return true;
    const n = c.length, x = new Float32Array(n);
    for (let i = 0; i < n; i++)
      x[i] = this.step >= 2 ? ((i ? c[i - 1] : this.prevIn) + c[i] + (i + 1 < n ? c[i + 1] : c[i])) / 3 : c[i];
    let t = this.t;
    for (; t < n - 1; t += this.step) {
      const k = Math.floor(t), a = k < 0 ? this.prevOut : x[k];
      this.out.push(a + (x[k + 1] - a) * (t - k));
    }
    this.t = t - n; this.prevIn = c[n - 1]; this.prevOut = x[n - 1];
    if (this.out.length >= 640) {
      const chunk = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
});

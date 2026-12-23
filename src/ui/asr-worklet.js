'use strict';
// Resamples microphone input from the device sample rate to 16 kHz mono Float32
// (3-tap box average when downsampling >= 2x + linear interpolation), emitting 40 ms (640-sample) frames.
class GlintPcm16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.prevRaw = 0;
    this.prevFilt = 0;
    this.out = [];
  }

  process(inputs) {
    const ch = inputs && inputs[0] && inputs[0][0];
    if (!ch || !ch.length) return true;
    const r = this.ratio;
    const n = ch.length;
    const filtered = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? ch[j - 1] : this.prevRaw;
      const b = ch[j];
      const d = j + 1 < n ? ch[j + 1] : ch[j];
      filtered[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.phase;
    while (t < n - 1) {
      const k = Math.floor(t);
      const frac = t - k;
      const left = k < 0 ? this.prevFilt : filtered[k];
      this.out.push(left + (filtered[k + 1] - left) * frac);
      t += r;
    }
    this.phase = t - n;
    this.prevRaw = ch[n - 1];
    this.prevFilt = filtered[n - 1];
    if (this.out.length >= 640) {
      const frame = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(frame, [frame.buffer]);
    }
    return true;
  }
}

registerProcessor('glint-pcm16k', GlintPcm16kProcessor);

// One capture supplies both ElevenLabs live STT and the backend Nemotron model.
class SessionCapture extends AudioWorkletProcessor {
  constructor() {
    super(); this.phase = 0; this.sum = 0; this.count = 0;
    this.chunk = new Int16Array(3200); this.offset = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input) for (const sample of input) {
      this.sum += sample; this.count++; this.phase += 16000;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        const value = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = this.count = 0;
        this.chunk[this.offset++] = Math.round(value * (value < 0 ? 32768 : 32767));
        if (this.offset === this.chunk.length) {
          this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
          this.chunk = new Int16Array(3200); this.offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('session-capture', SessionCapture);

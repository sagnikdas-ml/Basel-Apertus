class ConciergeCapture extends AudioWorkletProcessor {
  constructor() { super(); this.pending = []; this.size = 0; }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      this.pending.push(channel.slice()); this.size += channel.length;
      if (this.size >= sampleRate / 10) {
        const audio = new Float32Array(this.size); let offset = 0;
        for (const part of this.pending) { audio.set(part, offset); offset += part.length; }
        this.port.postMessage(audio, [audio.buffer]); this.pending = []; this.size = 0;
      }
    }
    return true;
  }
}
registerProcessor('concierge-capture', ConciergeCapture);

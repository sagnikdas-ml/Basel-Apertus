// The same audible signal drives both playback and mouth movement.
export class AudioEngine {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private frame = 0;
  private stopStream: (() => void) | null = null;
  private finish: (() => void) | null = null;
  async unlock() {
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([this.context.resume(), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Your browser needs one tap on the microphone to enable voice playback.')), 4000); })]);
      } finally { if (timer !== undefined) clearTimeout(timer); }
    }
    return this.context;
  }
  stop() {
    this.stopStream?.(); this.stopStream = null;
    cancelAnimationFrame(this.frame);
    if (this.source) this.source.onended = null;
    try { this.source?.stop(); } catch { /* Already ended. */ }
    this.source?.disconnect(); this.source = null;
    this.finish?.(); this.finish = null;
    document.documentElement.style.setProperty('--energy', '0');
    document.documentElement.style.setProperty('--mouth-open', '0');
    document.documentElement.style.setProperty('--viseme', '0');
  }
  async play(bytes: ArrayBuffer, signal: AbortSignal) {
    const ctx = await this.unlock();
    const buffer = await ctx.decodeAudioData(bytes);
    if (signal.aborted) return;
    this.stop();
    const source = ctx.createBufferSource();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.55;
    source.buffer = buffer; source.connect(analyser); analyser.connect(ctx.destination);
    this.source = source;
    const waveform = new Float32Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    let smooth = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(waveform); analyser.getByteFrequencyData(spectrum);
      const rms = Math.sqrt(waveform.reduce((sum, v) => sum + v * v, 0) / waveform.length);
      const target = Math.min(1, Math.max(0, (rms - 0.012) * 7));
      smooth += (target - smooth) * (target > smooth ? 0.65 : 0.35);
      // Spectral balance distinguishes a rounded vowel from a wide vowel.
      const low = spectrum.slice(2, 12).reduce((a, b) => a + b, 0) / 10;
      const high = spectrum.slice(12, 45).reduce((a, b) => a + b, 0) / 33;
      const round = high / Math.max(1, low) < 0.48;
      const style = document.documentElement.style;
      style.setProperty('--energy', String(smooth));
      style.setProperty('--viseme', String(smooth < 0.08 ? 0 : smooth < 0.24 ? 1 : round ? 2 : 3));
      style.setProperty('--mouth-open', String(smooth));
      style.setProperty('--mouth-width', `${round ? 28 + smooth * 6 : 42 + smooth * 15}px`);
      this.frame = requestAnimationFrame(tick);
    };
    await new Promise<void>((resolve) => {
      let ended = false;
      const done = () => {
        if (ended) return;
        ended = true;
        source.onended = null;
        source.disconnect();
        if (this.source === source) this.source = null;
        signal.removeEventListener('abort', abort);
        cancelAnimationFrame(this.frame); analyser.disconnect();
        document.documentElement.style.setProperty('--mouth-open', '0');
    document.documentElement.style.setProperty('--viseme', '0');
        document.documentElement.style.setProperty('--energy', '0');
        this.finish = null; resolve();
      };
      const abort = () => this.stop();
      this.finish = done; source.onended = done;
      signal.addEventListener('abort', abort, { once: true });
      source.start(); tick();
    });
  }
  async playPCM(stream: ReadableStream<Uint8Array>, signal: AbortSignal) {
    const ctx = await this.unlock();
    if (signal.aborted) { await stream.cancel().catch(() => {}); return; }
    this.stop();
    const reader = stream.getReader();
    const analyser = ctx.createAnalyser(); analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.5;
    analyser.connect(ctx.destination);
    const waveform = new Float32Array(512), spectrum = new Uint8Array(256);
    const sources = new Set<AudioBufferSourceNode>();
    let ended = false, allRead = false, carry = new Uint8Array(0), nextStart = ctx.currentTime + 0.045;
    let smooth = 0;
    let complete!: () => void;
    const playbackFinished = new Promise<void>(resolve => { complete = resolve; });
    const cleanup = () => {
      if (ended) return; ended = true;
      signal.removeEventListener('abort', cleanup); cancelAnimationFrame(this.frame);
      for (const node of sources) { node.onended = null; try { node.stop(); } catch { /* Ended. */ } node.disconnect(); }
      sources.clear(); analyser.disconnect(); void reader.cancel().catch(() => {});
      this.stopStream = null;
      document.documentElement.style.setProperty('--mouth-open', '0');
    document.documentElement.style.setProperty('--viseme', '0');
      document.documentElement.style.setProperty('--energy', '0'); complete();
    };
    this.stopStream = cleanup; signal.addEventListener('abort', cleanup, { once: true });
    const animate = () => {
      if (ended) return;
      analyser.getFloatTimeDomainData(waveform); analyser.getByteFrequencyData(spectrum);
      const rms = Math.sqrt(waveform.reduce((sum, v) => sum + v * v, 0) / waveform.length);
      const target = Math.min(1, Math.max(0, (rms - 0.008) * 8));
      smooth += (target - smooth) * (target > smooth ? 0.7 : 0.4);
      const low = spectrum.slice(2, 12).reduce((a, b) => a + b, 0) / 10;
      const high = spectrum.slice(12, 45).reduce((a, b) => a + b, 0) / 33;
      const style = document.documentElement.style;
      style.setProperty('--energy', String(smooth)); style.setProperty('--mouth-open', String(smooth));
      style.setProperty('--viseme', String(smooth < 0.08 ? 0 : smooth < 0.24 ? 1 : high / Math.max(1, low) < 0.48 ? 2 : 3));
      style.setProperty('--mouth-width', `${high / Math.max(1, low) < 0.48 ? 27 + smooth * 5 : 38 + smooth * 13}px`);
      this.frame = requestAnimationFrame(animate);
    };
    animate();
    try {
      while (!ended) {
        const { value, done } = await reader.read();
        if (done || ended) break;
        const bytes = new Uint8Array(carry.length + value.length); bytes.set(carry); bytes.set(value, carry.length);
        const samples = Math.floor(bytes.length / 2);
        carry = bytes.length % 2 ? bytes.slice(-1) : new Uint8Array(0);
        if (!samples) continue;
        const buffer = ctx.createBuffer(1, samples, 24000);
        const floats = buffer.getChannelData(0); const view = new DataView(bytes.buffer);
        for (let i = 0; i < samples; i++) floats[i] = view.getInt16(i * 2, true) / 32768;
        const node = ctx.createBufferSource(); node.buffer = buffer; node.connect(analyser); sources.add(node);
        node.onended = () => { node.disconnect(); sources.delete(node); if (allRead && sources.size === 0) cleanup(); };
        nextStart = Math.max(nextStart, ctx.currentTime + 0.025);
        node.start(nextStart); nextStart += buffer.duration;
      }
      allRead = true;
      if (!sources.size) cleanup();
      await playbackFinished;
    } finally { cleanup(); reader.releaseLock(); }
  }
  async dispose() { this.stop(); await this.context?.close(); this.context = null; }
}

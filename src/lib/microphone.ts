// A single owner and capture pipeline for cloud transcription or local voice samples.
let releaseOwner: (() => void) | null = null;
export async function captureMicrophone(signal: AbortSignal, onAudio: (audio: Float32Array, sampleRate: number) => void) {
  releaseOwner?.();
  let stream: MediaStream | undefined, context: AudioContext | undefined, source: MediaStreamAudioSourceNode | undefined, worklet: AudioWorkletNode | undefined;
  let closed = false;
  const resume = () => { if (!closed && context && ['suspended', 'interrupted'].includes(context.state)) void context.resume().catch(() => {}); };
  window.addEventListener('focus', resume); document.addEventListener('visibilitychange', resume);

  const close = () => {
    if (closed) return; closed = true; window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); signal.removeEventListener('abort', close);
    worklet?.disconnect(); source?.disconnect(); stream?.getTracks().forEach(track => track.stop());
    void context?.close().catch(() => {});
    if (releaseOwner === close) releaseOwner = null;
  };
  releaseOwner = close; signal.addEventListener('abort', close, { once: true });
  try {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (closed || signal.aborted) { stream.getTracks().forEach(track => track.stop()); throw new DOMException('Aborted', 'AbortError'); }
    context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule('/audio/capture.js');
    if (closed) throw new DOMException('Aborted', 'AbortError');
    source = context.createMediaStreamSource(stream); worklet = new AudioWorkletNode(context, 'concierge-capture');
    const silence = context.createGain(); silence.gain.value = 0;
    worklet.port.onmessage = event => { if (!closed) onAudio(event.data, context!.sampleRate); };
    source.connect(worklet); worklet.connect(silence); silence.connect(context.destination);
    await context.resume(); context.onstatechange = resume; return close;
  } catch (error) { close(); throw error; }
}
export function pcm16(audio: Float32Array, rate: number): Int16Array<ArrayBuffer> {
  const length = Math.floor(audio.length * 16000 / rate); const result = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * rate / 16000), end = Math.max(start + 1, Math.floor((i + 1) * rate / 16000));
    let sum = 0; for (let j = start; j < end && j < audio.length; j++) sum += audio[j];
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    result[i] = sample * (sample < 0 ? 32768 : 32767);
  }
  return result;
}
export async function recordVoiceSample(signal: AbortSignal, seconds: number, progress: (seconds: number) => void): Promise<Blob> {
  const chunks: Int16Array<ArrayBuffer>[] = []; let count = 0;
  let close: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const aborted = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
      signal.addEventListener('abort', aborted, { once: true });
      captureMicrophone(signal, (audio, rate) => {
        const chunk = pcm16(audio, rate); chunks.push(chunk); count += chunk.length; progress(count / 16000);
        if (count >= seconds * 16000) { clearTimeout(timer); signal.removeEventListener('abort', aborted); resolve(); }
      }).then(stop => {
        close = stop;
        if (signal.aborted) { stop(); aborted(); return; }
        timer = setTimeout(() => { signal.removeEventListener('abort', aborted); reject(new Error('The microphone stopped sending audio.')); }, (seconds + 5) * 1000);
      }).catch(error => { signal.removeEventListener('abort', aborted); reject(error); });
    });
    const header = new ArrayBuffer(44), view = new DataView(header);
    const write = (offset: number, text: string) => [...text].forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
    write(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); write(8, 'WAVE'); write(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, count * 2, true);
    return new Blob([header, ...chunks], { type: 'audio/wav' });
  } finally { close?.(); }
}

import { captureMicrophone, pcm16 } from './microphone';
import { inactivityDeadline } from './inactivity';
import { AUTO_STT_LANGUAGES, isAllowedLanguage, recognitionLanguage, transcriptAllowed } from '../shared/languages';
export type LiveMicrophone = { stop: () => void; cancel: () => void };
export async function openLiveMicrophone({ signal, onPartial, onFinal, onReady, onError, language = 'auto' }: {
  language?: string; signal: AbortSignal; onPartial: (text: string) => void; onFinal: (text: string) => void;
  onReady: () => void; onError: (error: Error) => void;
}): Promise<LiveMicrophone> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires HTTPS or localhost. You can also type below.');
  if (!isAllowedLanguage(language)) throw new Error('Choose an EU or Swiss language.');
  const sdk = import('@elevenlabs/client');
  const response = await fetch('/api/realtime-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }), signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not connect to live transcription.');
  if (signal.aborted) return { stop() {}, cancel() {} };
  const { Scribe, RealtimeEvents, CommitStrategy, AudioFormat } = await sdk;
  if (signal.aborted) return { stop() {}, cancel() {} };
  const connection = Scribe.connect({
    token: data.token, modelId: data.model, commitStrategy: CommitStrategy.VAD,
    vadSilenceThresholdSecs: 2, vadThreshold: 0.4,
    audioFormat: AudioFormat.PCM_16000, sampleRate: 16000,
    languageCode: recognitionLanguage(language),
    secondaryLanguages: language === 'auto' ? AUTO_STT_LANGUAGES.slice(1) : [],
  });
  let closeMicrophone: (() => void) | undefined;
  let closed = false, partial = '', timer: ReturnType<typeof setTimeout>;
  const idle = inactivityDeadline(() => { cleanup(); if (!signal.aborted) onFinal(''); });
  const cleanup = () => { if (closed) return; closed = true; idle.dispose(); clearTimeout(timer); signal.removeEventListener('abort', cleanup); closeMicrophone?.(); connection.close(); document.documentElement.style.setProperty('--energy', '0'); };
  const error = (message: string) => { if (closed) return; cleanup(); if (!signal.aborted) onError(new Error(message)); };
  const finish = (text: string) => {
    if (closed || signal.aborted || !text.trim()) return;
    if (!transcriptAllowed(text)) { error('Please repeat in English, German, French, Italian or another selected EU language.'); return; }
    cleanup(); onFinal(text.trim());
  };
  timer = setTimeout(() => error('Live transcription did not connect. Tap the microphone to reconnect.'), 10000);
  signal.addEventListener('abort', cleanup, { once: true });
  connection.on(RealtimeEvents.SESSION_STARTED, () => {
    if (closed) return;
    void captureMicrophone(signal, (audio, rate) => {
      if (closed) return;
      const samples = pcm16(audio, rate);
      const bytes = new Uint8Array(samples.buffer); let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      connection.send({ audioBase64: btoa(binary), sampleRate: 16000 });
    }).then(close => {
      closeMicrophone = close;
      if (closed) { close(); return; }
      clearTimeout(timer); idle.activity(); onReady();
    }).catch(err => error(err instanceof Error ? err.message : 'Microphone capture failed.'));
  });
  connection.on(RealtimeEvents.PARTIAL_TRANSCRIPT, data => {
    if (closed) return;
    partial = transcriptAllowed(data.text) ? data.text : '';
    if (partial.trim()) idle.activity();
    onPartial(partial);
  });
  connection.on(RealtimeEvents.COMMITTED_TRANSCRIPT, data => finish(data.text));
  connection.on(RealtimeEvents.ERROR, () => error('Live transcription disconnected. Tap the microphone to reconnect.'));
  for (const event of [RealtimeEvents.AUTH_ERROR, RealtimeEvents.QUOTA_EXCEEDED, RealtimeEvents.TRANSCRIBER_ERROR, RealtimeEvents.RATE_LIMITED, RealtimeEvents.INPUT_ERROR, RealtimeEvents.UNACCEPTED_TERMS]) {
    connection.on(event, () => error('ElevenLabs could not start live transcription. Check your account permissions, quota, and model access.'));
  }
  connection.on(RealtimeEvents.CLOSE, () => { if (!closed) error('The microphone connection closed. Tap to reconnect.'); });
  return {
    cancel: cleanup,
    stop: () => { if (closed) return; if (!partial.trim()) { cleanup(); onFinal(''); return; } connection.commit(); clearTimeout(timer); timer = setTimeout(() => finish(partial), 1500); },
  };
}

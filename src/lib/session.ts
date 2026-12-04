import { inactivityDeadline } from './inactivity';
import { AUTO_STT_LANGUAGES, recognitionLanguage, transcriptAllowed } from '../shared/languages';
import type { LiveMicrophone } from './stt';

async function post(route: string, body: object) {
  const response = await fetch(`/api/session/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(35000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Voice session interrupted. Please repeat.');
  return data;
}
export class VoiceSession {
  private sessionToken = '';
  private tail: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.tail.catch(() => {}).then(action); this.tail = next; return next;
  }
  intent(action: string) { return this.serial(async () => { if (!this.sessionToken) this.sessionToken = (await post('open', {})).sessionToken; await post('intent', { sessionToken: this.sessionToken, action }); }); }
  reset() {
    return this.serial(async () => {
      const key = this.sessionToken; this.sessionToken = '';
      if (key) await post('reset', { sessionToken: key });
    });
  }
  async open({ signal, language, onReady, onPartial, onFinal, onError, onSpeakerName }: {
    signal: AbortSignal; language: string; onReady: () => void;
    onPartial: (text: string) => void; onFinal: (text: string, voiceTurnToken?: string) => void;
    onError: (error: Error) => void; onSpeakerName?: (name: string) => void;
  }): Promise<LiveMicrophone> {
    let speechStarted = false;
    let captureToken = '', sequence = 0, closed = false, finishing = false, failed = false, partial = '';
    let media: MediaStream | null = null, audio: AudioContext | null = null, node: AudioWorkletNode | null = null;
    let connection: ReturnType<(typeof import('@elevenlabs/client'))['Scribe']['connect']> | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    const idle = inactivityDeadline(() => {}, 30_000);
    const release = () => {
      idle.dispose(); clearTimeout(connectTimer); signal.removeEventListener('abort', cleanup);
      node?.disconnect(); if (node) node.port.onmessage = null;
      media?.getTracks().forEach(track => track.stop()); void audio?.close().catch(() => {});
      connection?.close(); document.documentElement.style.setProperty('--energy', '0');
    };
    const cleanup = () => {
      if (closed) return; closed = true; release();
      if (!finishing && captureToken) void this.serial(() => post('cancel', { captureToken })).catch(() => {});
    };
    const fail = (err: unknown) => {
      if (failed || signal.aborted) return; failed = true; cleanup();
      onError(err instanceof Error ? err : new Error('Voice session interrupted. Please repeat.'));
    };
    const finish = async (text: string) => {
      if (closed || finishing || signal.aborted) return;
      if (!text.trim()) { cleanup(); onFinal(''); return; }
      if (!transcriptAllowed(text)) { fail(new Error('Please repeat in a selected EU or Swiss language.')); return; }
      finishing = true; cleanup();
      try {
        const result = await this.serial(() => post('finish', { captureToken, text: text.trim() }));
        if (!signal.aborted && !failed) onFinal(result.text || text.trim(), result.voiceTurnToken);
      } catch (err) { fail(err); }
    };
    signal.addEventListener('abort', cleanup, { once: true });
    try {
      captureToken = await this.serial(async () => {
        if (!this.sessionToken) this.sessionToken = (await post('open', {})).sessionToken;
        return (await post('begin', { sessionToken: this.sessionToken })).captureToken as string;
      });
      if (signal.aborted || closed) { void this.serial(() => post('cancel', { captureToken })).catch(() => {}); return { stop() {}, cancel() {} }; }
      const response = await fetch('/api/realtime-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language }), signal });
      const token = await response.json(); if (!response.ok) throw new Error(token.error || 'Could not start ElevenLabs transcription.');
      const { Scribe, RealtimeEvents, CommitStrategy, AudioFormat } = await import('@elevenlabs/client');
      if (signal.aborted) { cleanup(); return { stop() {}, cancel() {} }; }
      media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (signal.aborted || closed) { media.getTracks().forEach(track => track.stop()); return { stop() {}, cancel() {} }; }
      audio = new AudioContext({ sampleRate: 16000 });
      await audio.audioWorklet.addModule('/audio/session-capture.js');
      if (signal.aborted) { cleanup(); return { stop() {}, cancel() {} }; }
      connection = Scribe.connect({ token: token.token, modelId: token.model, audioFormat: AudioFormat.PCM_16000, sampleRate: 16000,
        commitStrategy: CommitStrategy.VAD, vadSilenceThresholdSecs: 2, vadThreshold: 0.4,
        languageCode: recognitionLanguage(language), secondaryLanguages: language === 'auto' ? AUTO_STT_LANGUAGES.slice(1) : [] });
      connection.on(RealtimeEvents.SESSION_STARTED, () => {
        if (closed || signal.aborted || !audio || !media) return;
        clearTimeout(connectTimer);
        node = new AudioWorkletNode(audio, 'session-capture');
        node.port.onmessage = event => {
          if (closed || signal.aborted) return;
          const bytes = new Uint8Array(event.data as ArrayBuffer);
          const rms = Math.sqrt([...new Int16Array(event.data)].reduce((sum, value) => sum + (value / 32768) ** 2, 0) / (bytes.length / 2));
          document.documentElement.style.setProperty('--energy', String(Math.min(1, rms * 8)));
          if (rms > 0.004) { idle.activity(); if (!speechStarted) { speechStarted = true; onPartial(''); } }
          if (this.queued >= 30) { fail(new Error('Voice processing is behind. Please pause, then try again.')); return; }
          try { connection?.send({ audioBase64: btoa(String.fromCharCode(...bytes)), sampleRate: 16000 }); }
          catch (err) { fail(err); return; }
          const index = sequence++; this.queued++;
          void this.serial(async () => {
            if (failed) return;
            const result = await fetch('/api/session/audio', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': String(index) }, body: bytes, signal: AbortSignal.timeout(30000) });
            const data = await result.json();
            if (!result.ok) throw new Error(data.error || 'NVIDIA audio connection interrupted.');
            if (!closed && !signal.aborted && typeof data.displayName === 'string') onSpeakerName?.(data.displayName);
          }).catch(fail).finally(() => { this.queued--; });
        };
        const source = audio.createMediaStreamSource(media), gain = audio.createGain(); gain.gain.value = 0;
        source.connect(node); node.connect(gain); gain.connect(audio.destination);
        void audio.resume().then(() => { if (!closed) { idle.activity(); onReady(); } }).catch(fail);
      });
      connection.on(RealtimeEvents.PARTIAL_TRANSCRIPT, data => { if (!closed) { partial = data.text; if (partial.trim()) idle.activity(); onPartial(partial); } });
      connection.on(RealtimeEvents.COMMITTED_TRANSCRIPT, data => { void finish(data.text); });
      connection.on(RealtimeEvents.ERROR, () => fail(new Error('ElevenLabs disconnected. Please tap the microphone to reconnect.')));
      for (const event of [RealtimeEvents.AUTH_ERROR, RealtimeEvents.QUOTA_EXCEEDED, RealtimeEvents.TRANSCRIBER_ERROR, RealtimeEvents.RATE_LIMITED, RealtimeEvents.INPUT_ERROR]) connection.on(event, () => fail(new Error('ElevenLabs could not transcribe this turn. Check the connection and account.')));
      connection.on(RealtimeEvents.CLOSE, () => { if (!closed) fail(new Error('Live transcription disconnected. Please try again.')); });
      connectTimer = setTimeout(() => fail(new Error('Live transcription did not connect. Please try again.')), 10000);
      return { cancel: cleanup, stop: () => { if (!closed) { if (partial.trim()) { connection?.commit(); clearTimeout(connectTimer); connectTimer = setTimeout(() => { void finish(partial); }, 1500); } else { cleanup(); onFinal(''); } } } };
    } catch (err) { cleanup(); throw err; }
  }
}

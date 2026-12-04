import { hotelGreeting } from '../shared/hotel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio';
import { replyTokens, voiceSampleTokens } from './realtime';
import { recordVoiceSample } from './microphone';
import { openLiveMicrophone } from './stt';
import type { LiveMicrophone } from './stt';
import type { ReceptionState, VoiceCapture } from './realtime';
export type Mood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy' | 'confused' | 'goodbye';
export type Message = { role: 'user' | 'assistant'; content: string };
export const GREETING = hotelGreeting('en');
type Health = { ready: boolean; missing: string[] };
async function api(path: string, body: object | FormData, signal: AbortSignal) {
  const response = await fetch(`/api/${path}`, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]), headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' }, body: body instanceof FormData ? body : JSON.stringify(body) });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'The connection was interrupted. Please try again.'); }
  return response;
}
export function useConcierge() {
  const [mood, setMood] = useState<Mood>('idle');
  const [messages, setMessages] = useState<Message[]>([]);
  const [caption, setCaption] = useState(GREETING);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [language, setLanguage] = useState<string>('auto');
  const [muted, setMuted] = useState(false);
  const [active, setActive] = useState(false);
  const engine = useRef(new AudioEngine());
  const controller = useRef(new AbortController());
  const recorder = useRef<LiveMicrophone | null>(null);
  const history = useRef<Message[]>([]);
  const receptionReceipt = useRef('');
  const conversationToken = useRef('');
  const verifying = useRef(false);
  const pendingCapture = useRef<VoiceCapture | null>(null);
  const recordingSample = useRef(false);
  const [capturing, setCapturing] = useState(false);
  const [receptionState, setReceptionState] = useState<ReceptionState | null>(null);
  const continuous = useRef(false);
  const greeted = useRef(false);
  const welcomeDelivered = useRef(false);
  const automaticallyStarted = useRef(false);
  const listenRef = useRef<() => Promise<void>>(async () => {});
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const refresh = useCallback(async () => {
    try { const res = await fetch('/api/health'); if (!res.ok) throw new Error(); setHealth(await res.json()); }
    catch { setHealth(null); }
  }, []);
  useEffect(() => { void refresh(); const timer = window.setInterval(refresh, 15000); return () => clearInterval(timer); }, [refresh]);
  useEffect(() => {
    controller.current = new AbortController();
    return () => { continuous.current = false; controller.current.abort(); recorder.current?.cancel(); void engine.current.dispose(); };
  }, []);
  useEffect(() => {
    const recover = () => { void refresh(); setError(''); };
    window.addEventListener('online', recover);
    return () => window.removeEventListener('online', recover);
  }, [refresh]);
  const cancel = useCallback(() => {
    controller.current.abort(); controller.current = new AbortController();
    recorder.current?.cancel(); recorder.current = null; engine.current.stop();
  }, []);
  const fail = (err: unknown, signal: AbortSignal) => {
    if (signal.aborted) return;
    controller.current.abort();
    continuous.current = false; recorder.current?.cancel(); recorder.current = null; engine.current.stop(); setActive(false); setMood('confused');
    const message = err instanceof Error ? err.message : 'Something interrupted our conversation. Please try again.';
    setError(message.includes('Permission') || message.includes('denied') ? 'Microphone access was denied. Allow it in your browser’s site settings, or type your message below.' : message);
  };
  const speak = async (text: string, signal: AbortSignal) => {
    if (mutedRef.current) return;
    const response = await api('speak/stream', { text, language }, signal);
    if (signal.aborted) return;
    if (!response.body) throw new Error('Speech streaming is unavailable.');
    setMood('speaking'); await engine.current.playPCM(response.body, signal);
  };
  const finishTurn = async (signal: AbortSignal, goodbye = false) => {
    if (signal.aborted) return;
    if (pendingCapture.current) {
      const capture = pendingCapture.current; pendingCapture.current = null;
      const body = new FormData(); body.set('conversationToken', conversationToken.current); body.set('requestId', capture.requestId);
      recordingSample.current = true; setCapturing(true);
      setHeard(''); setMood('listening');
      try {
        const audio = await recordVoiceSample(signal, capture.targetSeconds, seconds => {
          setCaption(`Voice sample ${capture.sampleIndex + 1} of ${capture.total} · ${Math.ceil(capture.targetSeconds - seconds)}s · ${capture.prompt}`);
        });
        body.append('files', audio, 'voice-sample.wav');
      } catch (error) { if (signal.aborted) return; body.set('captureError', 'true'); }
      finally { recordingSample.current = false; setCapturing(false); }
      if (signal.aborted) return;
      await respond('', signal, onReception => voiceSampleTokens(body, signal, onReception));
      return;
    }
    setMood(goodbye ? 'goodbye' : 'happy');
    if (goodbye) { continuous.current = false; setActive(false); }
    if (continuous.current) await listenRef.current();
  };
  const respond = async (text: string, signal: AbortSignal, supplied?: (onReception: (state: ReceptionState) => void) => AsyncGenerator<string>) => {
    setMood('thinking'); setCaption(text); setHeard(text);
    const previous = history.current;
    const next: Message[] = [...previous, { role: 'user' as const, content: text }].slice(-20);
    const stored: Message[] = supplied ? previous : [...previous, { role: 'user' as const, content: verifying.current ? '[Private verification answer provided]' : text }].slice(-20);
    history.current = stored; setMessages(stored);
    let answer = '', pendingSpeech = '', turnLanguage = language;
    let playback: Promise<void> = Promise.resolve();
    let playbackError: unknown;
    const queueSpeech = (chunk: string) => {
      if (!chunk.trim() || mutedRef.current || signal.aborted) return;
      // Begin speech generation now; playback remains ordered and cancellable.
      const audio = api('speak/stream', { text: chunk.trim(), language: turnLanguage }, signal)
        .then(response => ({ response, error: undefined as unknown }))
        .catch(error => ({ response: undefined, error }));
      playback = playback.then(async () => {
        const result = await audio;
        if (result.error) throw result.error;
        if (signal.aborted || mutedRef.current) { await result.response?.body?.cancel(); return; }
        if (!result.response?.body) throw new Error('The voice stream was empty.');
        setMood('speaking');
        await engine.current.playPCM(result.response.body, signal);
      }).catch(error => { playbackError = error; });
    };
    const onReception = (state: ReceptionState) => {
      if (!supplied && stored.at(-1)?.role === 'user') { stored[stored.length - 1] = { role: 'user', content: '[Private reception message provided]' }; setHeard(''); setMessages([...stored]); }

      turnLanguage = state.replyLanguage || language;
      conversationToken.current = state.conversationToken; verifying.current = state.verifying || !!state.capture; pendingCapture.current = state.capture || null;
      receptionReceipt.current = state.receiptToken || ''; setReceptionState(state);
    };
    const tokens = supplied ? supplied(onReception) : replyTokens(next, language, signal, receptionReceipt.current, conversationToken.current, onReception);
    for await (const token of tokens) {
      if (signal.aborted) return;
      answer += token; pendingSpeech += token; setCaption(answer);
      // Start with the first complete sentence; don't wait for the whole model turn.
      const sentence = pendingSpeech.match(/^([\s\S]*?[.!?](?:["”']?)(?:\s|$))/);
      if (sentence && sentence[1].trim().length > 8) {
        queueSpeech(sentence[1]); pendingSpeech = pendingSpeech.slice(sentence[1].length);
      }
    }
    if (signal.aborted) return;
    if (!answer.trim()) throw new Error('Apertus returned an empty reply. Please try again.');
    queueSpeech(pendingSpeech);
    history.current = [...stored, { role: 'assistant' as const, content: answer }].slice(-20);
    setMessages(history.current); setCaption(answer);
    await playback;
    if (playbackError) throw playbackError;
    await finishTurn(signal, /\b(goodbye|bye|tschüss|auf wiedersehen)\b/i.test(text));
  };
  const listen = async () => {
    cancel(); const signal = controller.current.signal;
    setError(''); setHeard(''); setMood('thinking'); setCaption(language === 'de' ? 'Mikrofon wird verbunden…' : 'Connecting your microphone…');
    try {
      recorder.current = await openLiveMicrophone({
        signal, language,
        onReady: () => {
          if (signal.aborted) return;
          if (!welcomeDelivered.current && !history.current.length) {
            welcomeDelivered.current = true;
            void (async () => {
              await engine.current.unlock();
              if (signal.aborted) return;
              cancel(); const welcomeSignal = controller.current.signal;
              setCaption(hotelGreeting(language)); setMood('thinking');
              try { await speak(hotelGreeting(language), welcomeSignal); if (!welcomeSignal.aborted && continuous.current) await listenRef.current(); }
              catch (err) { fail(err, welcomeSignal); }
            })().catch(err => fail(err, signal));
            return;
          }
          void engine.current.unlock().catch(() => {});
          setMood('listening'); setCaption(language === 'de' ? 'Ich höre zu.' : 'I’m listening.');
        },
        onPartial: text => { if (!signal.aborted && text) setHeard(text); },
        onFinal: text => {
          recorder.current = null;
          if (signal.aborted) return;
          if (!text) { continuous.current = false; setActive(false); setMood('idle'); setCaption('I paused the microphone after 30 quiet seconds. Tap it whenever you’re ready.'); return; }
          void respond(text, signal).catch(err => fail(err, signal));
        },
        onError: err => fail(err, signal),
      });
    } catch (err) { fail(err, signal); }
  };
  listenRef.current = listen;
  const previousLanguage = useRef(language);
  useEffect(() => {
    if (previousLanguage.current === language) return;
    previousLanguage.current = language;
    if (continuous.current) void listenRef.current();
  }, [language]);
  const microphone = async () => {
    if (!health?.ready) { setError('Auri needs a connection first. Open Connection details to see the missing settings.'); return; }
    if (recordingSample.current) { stop(); return; }
    if (mood === 'listening') { recorder.current?.stop(); return; }
    automaticallyStarted.current = true;
    cancel(); continuous.current = true; setActive(true); setError('');
    const signal = controller.current.signal;
    try {
      await engine.current.unlock();
      if (!greeted.current && !history.current.length) {
        greeted.current = true; welcomeDelivered.current = true; setCaption(hotelGreeting(language)); setMood('thinking');
        await speak(hotelGreeting(language), signal); if (signal.aborted) return;
      }
      await listenRef.current();
    } catch (err) { fail(err, signal); }
  };
  const send = async (text: string) => {
    if (!text.trim()) return;
    if (!health?.ready) { setError('Add your API credentials in .env first. Open Connection details for setup.'); return; }
    automaticallyStarted.current = true; cancel(); continuous.current = true; setActive(true); setError(''); greeted.current = true;
    const signal = controller.current.signal;
    try { await engine.current.unlock(); await respond(text.trim(), signal); } catch (err) { fail(err, signal); }
  };
  const receptionWorkflow = async (state: ReceptionState) => {
    cancel(); continuous.current = true; setActive(true); setError('');
    const signal = controller.current.signal;
    try {
      await engine.current.unlock();
      await respond('', signal, async function* (onReception) { onReception(state); yield state.text || 'Let’s continue.'; });
    } catch (error) { fail(error, signal); }
  };
  const receptionResult = async (receiptToken: string, token = '') => {
    if (token) conversationToken.current = token;
    receptionReceipt.current = receiptToken;
    await send(language === 'de' ? 'Bitte bestätige das Ergebnis meiner Rezeptionsanfrage.' : 'Please confirm the result of my reception request.');
  };
  const stop = () => {
    if (verifying.current || recordingSample.current || pendingCapture.current) {
      void fetch('/api/front-desk/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationToken: conversationToken.current }) }).catch(() => {});
      conversationToken.current = ''; verifying.current = false; pendingCapture.current = null;
    }
    continuous.current = false; cancel(); setActive(false); setMood('idle'); setCaption('I’m right here whenever you need me.'); };
  const reset = () => { stop(); history.current = []; receptionReceipt.current = ''; conversationToken.current = ''; verifying.current = false; setReceptionState(null); setMessages([]); setCaption(GREETING); greeted.current = false; setError(''); };
  const toggleMute = () => { if (!muted) engine.current.stop(); setMuted(!muted); };
  // Start the hear → reply → hear loop once, as soon as services are ready.
  // Never silently restart after the 30-second idle stop or an explicit Stop.
  useEffect(() => {
    if (!health?.ready || automaticallyStarted.current) return;
    automaticallyStarted.current = true;
    greeted.current = true;
    continuous.current = true; setActive(true);
    void listenRef.current();
  }, [health?.ready]);
  return { mood, capturing, messages, caption, heard, error, health, language, setLanguage, muted, toggleMute, active, microphone, send, receptionState, receptionResult, receptionWorkflow, stop, reset, refresh, setError };
}

import { isOtpConversationControl } from '../shared/dialogue';
import { hotelGreeting } from '../shared/hotel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio';
import { replyTokens } from './realtime';
import { openLiveMicrophone } from './stt';
import { VoiceSession } from './session';
import type { LiveMicrophone } from './stt';
import type { ReceptionState, OtpChallenge, CurrentTask, ModelChoice } from './realtime';
export type Mood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy' | 'confused' | 'goodbye';
export type Message = { role: 'user' | 'assistant'; content: string };
export const GREETING = hotelGreeting('en');
type Health = { ready: boolean; missing: string[]; sessionMode?: boolean; sessionError?: string };
async function api(path: string, body: object | FormData, signal: AbortSignal) {
  const response = await fetch(`/api/${path}`, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]), headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' }, body: body instanceof FormData ? body : JSON.stringify(body) });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'The connection was interrupted. Please try again.'); }
  return response;
}
export function useConcierge() {
  const [model, setModel] = useState<ModelChoice>('70b');
  const modelRef = useRef<ModelChoice>('70b');
  const selectModel = (choice: ModelChoice) => { modelRef.current = choice; setModel(choice); };
  const [task, setTask] = useState<CurrentTask | null>(null);
  const [expression, setExpression] = useState<'warm' | 'concerned'>('warm');
  const [mood, setMood] = useState<Mood>('idle');
  const [messages, setMessages] = useState<Message[]>([]);
  const [caption, setCaption] = useState(GREETING);
  const [heard, setHeard] = useState('');
  const [personName, setPersonName] = useState('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  const [language, setLanguage] = useState<string>('auto');
  const [muted, setMuted] = useState(false);
  const [active, setActive] = useState(false);
  const engine = useRef(new AudioEngine());
  const voiceSession = useRef(new VoiceSession());
  const sessionMode = useRef(false);
  const controller = useRef(new AbortController());
  const recorder = useRef<LiveMicrophone | null>(null);
  const history = useRef<Message[]>([]);
  const receptionReceipt = useRef('');
  const conversationToken = useRef('');
  const verifying = useRef(false);
  const pendingOtp = useRef<OtpChallenge | null>(null);
  const [receptionState, setReceptionState] = useState<ReceptionState | null>(null);
  const continuous = useRef(false);
  const greeted = useRef(false);
  const welcomeDelivered = useRef(false);
  const automaticallyStarted = useRef(false);
  const listenRef = useRef<() => Promise<void>>(async () => {});
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const refresh = useCallback(async () => {
    try { const res = await fetch('/api/health'); if (!res.ok) throw new Error(); const state = await res.json(); sessionMode.current = !!state.sessionMode; setHealth(state); if (state.sessionError) setError(state.sessionError); }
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
    setMood(goodbye ? 'goodbye' : 'happy');
    if (goodbye) { continuous.current = false; setActive(false); }
    if (continuous.current) await listenRef.current();
  };
  const respond = async (text: string, signal: AbortSignal, voiceTurnToken = '', scanContextToken = '', documentData?: { number: string; name: string }, serviceContextToken = '') => {
    if (sessionMode.current && !scanContextToken && !serviceContextToken) { setPersonName(''); history.current = []; conversationToken.current = ''; receptionReceipt.current = ''; verifying.current = false; setReceptionState(null); pendingOtp.current = null; }
    setExpression(/problem|complain|unhappy|dissatisfied|disappointed|not happy|not satisfied|dirty|leak|noise|noisy|too (?:hot|cold)|no hot water|lost.*key|forgot.*key|key.*(?:broken|not working|doesn.t work)|locked out/i.test(text) ? 'concerned' : 'warm');
    setMood('thinking'); setCaption(text); setHeard(text);
    const previous = history.current;
    const next: Message[] = [...previous, { role: 'user' as const, content: text }].slice(-20);
    let stored: Message[] = [...previous, { role: 'user' as const, content: verifying.current ? '[Private verification answer provided]' : text }].slice(-20);
    history.current = stored; setMessages(stored);
    let answer = '', pendingSpeech = '', turnLanguage = language, endConversation = false;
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
      endConversation = !!state.endConversation;
      setTask(state.task || null);
      pendingOtp.current = state.otp || null;
      if (state.expression) setExpression(state.expression);
      if (state.otp && !['pending', 'waiting'].includes(state.otp.status)) { continuous.current = false; setActive(false); }
      turnLanguage = state.replyLanguage || language;
      if (state.displayName !== undefined) setPersonName(state.displayName);
      if (state.history) { stored = state.history; history.current = stored; setMessages(stored); }
      conversationToken.current = state.conversationToken; verifying.current = state.verifying;
      receptionReceipt.current = state.receiptToken || ''; setReceptionState(state);
    };
    const tokens = replyTokens(next, language, signal, receptionReceipt.current, conversationToken.current, onReception, voiceTurnToken, scanContextToken, documentData, serviceContextToken, modelRef.current);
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
    history.current = stored.at(-1)?.role === 'assistant' && stored.at(-1)?.content === answer ? stored : [...stored, { role: 'assistant' as const, content: answer }].slice(-20);
    setMessages(history.current); setCaption(answer);
    await playback;
    if (playbackError) throw playbackError;
    await finishTurn(signal, endConversation || /\b(goodbye|bye|tschüss|auf wiedersehen)\b/i.test(text));
  };
  const listen = async () => {
    cancel(); const signal = controller.current.signal;
    setError(''); setHeard(''); setMood('thinking'); setCaption(language === 'de' ? 'Mikrofon wird verbunden…' : 'Connecting your microphone…');
    try {
      recorder.current = await (sessionMode.current ? voiceSession.current.open.bind(voiceSession.current) : openLiveMicrophone)({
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
        onSpeakerName: (name: string) => { if (!signal.aborted) setPersonName(name); },
        onPartial: text => { if (!signal.aborted) { if (sessionMode.current && !text) setPersonName(''); setHeard(pendingOtp.current ? (text ? 'Verification code received' : '') : text); } },
        onFinal: (text: string, voiceTurnToken?: string) => {
          recorder.current = null;
          if (signal.aborted) return;
          if (!text) { continuous.current = false; setActive(false); setMood('idle'); setCaption('Listening stopped. Tap the microphone to try again.'); return; }
          if (pendingOtp.current?.status === 'pending' && (!isOtpConversationControl(text) || /resend|send (?:it |the code )?again|new code/i.test(text))) { void respondOtp(text, voiceTurnToken || '').catch(err => fail(err, signal)); return; }
          void respond(text, signal, voiceTurnToken).catch(err => fail(err, signal));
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
  const microphone = async (force = false) => {
    if (!health?.ready) { setError('Auri needs a connection first. Open Connection details to see the missing settings.'); return; }
    if (mood === 'listening' && !force) { recorder.current?.stop(); return; }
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
  const send = async (text: string, scanContextToken = '', documentData?: { number: string; name: string }) => {
    if (!text.trim()) return;
    if (pendingOtp.current?.status === 'pending' && !isOtpConversationControl(text)) { setCaption('Please say the four-character code, one digit at a time.'); await microphone(true); return; }
    if (!health?.ready) { setError('Add your API credentials in .env first. Open Connection details for setup.'); return; }
    automaticallyStarted.current = true; cancel(); continuous.current = true; setActive(true); setError(''); greeted.current = true;
    const signal = controller.current.signal;
    try { await engine.current.unlock(); await respond(text.trim(), signal, '', scanContextToken, documentData, receptionState?.serviceContextToken || ''); } catch (err) { fail(err, signal); }
  };
  const receptionIntent = async (action: string) => {
    continuous.current = false; cancel();
    try { await voiceSession.current.intent(action); await microphone(true); }
    catch (err) { setError(err instanceof Error ? err.message : 'Please try again.'); }
  };
  const otpChange = (otp: OtpChallenge | null) => { pendingOtp.current = otp; setReceptionState(previous => previous ? { ...previous, otp } : previous); if (!otp) { setTask(null); setCaption('Verification cancelled. No room action was completed.'); } };
  const otpResult = async ({ state, text }: { state: ReceptionState; text: string }) => {
    cancel(); pendingOtp.current = null; setTask(state.task || null); setExpression(state.expression || 'warm'); setReceptionState(state); verifying.current = state.verifying; conversationToken.current = state.conversationToken; receptionReceipt.current = state.receiptToken;
    history.current = state.history || []; setMessages(history.current); setCaption(text); setHeard(''); setPersonName(state.displayName || ''); setError('');
    continuous.current = true; setActive(true);
    const signal = controller.current.signal;
    try { await speak(text, signal); await finishTurn(signal); } catch (err) { fail(err, signal); }
  };
  const respondOtp = async (text: string, voiceTurnToken: string) => {
    const challenge = pendingOtp.current;
    if (!challenge?.id) return;
    cancel(); const signal = controller.current.signal;
    setMood('thinking'); setHeard(''); setError('');
    try {
      if (/^(?:please )?(?:cancel|stop|never mind)[.!\s]*$/i.test(text.trim())) {
        await api('otp/cancel', { id: challenge.id }, signal); otpChange(null);
        await speak('Verification cancelled. No room action was completed.', signal);
      } else if (/resend|send (?:it |the code )?again|new code/i.test(text)) {
        const response = await api('otp/resend', { id: challenge.id }, signal); otpChange(await response.json());
        const reply = 'A new code has been emailed. Please say its four characters, one at a time.'; setCaption(reply); await speak(reply, signal);
      } else {
        const response = await api('otp/voice', { id: challenge.id, text, voiceTurnToken }, signal);
        await otpResult(await response.json()); return;
      }
    } catch (err) {
      if (signal.aborted) return;
      const reply = err instanceof Error ? err.message : 'I could not verify that code. Please say the four characters again.';
      if (/speaker changed|could not be recognized|expired|used|too many/i.test(reply)) { pendingOtp.current = null; setReceptionState(previous => previous ? { ...previous, otp: null } : previous); setPersonName(''); }
      setCaption(reply); await speak(reply, signal);
    }
    await finishTurn(signal);
  };
  const receptionResult = async (receiptToken: string) => {
    receptionReceipt.current = receiptToken;
    await send(language === 'de' ? 'Bitte bestätige das Ergebnis meiner Rezeptionsanfrage.' : 'Please confirm the result of my reception request.');
  };
  const stop = () => { continuous.current = false; cancel(); setActive(false); setMood('idle'); setCaption('I’m right here whenever you need me.'); };
  const reset = () => { stop(); setTask(null); pendingOtp.current = null; setPersonName(''); if (sessionMode.current) void voiceSession.current.reset().catch(err => setError(err instanceof Error ? err.message : 'Could not reset the voice session.'));  history.current = []; receptionReceipt.current = ''; conversationToken.current = ''; verifying.current = false; setReceptionState(null); setMessages([]); setCaption(GREETING); greeted.current = false; setError(''); };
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
  return { mood, expression, model, selectModel, task, messages, caption, heard, personName, error, health, language, setLanguage, muted, toggleMute, active, microphone, send, receptionState, otpResult, otpChange, receptionResult, receptionIntent, stop, reset, refresh, setError };
}

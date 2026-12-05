import { HOTEL_NAME } from './shared/hotel';
import { LANGUAGE_OPTIONS } from './shared/languages';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AudioLines, Camera, Check, ChevronDown, CircleHelp, Globe2, Keyboard, LoaderCircle, MessageCircle, Mic, RotateCcw, Send, Settings2, Square, Volume2, VolumeX, X } from 'lucide-react';
import { ModelSelector } from './components/ModelSelector';
import { EmailVerification } from './components/EmailVerification';
import { RouteMap } from './components/RouteMap';
import { HumanAvatar } from './components/HumanAvatar';
import { PassportScanner } from './components/PassportScanner';
import { Reception } from './components/Reception';
import type { ReceptionAction } from './components/Reception';
import { useConcierge } from './lib/useConcierge';
const taskLabels = { check_in: 'Check-in', check_out: 'Checkout', lockout: 'Replacing keycard', cancel_booking: 'Cancelling booking', support: 'Support request' };
const statusLabels = { idle: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', happy: 'Ready', confused: 'Try again', goodbye: 'Goodbye' };
export default function App() {
  const c = useConcierge();
  const [showText, setShowText] = useState(false);
  // Email and name read-backs can be corrected by typing, so the text box opens for those steps.
  const typingStage = ['email', 'full_name', 'spelling'].includes(c.receptionState?.stage || '');
  // When the bot reads back an email or name, the typed box starts with what the guest said.
  useEffect(() => { if (typingStage && c.receptionState?.prefill) setText(c.receptionState.prefill); }, [typingStage, c.receptionState?.stage, c.receptionState?.prefill]);
  const [panel, setPanel] = useState<'settings' | 'history' | 'reception' | 'passport' | null>(null);
  const [text, setText] = useState('');
  const [scanOwner, setScanOwner] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [receptionAction] = useState<ReceptionAction>('lockout');
  const [waved, setWaved] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const conversationEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { conversationEnd.current?.scrollIntoView({ behavior: 'smooth' }); }, [c.messages, panel]);
  useEffect(() => {
    if (!panel || panel === 'passport' || panel === 'reception') return;
    const previous = document.activeElement as HTMLButtonElement;
    panelTriggerRef.current = previous;
    const focusable = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>('button, input, select, a[href]') || []);
    focusable()[0]?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanel(null);
      if (event.key === 'Tab') {
        const nodes = focusable(); const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); panelTriggerRef.current?.focus(); };
  }, [panel]);
  useEffect(() => { if (panel === 'passport' && scanOwner && c.receptionState?.scanContextToken !== scanOwner) setPanel(null); }, [panel, scanOwner, c.receptionState?.scanContextToken]);
  useEffect(() => { setDocumentNumber(''); }, [c.receptionState?.scanContextToken, c.receptionState?.stage]);
  const wave = () => { setWaved(true); setTimeout(() => setWaved(false), 2500); };
  return <div className="app-shell">
    <header className="header">
      <a className="brand" href="/" aria-label="Auri home"><span className="brand-mark"><i/><i/></span><span>auri<span className="brand-period">.</span></span><span className="brand-divider"/><span className="brand-tag">{HOTEL_NAME}</span></a>
      <div className="header-actions"><ModelSelector current={c.model} onApply={c.selectModel}/><div className="language-select"><Globe2 size={16}/><select aria-label="Conversation language" value={c.language} onChange={e => c.setLanguage(e.target.value)}>{LANGUAGE_OPTIONS.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select><ChevronDown size={14}/></div><button className="icon-button settings-button" title="Connection details" aria-label="Connection details" onClick={() => setPanel('settings')}><Settings2 size={19}/></button></div>
    </header>
    <main>
      <h1>How can I help?</h1>
      <div className="reception-layout"><div className="concierge-column">
      <section className="avatar-section" aria-label="Your concierge">
        <HumanAvatar mood={waved ? 'happy' : c.mood} expression={waved ? 'warm' : c.expression} onWave={wave}/>
        <div className={`status-pill ${c.mood}`}><span className="status-led"/>{waved ? 'Oh, hello there!' : statusLabels[c.mood]}</div>
      </section>
        <div className="voice-controls">
          <button className={`round-button ${c.muted ? 'is-muted' : ''}`} aria-label={c.muted ? 'Enable voice output' : 'Mute voice output'} title={c.muted ? 'Enable voice' : 'Mute voice'} onClick={c.toggleMute}>{c.muted ? <VolumeX size={20}/> : <Volume2 size={20}/>}</button>
          <div className="mic-wrapper"><div className={`mic-halo ${c.active ? 'active' : ''}`}/><button className={`mic-button ${c.mood === 'listening' ? 'recording' : ''}`} onClick={() => void c.microphone()} aria-label={c.mood === 'listening' ? 'Finish recording' : c.active ? 'Interrupt and speak' : 'Start a voice conversation'}>{c.mood === 'thinking' ? <LoaderCircle className="spin" size={27}/> : c.mood === 'listening' ? <AudioLines size={29}/> : <Mic size={27}/>}</button></div>
          <button className={`round-button ${showText ? 'selected' : ''}`} aria-label="Type a message" aria-expanded={showText} title="Type instead" onClick={() => setShowText(!showText)}><Keyboard size={20}/></button>
          {c.active && <button className="end-button" onClick={c.stop} aria-label="End conversation" title="End conversation"><Square size={14}/></button>}
        </div>
        <div className={`waveform ${c.active ? 'active' : ''}`} aria-hidden="true">{Array.from({ length: 33 }, (_, i) => <i key={i} style={{ '--bar': 0.25 + Math.sin(i * 1.8) ** 2 * 0.75 } as React.CSSProperties}/>)}</div>
      </div><section className="activity-panel" aria-label="Reception and verification">
      <div className="task-status" role="status" aria-label="Current activity"><span aria-hidden="true"/>{panel === 'reception' ? taskLabels[receptionAction] : c.task ? taskLabels[c.task] : 'Ready to help'}</div>
      <section className="conversation" aria-label="Conversation controls">
        {c.personName && <div className="current-person" role="status">{c.personName}</div>}
        {c.heard && <div className="heard-caption" aria-live="polite">You: {c.heard}</div>}
        <div className="caption" aria-live="polite" aria-atomic="true"><AnimatePresence mode="wait"><motion.p key={waved ? 'wave' : c.caption} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>{waved ? 'A little wave, just for you. 👋' : c.caption}</motion.p></AnimatePresence></div>
        <AnimatePresence>{(showText || typingStage) && <motion.form className="text-form" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} onSubmit={e => { e.preventDefault(); if (text.trim()) { void c.send(text); setText(''); } }}><label className="sr-only" htmlFor="message">Your message</label><input id="message" value={text} onChange={e => setText(e.target.value)} placeholder={typingStage ? (c.receptionState?.stage === 'email' ? 'Type your email address' : 'Type your full name') : (c.language === 'de' ? 'Wie kann ich helfen?' : 'What can I help you with?')} maxLength={3000} autoFocus/><button type="submit" aria-label="Send message" disabled={!text.trim()}><Send size={18}/></button></motion.form>}</AnimatePresence>
        <AnimatePresence>{c.error && <motion.div className="error-message" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><p>{c.error}</p><button aria-label="Dismiss error" onClick={() => c.setError('')}><X size={16}/></button></motion.div>}</AnimatePresence>
      </section>
      {c.receptionState?.stage === 'auth_choice' && <div className="auth-options" aria-label="Verification options"><button className="secondary-action" onClick={() => void c.send('Try my voice again')}>Try voice again</button><button className="secondary-action" onClick={() => void c.send('Use ID verification')}>Use passport / Swiss ID</button><button className="text-action" onClick={() => void c.send('Cancel my request')}>Cancel</button></div>}
      {c.receptionState?.map && <RouteMap map={c.receptionState.map}/>}
      {c.receptionState?.otp && <EmailVerification key={c.receptionState.otp.id || 'setup'} challenge={c.receptionState.otp} onChange={c.otpChange} onCancel={() => { if (c.receptionState?.otp?.status === 'waiting') void c.send('cancel'); else c.otpChange(null); }}/>}
      {(panel === 'passport' || panel === 'reception') && <div className="inline-reception"><div className="inline-heading"><h2>{panel === 'passport' ? 'Scan your document' : 'Your request'}</h2><button className="icon-button" aria-label="Close verification" onClick={() => setPanel(null)}><X size={19}/></button></div>{panel === 'passport' ? <PassportScanner onConfirm={(number, document) => { setPanel(null); void c.send(number, scanOwner, document); }}/> : <Reception key={receptionAction} action={receptionAction} onResult={token => { setPanel(null); void c.receptionResult(token); }}/>}</div>}
      {panel !== 'passport' && c.receptionState?.verifying && c.receptionState.stage === 'passport' && <div className="document-entry">
        <form className="text-form" aria-label="ID verification" onSubmit={event => {
          event.preventDefault();
          const number = documentNumber.replace(/[\s-]/g, '').toUpperCase();
          if (/^[A-Z0-9]{5,20}$/.test(number) && c.receptionState?.scanContextToken) { void c.send(number, c.receptionState.scanContextToken); setDocumentNumber(''); }
        }}>
          <label className="sr-only" htmlFor="document-number">Passport or Swiss ID number</label>
          <input id="document-number" value={documentNumber} onChange={event => setDocumentNumber(event.target.value)} placeholder="Passport or Swiss ID number" maxLength={30} autoComplete="off" autoCapitalize="characters" spellCheck={false}/>
          <button type="submit" aria-label="Use document number" disabled={!c.receptionState.scanContextToken || !/^[A-Z0-9]{5,20}$/i.test(documentNumber.replace(/[\s-]/g, ''))}><Send size={18}/></button>
        </form>
        <button className="secondary-action passport-choice" onClick={() => { setScanOwner(c.receptionState?.scanContextToken || ''); c.stop(); setPanel('passport'); }}><Camera size={18}/>Scan ID / passport</button>
      </div>}
      {c.receptionState?.completed && <div className="voice-authenticated" role="status"><Check size={19}/><span>{c.receptionState.completed.keycard ? `Room ${c.receptionState.completed.keycard.roomNumber}` : 'Checked out'}</span>{c.receptionState.completed.keycard && <button onClick={() => {
        const card = c.receptionState?.completed?.keycard; if (!card) return;
        const url = URL.createObjectURL(new Blob([`${card.label}\n${card.id}\nRoom ${card.roomNumber}\n`], { type: 'text/plain' }));
        const link = document.createElement('a'); link.href = url; link.download = `${card.id}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>Collect keycard</button>}</div>}

      </section></div>
    </main>
    <footer><span className="footer-spark" aria-label="Auri">✳</span><div><button onClick={() => setPanel('history')}><MessageCircle size={15}/>Conversation{c.messages.length > 0 && <span className="message-count">{c.messages.length}</span>}</button><span className="footer-divider"/><button onClick={() => setPanel('settings')}><span className={`connection-dot ${c.health?.ready ? 'ready' : ''}`}/>{c.health?.ready ? 'Connected' : 'Connection setup'}</button></div></footer>
    <AnimatePresence>{(panel === 'settings' || panel === 'history') && <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={e => { if (e.target === e.currentTarget) setPanel(null); }}><motion.div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="panel-title" className="panel" initial={{ opacity: 0, y: 25, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20 }}><div className="panel-heading"><div><h2 id="panel-title">{panel === 'settings' ? 'Connection' : 'Conversation'}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={() => setPanel(null)}><X size={21}/></button></div>
      {panel === 'settings' ? <div className="settings-content"><p>Automatic speech recognition focuses on English, German, French and Italian. Swiss German uses German recognition and speech; Romansh uses a German fallback. Other EU languages can be selected explicitly; some require English voice fallback.</p><div className="connection-status"><span className={`connection-dot ${c.health?.ready ? 'ready' : ''}`}/>{c.health?.ready ? 'All set. Let’s have a conversation.' : 'Your API connection needs a little attention.'}</div>{!c.health?.ready && <><p>Add these values to your local <code>.env</code> file, then restart the API:</p><div className="missing-keys">{(c.health?.missing || ['API server unavailable — run npm run dev']).map(key => <code key={key}>{key}</code>)}</div><p className="small-note">Keys stay on the local proxy. They’re never sent to the browser.</p></>}<button className="secondary-action" onClick={() => void c.refresh()}><RotateCcw size={16}/>Check connection</button><div className="settings-info"><Check size={18}/><span>Voice starts automatically. Your words appear live; a 2-second pause sends your turn. Listening resumes after each short reply until you press Stop.</span></div><div className="settings-info"><Globe2 size={18}/><span>ElevenLabs handles live transcription and speech output; conversation text goes to Apertus via Keera. Private verification answers are compared locally; the guest database stays on the proxy. Other chat history stays in this tab until reload.</span></div><div className="settings-info"><CircleHelp size={18}/><span>Auri handles Basel guidance, reception, and verified check-in, check-out and replacement keycards. Real room access and payments require hotel staff.</span></div></div> : <><div className="history">{!c.messages.length ? <div className="empty-history"><MessageCircle size={32}/><p>Every good stay starts with a hello.</p><span>Start talking or type a message to Auri.</span></div> : c.messages.map((m, i) => <div className={`message ${m.role}`} key={i}><span>{m.role === 'user' ? 'You' : 'Auri'}</span><p>{m.content}</p></div>)}<div ref={conversationEnd}/></div><button className="secondary-action" onClick={c.reset} disabled={!c.messages.length}><RotateCcw size={16}/>Start fresh</button><p className="small-note">Only the last 20 messages are kept in this tab.</p></>}
    </motion.div></motion.div>}</AnimatePresence>
  </div>;
}

import { HOTEL_NAME } from './shared/hotel';
import { LANGUAGE_OPTIONS } from './shared/languages';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AudioLines, Camera, Check, ChevronDown, CircleHelp, LogIn, LogOut, KeyRound, Compass, Globe2, Keyboard, LoaderCircle, MessageCircle, Mic, RotateCcw, Send, Settings2, Square, Volume2, VolumeX, X } from 'lucide-react';
import { ModelSelector } from './components/ModelSelector';
import { EmailVerification } from './components/EmailVerification';
import { HumanAvatar } from './components/HumanAvatar';
import { PassportScanner } from './components/PassportScanner';
import { Reception } from './components/Reception';
import type { ReceptionAction } from './components/Reception';
import { useConcierge } from './lib/useConcierge';
const prompts: { icon: typeof LogIn; title: string; detail: string; action: ReceptionAction }[] = [
  { icon: LogIn, title: 'Check in', detail: 'Your stay starts here', action: 'check_in' },
  { icon: LogOut, title: 'Check out', detail: 'A smooth farewell', action: 'check_out' },
  { icon: KeyRound, title: 'Locked out?', detail: 'Get a replacement demo key', action: 'lockout' },
];
const taskLabels = { check_in: 'Check-in', check_out: 'Checkout', lockout: 'Replacing keycard', cancel_booking: 'Cancelling booking', support: 'Support request' };
const statusLabels = { idle: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', happy: 'Ready', confused: 'Try again', goodbye: 'Goodbye' };
export default function App() {
  const c = useConcierge();
  const [showText, setShowText] = useState(false);
  const [panel, setPanel] = useState<'settings' | 'history' | 'reception' | 'passport' | 'model' | null>(null);
  const [text, setText] = useState('');
  const [email, setEmail] = useState('');
  const [scanOwner, setScanOwner] = useState('');
  const [receptionAction, setReceptionAction] = useState<ReceptionAction>('lockout');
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
  const wave = () => { setWaved(true); setTimeout(() => setWaved(false), 2500); };
  return <div className="app-shell">
    <header className="header">
      <a className="brand" href="/" aria-label="Auri home"><span className="brand-mark"><i/><i/></span><span>auri<span className="brand-period">.</span></span><span className="brand-divider"/><span className="brand-tag">{HOTEL_NAME}</span></a>
      <div className="header-actions"><div className="language-select"><Globe2 size={16}/><select aria-label="Conversation language" value={c.language} onChange={e => c.setLanguage(e.target.value)}>{LANGUAGE_OPTIONS.map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select><ChevronDown size={14}/></div><button className="icon-button settings-button" title="Connection details" aria-label="Connection details" onClick={() => setPanel('settings')}><Settings2 size={19}/></button></div>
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
        <AnimatePresence>{showText && <motion.form className="text-form" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} onSubmit={e => { e.preventDefault(); if (text.trim()) { if (text.trim().toLowerCase() === '/70b') { c.stop(); setPanel('model'); } else void c.send(text); setText(''); } }}><label className="sr-only" htmlFor="message">Your message</label><input id="message" value={text} onChange={e => setText(e.target.value)} placeholder={c.language === 'de' ? 'Wie kann ich helfen?' : 'What can I help you with?'} maxLength={3000} autoFocus/><button type="submit" aria-label="Send message" disabled={!text.trim()}><Send size={18}/></button></motion.form>}</AnimatePresence>
        <AnimatePresence>{c.error && <motion.div className="error-message" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><p>{c.error}</p><button aria-label="Dismiss error" onClick={() => c.setError('')}><X size={16}/></button></motion.div>}</AnimatePresence>
      </section>
      {c.receptionState?.otp && <EmailVerification key={c.receptionState.otp.id || 'setup'} challenge={c.receptionState.otp} onChange={c.otpChange} onCancel={() => { if (c.receptionState?.otp?.status === 'waiting') void c.send('cancel'); else c.otpChange(null); }}/>}
      {c.receptionState?.stage === 'email' && <form className="reception-form email-enrollment" onSubmit={event => { event.preventDefault(); const owner = c.receptionState?.scanContextToken || ''; void c.send(email, owner); setEmail(''); }}><label>Email for verification codes<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required/></label><button className="reception-primary" type="submit">Save email</button></form>}
      {(panel === 'passport' || panel === 'reception') && <div className="inline-reception"><div className="inline-heading"><h2>{panel === 'passport' ? 'Scan your document' : 'Your request'}</h2><button className="icon-button" aria-label="Close verification" onClick={() => setPanel(null)}><X size={19}/></button></div>{panel === 'passport' ? <PassportScanner onConfirm={(number, document) => { setPanel(null); void c.send(number, scanOwner, document); }}/> : <Reception key={receptionAction} action={receptionAction} onResult={token => { setPanel(null); void c.receptionResult(token); }}/>}</div>}
      {panel !== 'passport' && c.receptionState?.verifying && c.receptionState.stage === 'passport' && <button className="secondary-action passport-choice" onClick={() => { setScanOwner(c.receptionState?.scanContextToken || ''); c.stop(); setPanel('passport'); }}><Camera size={18}/>Scan ID / passport</button>}
      {c.receptionState?.completed && <div className="voice-authenticated" role="status"><Check size={19}/><span>{c.receptionState.completed.keycard ? `Room ${c.receptionState.completed.keycard.roomNumber}` : 'Checked out'}</span>{c.receptionState.completed.keycard && <button onClick={() => {
        const card = c.receptionState?.completed?.keycard; if (!card) return;
        const url = URL.createObjectURL(new Blob([`${card.label}\n${card.id}\nRoom ${card.roomNumber}\n`], { type: 'text/plain' }));
        const link = document.createElement('a'); link.href = url; link.download = `${card.id}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>Collect keycard</button>}</div>}
      <section hidden={!!c.receptionState?.otp || panel === 'passport' || panel === 'reception'} className="suggestions" aria-label="Conversation starters"><div className="suggestion-label">RECEPTION</div><div className="suggestion-grid">{prompts.map(p => <button className="suggestion-card" key={p.title} onClick={() => { if (c.health?.sessionMode) { void c.receptionIntent(p.action); } else { c.stop(); setReceptionAction(p.action); setPanel('reception'); } }}><span className="suggestion-icon"><p.icon size={21} strokeWidth={1.6}/></span><span><strong>{p.title}</strong></span><span className="card-plus">+</span></button>)}</div><button className="basel-starter" onClick={() => void c.send('What is a lovely short walk to discover Basel?')}><Compass size={15}/>Explore Basel with Auri</button></section>
      </section></div>
    </main>
    <footer><span className="footer-spark" aria-label="Auri">✳</span><div><button onClick={() => setPanel('history')}><MessageCircle size={15}/>Conversation{c.messages.length > 0 && <span className="message-count">{c.messages.length}</span>}</button><span className="footer-divider"/><button onClick={() => setPanel('settings')}><span className={`connection-dot ${c.health?.ready ? 'ready' : ''}`}/>{c.health?.ready ? 'Connected' : 'Connection setup'}</button></div></footer>
    <AnimatePresence>{(panel === 'settings' || panel === 'history' || panel === 'model') && <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={e => { if (e.target === e.currentTarget) setPanel(null); }}><motion.div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="panel-title" className="panel" initial={{ opacity: 0, y: 25, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20 }}><div className="panel-heading"><div><h2 id="panel-title">{panel === 'model' ? 'Test model' : panel === 'settings' ? 'Connection' : 'Conversation'}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={() => setPanel(null)}><X size={21}/></button></div>
      {panel === 'model' ? <ModelSelector current={c.model} onApply={choice => { c.selectModel(choice); setPanel(null); }}/> : panel === 'settings' ? <div className="settings-content"><p>Automatic speech recognition focuses on English, German, French and Italian. Swiss German uses German recognition and speech; Romansh uses a German fallback. Other EU languages can be selected explicitly; some require English voice fallback.</p><div className="connection-status"><span className={`connection-dot ${c.health?.ready ? 'ready' : ''}`}/>{c.health?.ready ? 'All set. Let’s have a conversation.' : 'Your API connection needs a little attention.'}</div>{!c.health?.ready && <><p>Add these values to your local <code>.env</code> file, then restart the API:</p><div className="missing-keys">{(c.health?.missing || ['API server unavailable — run npm run dev']).map(key => <code key={key}>{key}</code>)}</div><p className="small-note">Keys stay on the local proxy. They’re never sent to the browser.</p></>}<button className="secondary-action" onClick={() => void c.refresh()}><RotateCcw size={16}/>Check connection</button><div className="settings-info"><Check size={18}/><span>Voice starts automatically. Your words appear live; a 2-second pause sends your turn. Listening resumes after each short reply until you press Stop.</span></div><div className="settings-info"><Globe2 size={18}/><span>ElevenLabs handles live transcription and speech output; conversation text goes to Apertus via Keera. Private verification answers are compared locally; the guest database stays on the proxy. Other chat history stays in this tab until reload.</span></div><div className="settings-info"><CircleHelp size={18}/><span>Auri handles Basel guidance, reception, and verified demo check-in, check-out and replacement keycards. Real room access and payments require hotel staff.</span></div></div> : <><div className="history">{!c.messages.length ? <div className="empty-history"><MessageCircle size={32}/><p>Every good stay starts with a hello.</p><span>Start talking or type a message to Auri.</span></div> : c.messages.map((m, i) => <div className={`message ${m.role}`} key={i}><span>{m.role === 'user' ? 'You' : 'Auri'}</span><p>{m.content}</p></div>)}<div ref={conversationEnd}/></div><button className="secondary-action" onClick={c.reset} disabled={!c.messages.length}><RotateCcw size={16}/>Start fresh</button><p className="small-note">Only the last 20 messages are kept in this tab.</p></>}
    </motion.div></motion.div>}</AnimatePresence>
  </div>;
}

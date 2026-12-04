import type { ReceptionState } from '../lib/realtime';
import { useState } from 'react';
import { Check, Download, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
export type ReceptionAction = 'check_in' | 'check_out' | 'lockout';
const labels = { check_in: 'Check in', check_out: 'Check out', lockout: 'Replace my keycard' };
type Completion = { demo: true; action: ReceptionAction; keycard: { id: string; roomNumber: string; label: string } | null; receiptToken: string; conversationToken: string };
async function receptionApi(route: string, body: object) {
  const response = await fetch(`/api/front-desk/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Please try again or contact reception.');
  return data;
}
export function Reception({ action, onResult, onWorkflow }: { action: ReceptionAction; onResult: (receiptToken: string, token: string) => void; onWorkflow: (state: ReceptionState) => void }) {
  const [fields, setFields] = useState({ firstName: '', lastName: '', roomNumber: '', passportNumber: '', cardLast4: '' });
  const [proof, setProof] = useState('');
  const [stage, setStage] = useState<'identity' | 'passport' | 'card' | 'firstName'>('identity');
  const [checkpointToken, setCheckpointToken] = useState('');
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Completion | null>(null);
  const update = (key: keyof typeof fields, value: string) => setFields(previous => ({ ...previous, [key]: value }));
  const verify = async () => {
    setBusy(true); setError('');
    try {
      const data = await receptionApi('form', { action, ...fields, conversationToken: checkpointToken });
      if (data.completed || data.capture || !data.verified && !['passport', 'card', 'firstName'].includes(data.stage)) { onWorkflow(data); return; }
      if (data.verified) setProof(data.verificationToken);
      else { setStage(data.stage); setCheckpointToken(data.conversationToken); }

    }
    catch { setDenied(true); setCheckpointToken(''); setError('Verification failed. You are not authorized to receive a keycard. Please contact reception staff.'); }
    finally { setFields({ firstName: '', lastName: '', roomNumber: '', passportNumber: '', cardLast4: '' }); setBusy(false); }
  };
  const complete = async () => {
    setBusy(true); setError('');
    try { const data = await receptionApi('complete', { verificationToken: proof, action }); setResult(data); setProof(''); }
    catch (err) { setError(err instanceof Error ? err.message : 'Please verify again.'); setProof(''); }
    finally { setBusy(false); }
  };
  const download = () => {
    if (!result?.keycard) return;
    const text = `${result.keycard.label}\n${result.keycard.id}\nRoom: ${result.keycard.roomNumber}\nThis is a synthetic hotel demo receipt, not an encoded access credential.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${result.keycard.id}.txt`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="reception-content">
    <div className="demo-notice"><ShieldCheck size={19}/><span>Demo reception · Use only the fictional details in the demo guest CSV. This does not control real rooms or bookings.</span></div>
    {result ? <div className="reception-result"><div className="verified-mark"><Check size={25}/></div><h3>{action === 'check_out' ? 'Demo check-out complete.' : 'Your demo keycard is ready.'}</h3><p>Your details matched and the simulated request is complete.</p>{result.keycard && <div className="demo-keycard"><KeyRound size={28}/><span className="keycard-brand">auri.</span><small>DEMO KEYCARD</small><strong>Room {result.keycard.roomNumber}</strong><span className="keycard-id">{result.keycard.id}</span><p>{result.keycard.label}</p></div>}{result.keycard && <button className="secondary-action" onClick={download}><Download size={16}/>Save demo keycard receipt</button>}<button className="reception-primary" onClick={() => onResult(result.receiptToken, result.conversationToken)}>Continue with Auri</button></div> : proof ? <div className="reception-result"><div className="verified-mark"><ShieldCheck size={27}/></div><h3>Your details match.</h3><p>Confirm your request within two minutes.</p><button className="reception-primary" disabled={busy} onClick={() => void complete()}>{busy ? <LoaderCircle className="spin" size={18}/> : <KeyRound size={18}/>}Confirm demo {labels[action].toLowerCase()}</button><button className="secondary-action" disabled={busy} onClick={() => { setProof(''); setCheckpointToken(''); setStage('identity'); }}>Verify again</button></div> : denied ? <div className="reception-result"><h3>Keycard not authorized.</h3><p>Verification has stopped. Please contact reception staff.</p></div> : <form className="reception-form" onSubmit={event => { event.preventDefault(); void verify(); }}><p>For your privacy, enter your details here. Auri receives only the verification outcome.</p>{(stage === 'firstName' || stage === 'identity' && action === 'check_in') && <label>First name<input autoComplete="off" value={fields.firstName} maxLength={60} required onChange={e => update('firstName', e.target.value)}/></label>}{stage === 'identity' && <><label>Last name<input autoComplete="off" value={fields.lastName} maxLength={100} required onChange={e => update('lastName', e.target.value)}/></label><label>Room number<input autoComplete="off" inputMode="numeric" value={fields.roomNumber} maxLength={10} required={action !== 'check_in'} onChange={e => update('roomNumber', e.target.value)}/></label></>}{stage === 'passport' && <label>Passport number<input autoComplete="off" placeholder="Two letters and seven digits" value={fields.passportNumber} maxLength={100} required onChange={e => update('passportNumber', e.target.value)}/></label>}{stage === 'card' && <label>Last four card digits<input type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4} minLength={4} value={fields.cardLast4} required onChange={e => update('cardLast4', e.target.value.replace(/\D/g, ''))}/></label>}<button className="reception-primary" type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={18}/> : <ShieldCheck size={18}/>}{stage === 'identity' ? 'Check room and last name' : stage === 'passport' ? 'Verify passport' : 'Authenticate'}</button></form>}
    {error && <p role="alert" className="reception-error">{error}</p>}
  </div>;
}

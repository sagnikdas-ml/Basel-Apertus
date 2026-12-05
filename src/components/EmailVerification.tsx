import { useEffect, useState } from 'react';
import { Mail, Mic } from 'lucide-react';
import type { OtpChallenge } from '../lib/realtime';
async function request(route: string, body: object) {
  const response = await fetch(`/api/otp/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Email verification failed.'); return data;
}
export function EmailVerification({ challenge, onChange, onCancel }: { challenge: OtpChallenge; onChange: (challenge: OtpChallenge) => void; onCancel: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now());
  useEffect(() => { setError(''); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [challenge.id]);
  const expired = !!challenge.expiresAt && now >= challenge.expiresAt;
  const remaining = Math.max(0, Math.ceil(((challenge.resendAfter || 0) - now) / 1000));
  const resend = async () => { setBusy(true); setError(''); try { onChange(await request('resend', { id: challenge.id })); } catch (err) { setError(err instanceof Error ? err.message : 'Please try again.'); } finally { setBusy(false); } };
  return <section className="email-verification" aria-label="Email verification">
    <div className="verification-title"><Mail size={20}/><h2>Verify by email</h2></div>
    {challenge.status !== 'pending' ? <p role="status">{challenge.message}</p> : <>
      <p>Code sent to <strong>{challenge.maskedEmail}</strong>.</p>
      <p role="status"><Mic size={16} aria-hidden="true"/> Say the four characters, one at a time.</p>
      {expired && <p role="status">Code expired. Request a new code.</p>}
      <button type="button" className="secondary-action" disabled={busy || remaining > 0} onClick={() => void resend()}>{remaining ? `Resend in ${remaining}s` : 'Resend code'}</button>
    </>}
    {error && <p className="reception-error" role="alert">{error}</p>}
    <button type="button" className="text-action" disabled={busy} onClick={() => { if (challenge.id) void request('cancel', { id: challenge.id }).catch(() => {}); onCancel(); }}>Cancel</button>
  </section>;
}

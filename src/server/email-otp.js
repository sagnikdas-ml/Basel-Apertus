import { spokenOtp } from '../shared/dialogue.ts';
export { spokenOtp } from '../shared/dialogue.ts';
import { randomBytes, randomInt, createHmac, timingSafeEqual } from 'node:crypto';
const fail = message => Object.assign(new Error(message), { status: 409 });
// Email codes are four characters. Letters that are easy to confuse when spoken (0/O, 1/I) are left out.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newEmailCode = () => Array.from({ length: 4 }, () => CODE_CHARS[randomInt(0, CODE_CHARS.length)]).join('');
export const validEmailCode = code => typeof code === 'string' && /^[A-Z0-9]{4}$/.test(code);
export const maskEmail = email => email.replace(/^(.)(.*)(@.*)$/, '$1***$3');
export const validEmail = email => typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export function createEmailOtp(env, { isActive, isCurrent = isActive, cancelProof = () => {}, completeAction }, request = fetch, now = Date.now) {
  const records = new Map(), lastSent = new Map();
  const secret = randomBytes(32);
  const digest = (id, code) => createHmac('sha256', secret).update(`${id}:${code}`).digest();
  const safe = record => ({ id: record.id, status: 'pending', action: record.action, expiresAt: record.expires, resendAfter: record.sentAt + 60000, maskedEmail: record.email.replace(/^(.)(.*)(@.*)$/, '$1***$3') });
  const validate = record => {
    if (!record || record.used || record.expires <= now()) throw fail('This code expired or has already been used. Please request a new code.');
    if (!isActive(record.context) || record.speakerEpoch !== record.context.session?.speakerEpoch) { record.used = true; throw fail('The speaker changed. Please authenticate your voice again.'); }
    return record;
  };
  async function send(context, guest, action, proof = '') {
    if (!['check_out', 'lockout'].includes(action)) throw fail('Email verification is only used for checkout and replacement keys.');
    if (!isCurrent(context) || (!context.voiceAuthenticated && !proof) || guest?.status !== 'checked_in') throw fail('Please authenticate your voice for an active stay first.');
    if (!env.BREVO_API_KEY || !validEmail(env.BREVO_SENDER_EMAIL)) return { status: 'setup_required', message: 'Email verification is not configured. No room action has been completed.' };
    if (!validEmail(guest.email)) return { status: 'missing_email', message: 'This booking has no registered email. The booking needs a registered customer email before email verification can be used.' };
    if ((lastSent.get(guest.guestId) || -Infinity) + 60000 > now()) throw Object.assign(fail('Please wait 60 seconds before requesting another code.'), { retryAt: lastSent.get(guest.guestId) + 60000 });
    for (const [id, record] of records) if (record.used || record.expires <= now()) records.delete(id);
    for (const record of records.values()) if (record.context === context || record.guestId === guest.guestId) record.used = true;
    const id = randomBytes(32).toString('hex'), code = newEmailCode();
    const record = { id, context, speakerEpoch: context.session?.speakerEpoch, guestId: guest.guestId, proof, email: guest.email, action, hash: digest(id, code), attempts: 0, used: false, expires: now() + 300000, sentAt: now() };
    records.set(id, record); lastSent.set(guest.guestId, now());
    try {
      const response = await request('https://api.brevo.com/v3/smtp/email', {
        method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME || 'Hotel Auri Basel' }, to: [{ email: guest.email }], subject: `Your code to ${action === 'check_out' ? 'check out' : 'replace your keycard'}`, textContent: `Your one-time code is ${code}.\n\nIt expires in 5 minutes and approves only ${action === 'check_out' ? 'checkout' : 'a replacement keycard'} for your booking. Do not share it. If you did not request this, ignore the email.`, tags: ['auri-otp'] }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('delivery');
      return safe(record);
    } catch { record.used = true; throw fail('Brevo could not accept the email. Check the sender, API key and delivery settings. No room action was completed.'); }
  }
  return {
    async start(context, guest, action, proof = '') {
      try { return await send(context, guest, action, proof); }
      catch (error) {
        if (!error.retryAt) throw error;
        return { status: 'waiting', action, resendAfter: error.retryAt, message: `Your ${action === 'check_out' ? 'checkout' : 'replacement keycard'} request is open. Please wait ${Math.max(1, Math.ceil((error.retryAt - now()) / 1000))} seconds, then say try again for a new email code. You can also cancel or choose another service.` };
      }
    },
    async verifyVoice(id, text, context) {
      const record = records.get(id);
      if (!record || context !== record.context || context.channel < 0) {
        if (record) record.used = true;
        throw fail('The speaker changed or could not be recognized. Please authenticate again before requesting a new code.');
      }
      return this.verify(id, spokenOtp(text));
    },
    async verify(id, code) {
      const record = validate(records.get(id));
      if (!validEmailCode(code)) throw fail('Please say the four-character code from your email, one character at a time.');
      record.attempts++;
      const correct = timingSafeEqual(record.hash, digest(id, code));
      if (!correct) { if (record.attempts >= 5) record.used = true; throw fail(record.used ? 'Too many incorrect attempts. Authenticate your voice again for a new code.' : 'That code does not match. Please try again.'); }
      record.used = true;
      return completeAction(record.context, record.action, record.guestId, record.proof);
    },
    async resend(id, guestLookup) {
      const record = records.get(id);
      if (!record || record.used) throw fail('Please authenticate your voice again for a new code.');
      if (!isCurrent(record.context) || record.speakerEpoch !== record.context.session?.speakerEpoch) throw fail('The speaker changed. Please authenticate your voice again.');
      return send(record.context, guestLookup(record.context, record.proof), record.action, record.proof);
    },
    cancel(id) { const record = records.get(id); if (record && !record.used) { record.used = true; cancelProof(record.proof); return record.context; } },
    cancelContext(context) { for (const record of records.values()) if (record.context === context) { record.used = true; cancelProof(record.proof); } },
  };
}

// Check-in email verification: a new guest must prove the address they spoke by reading back
// the code sent to it. Independent of voice contexts, so it works before the guest has a stay.
export function createCheckinCodes(env, request = fetch, now = Date.now) {
  const records = new Map(), lastSent = new Map();
  const secret = randomBytes(32);
  const digest = (id, code) => createHmac('sha256', secret).update(`${id}:${code}`).digest();
  return {
    async send(email) {
      if (!validEmail(email)) throw fail('A valid email address is needed before check-in can continue.');
      if (!env.BREVO_API_KEY || !validEmail(env.BREVO_SENDER_EMAIL)) throw fail('Email verification is not configured, so check-in cannot be completed yet.');
      if ((lastSent.get(email) || -Infinity) + 60000 > now()) throw fail('Please wait a minute before requesting another code.');
      for (const [id, record] of records) if (record.used || record.expires <= now()) records.delete(id);
      for (const record of records.values()) if (record.email === email) record.used = true;
      const id = randomBytes(16).toString('hex'), code = newEmailCode();
      const record = { id, email, hash: digest(id, code), attempts: 0, used: false, expires: now() + 300000 };
      records.set(id, record); lastSent.set(email, now());
      let response;
      try {
        response = await request('https://api.brevo.com/v3/smtp/email', {
          method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME || 'Hotel Auri Basel' }, to: [{ email }], subject: 'Your check-in code', textContent: `Your one-time code is ${code}.\n\nIt expires in 5 minutes and approves your check-in at Hotel Auri Basel. If you did not request it, you can ignore this email.` }),
          signal: AbortSignal.timeout(12000),
        });
      } catch { response = null; }
      if (!response?.ok) { record.used = true; throw fail('Brevo could not accept the email. Check-in was not completed.'); }
      return { id, maskedEmail: maskEmail(email) };
    },
    // `code` is the already-parsed spoken answer (see spokenOtp); '' means it was not understood.
    verify(id, code) {
      const record = records.get(id);
      if (!record || record.used || record.expires <= now()) throw fail('This code has expired. Please ask for a new code.');
      const normalized = typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
      if (!validEmailCode(normalized)) throw fail('Please say the four-character code from your email, one character at a time.');
      record.attempts++;
      if (!timingSafeEqual(record.hash, digest(id, normalized))) {
        if (record.attempts >= 5) record.used = true;
        throw fail(record.used ? 'Too many incorrect attempts. Please ask for a new code.' : 'That code does not match. Please try again.');
      }
      record.used = true;
      return { email: record.email };
    },
  };
}

import { randomBytes, randomInt, createHmac, timingSafeEqual } from 'node:crypto';
const fail = message => Object.assign(new Error(message), { status: 409 });
export const validEmail = email => typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export function createEmailOtp(env, { isActive, completeAction }, request = fetch, now = Date.now) {
  const records = new Map(), lastSent = new Map();
  const secret = randomBytes(32);
  const digest = (id, code) => createHmac('sha256', secret).update(`${id}:${code}`).digest();
  const safe = record => ({ id: record.id, status: 'pending', action: record.action, expiresAt: record.expires, resendAfter: record.sentAt + 60000, maskedEmail: record.email.replace(/^(.)(.*)(@.*)$/, '$1***$3') });
  const validate = record => {
    if (!record || record.used || record.expires <= now()) throw fail('This code expired or has already been used. Please request a new code.');
    if (!isActive(record.context) || record.voiceEpoch !== record.context.session?.voiceEpoch) { record.used = true; throw fail('The speaker changed. Please authenticate your voice again.'); }
    return record;
  };
  async function send(context, guest, action, proof = '') {
    if (!['check_out', 'lockout'].includes(action)) throw fail('Email verification is only used for checkout and replacement keys.');
    if (!isActive(context) || (!context.voiceAuthenticated && !proof) || guest?.status !== 'checked_in') throw fail('Please authenticate your voice for an active stay first.');
    if (!env.BREVO_API_KEY || !validEmail(env.BREVO_SENDER_EMAIL)) return { status: 'setup_required', message: 'Email verification is not configured. No room action has been completed.' };
    if (!validEmail(guest.email)) return { status: 'missing_email', message: 'This booking has no registered email. Add an email during verified check-in before using email verification.' };
    if ((lastSent.get(guest.guestId) || -Infinity) + 60000 > now()) throw fail('Please wait 60 seconds before requesting another code.');
    for (const [id, record] of records) if (record.used || record.expires <= now()) records.delete(id);
    for (const record of records.values()) if (record.context === context || record.guestId === guest.guestId) record.used = true;
    const id = randomBytes(32).toString('hex'), code = String(randomInt(0, 1000000)).padStart(6, '0');
    const record = { id, context, voiceEpoch: context.session?.voiceEpoch, guestId: guest.guestId, proof, email: guest.email, action, hash: digest(id, code), attempts: 0, used: false, expires: now() + 300000, sentAt: now() };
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
    start: send,
    async verify(id, code) {
      const record = validate(records.get(id));
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw fail('Enter the six-digit code from your email.');
      record.attempts++;
      const correct = timingSafeEqual(record.hash, digest(id, code));
      if (!correct) { if (record.attempts >= 5) record.used = true; throw fail(record.used ? 'Too many incorrect attempts. Authenticate your voice again for a new code.' : 'That code does not match. Please try again.'); }
      record.used = true;
      return completeAction(record.context, record.action, record.guestId, record.proof);
    },
    async resend(id, guestLookup) {
      const record = records.get(id);
      if (!record || record.used) throw fail('Please authenticate your voice again for a new code.');
      if (!isActive(record.context)) throw fail('The speaker changed. Please authenticate your voice again.');
      return send(record.context, guestLookup(record.context, record.proof), record.action, record.proof);
    },
    cancel(id) { const record = records.get(id); if (record) record.used = true; },
    cancelContext(context) { for (const record of records.values()) if (record.context === context) record.used = true; },
  };
}

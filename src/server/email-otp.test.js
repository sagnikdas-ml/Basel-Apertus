import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmailOtp } from './email-otp.js';
import { createFrontDesk } from './front-desk.js';
function fixture() {
  let time = 100000, active = true, sent, calls = 0;
  const context = { voiceAuthenticated: true, session: { voiceEpoch: 1 } };
  const guest = { guestId: 'a', status: 'checked_in', email: 'guest@example.com' };
  const otp = createEmailOtp({ BREVO_API_KEY: 'private-key', BREVO_SENDER_EMAIL: 'hotel@example.com' }, {
    isActive: c => active && c === context,
    completeAction: (c, action, id, proof) => { calls++; return { completed: true, action, id, proof }; },
  }, async (url, init) => { assert.equal(url, 'https://api.brevo.com/v3/smtp/email'); sent = JSON.parse(init.body); return { ok: true }; }, () => time);
  return { otp, context, guest, code: () => sent.textContent.match(/code is (\d{6})/)[1], advance: ms => { time += ms; }, switch: () => { active = false; }, calls: () => calls };
}
test('Brevo OTP releases only its bound action once and never returns the code', async () => {
  const f = fixture(), challenge = await f.otp.start(f.context, f.guest, 'check_out');
  assert.equal(f.calls(), 0); assert.equal(challenge.maskedEmail, 'g***@example.com'); assert.equal('code' in challenge, false);
  assert.equal((await f.otp.verify(challenge.id, f.code())).action, 'check_out'); assert.equal(f.calls(), 1);
  await assert.rejects(f.otp.verify(challenge.id, f.code()), /expired|used/);
});
test('OTP expires, locks after five guesses, and cannot survive a speaker change', async () => {
  for (const mode of ['expiry', 'attempts', 'speaker', 'newTurn']) {
    const f = fixture(), c = await f.otp.start(f.context, f.guest, 'lockout');
    if (mode === 'expiry') f.advance(300001);
    if (mode === 'speaker') f.switch();
    if (mode === 'newTurn') f.context.session.voiceEpoch++;
    if (mode === 'attempts') {
      const wrong = f.code() === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i++) await assert.rejects(f.otp.verify(c.id, wrong));
    }
    await assert.rejects(f.otp.verify(c.id, f.code())); assert.equal(f.calls(), 0);
  }
});
test('OTP resend is throttled and invalidates the previous challenge; cancel prevents completion', async () => {
  const f = fixture(), c = await f.otp.start(f.context, f.guest, 'lockout');
  await assert.rejects(f.otp.resend(c.id, () => f.guest), /60 seconds/);
  f.advance(60001); const next = await f.otp.resend(c.id, () => f.guest);
  await assert.rejects(f.otp.verify(c.id, f.code()));
  f.otp.cancel(next.id); await assert.rejects(f.otp.verify(next.id, f.code())); assert.equal(f.calls(), 0);
});
test('missing email, missing configuration and Brevo failure never complete a room action', async () => {
  const f = fixture();
  assert.equal((await f.otp.start(f.context, { ...f.guest, email: '' }, 'lockout')).status, 'missing_email');
  const callbacks = { isActive: () => true, completeAction: () => assert.fail('No completion') };
  const unconfigured = createEmailOtp({}, callbacks);
  assert.equal((await unconfigured.start(f.context, f.guest, 'check_out')).status, 'setup_required');
  const failed = createEmailOtp({ BREVO_API_KEY: 'secret', BREVO_SENDER_EMAIL: 'hotel@example.com' }, callbacks, async () => { throw Error('secret'); });
  await assert.rejects(failed.start(f.context, f.guest, 'lockout'), error => !error.message.includes('secret') && /Brevo/.test(error.message));
});
test('front desk cannot bypass OTP through browser fields or mismatched guest/action', () => {
  const desk = createFrontDesk(undefined, Date.now, undefined, { requireOtp: true });
  const stay = desk.demoCheckin('TEST12345', 'Test Guest', '', 'guest@example.com').body;
  const guest = desk.guestSession(stay.receiptToken);
  const pending = desk.voiceAction(stay.receiptToken, 'check_out').body;
  assert.equal(pending.secondFactorRequired, true); assert.equal(desk.guestSession(stay.receiptToken).status, 'checked_in');
  assert.equal(desk.complete({ ...pending, secondFactorVerified: true }).body.secondFactorRequired, true);
  assert.equal(desk.completeAfterOtp(pending.verificationToken, 'check_out', 'wrong').status, 403);
  assert.equal(desk.completeAfterOtp(pending.verificationToken, 'lockout', guest.guestId).status, 403);
  assert.equal(desk.completeAfterOtp(pending.verificationToken, 'check_out', guest.guestId).body.completed, true);
  assert.equal(desk.guestSession(stay.receiptToken).status, 'checked_out');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEmailCode, validEmailCode, createCheckinCodes } from './email-otp.js';

test('generated email codes are four digits', () => {
  for (let i = 0; i < 500; i++) {
    const code = newEmailCode();
    assert.match(code, /^\d{4}$/);
    assert.ok(validEmailCode(code), code);
  }
  for (const bad of ['ABCD', '12345', '123', 'ab-c', '12a4']) assert.equal(validEmailCode(bad), false, bad);
});

test('a check-in code verifies once and a wrong code does not complete it', async () => {
  let body;
  const codes = createCheckinCodes({ BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'hotel@example.com' }, async (_url, init) => { body = JSON.parse(init.body); return new Response('{}', { status: 200 }); }, () => 0);
  const sent = await codes.send('guest@example.com');
  const code = body.textContent.match(/code is (\d{4})/)[1];
  assert.throws(() => codes.verify(sent.id, code === '0000' ? '1111' : '0000'), /does not match/);
  assert.deepEqual(codes.verify(sent.id, code), { email: 'guest@example.com' });
  assert.throws(() => codes.verify(sent.id, code), /expired/);
});

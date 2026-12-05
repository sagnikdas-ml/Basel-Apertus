import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEmailCode, validEmailCode, createCheckinCodes } from './email-otp.js';

test('generated email codes are four characters from the spoken-safe set', () => {
  for (let i = 0; i < 500; i++) {
    const code = newEmailCode();
    assert.ok(validEmailCode(code), code);
    assert.doesNotMatch(code, /[01IO]/);
  }
  assert.equal(validEmailCode('ABCDE'), false);
  assert.equal(validEmailCode('ab-c'), false);
});

test('a check-in code verifies once and a wrong code does not complete it', async () => {
  let body;
  const codes = createCheckinCodes({ BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'hotel@example.com' }, async (_url, init) => { body = JSON.parse(init.body); return new Response('{}', { status: 200 }); }, () => 0);
  const sent = await codes.send('guest@example.com');
  const code = body.textContent.match(/code is ([A-Z0-9]{4})/)[1];
  assert.throws(() => codes.verify(sent.id, code === 'AAAA' ? 'BBBB' : 'AAAA'), /does not match/);
  assert.deepEqual(codes.verify(sent.id, code), { email: 'guest@example.com' });
  assert.throws(() => codes.verify(sent.id, code), /expired/);
});

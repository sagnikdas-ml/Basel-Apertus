import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { readDemoGuests } from './front-desk.js';

test('NVIDIA demo authenticates two guests once, recognizes returns, rejects third and resets', async t => {
  const bindings = new Map(); let channel = 0;
  const bridge = { ready: true, async request(op, stream, data) {
    const key = `${stream}:${channel}`;
    if (op === 'finish') return { status: 'accepted', channel, identity: { authenticated: bindings.has(key) } };
    if (op === 'bind') bindings.set(`${stream}:${data.channel}`, data);
    if (op === 'unbind') bindings.delete(`${stream}:${data.channel}`);
    if (op === 'reset') for (const key of bindings.keys()) if (key.startsWith(stream)) bindings.delete(key);
    return {};
  } };
  const env = { AURI_SESSION_MODE: '1', LLM_NAME: 'apertus-test', LLM_BASE_URL: 'https://test.invalid', LLM_API_KEY: 'test', ELEVENLABS_API_KEY: 'test' };
  const app = createApp(env, async (_url, init) => {
    const body = JSON.parse(init.body);
    const approved = body.messages.at(-1).content;
    return Response.json({ choices: [{ message: { content: approved.startsWith('Approved question: ') ? approved.slice(19) : 'Welcome back.' } }] });
  }, undefined, bridge);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, data) => {
    const response = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  const { sessionToken } = await post('session/open', {});
  const introduced = new Set();
  const turn = async text => {
    if (!introduced.has(channel)) { introduced.add(channel); await turn('Hello my name is ' + ['Alpha Guest','Beta Guest','Gamma Guest','New Guest','Delta Guest'][channel]); }
    const { captureToken } = await post('session/begin', { sessionToken });
    const pcm = await fetch(`${base}/api/session/audio`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': '0' }, body: Buffer.alloc(6400) });
    assert.equal(pcm.status, 200);
    const { voiceTurnToken } = await post('session/finish', { captureToken, text });
    return post('chat', { messages: [{ role: 'user', content: text }], voiceTurnToken });
  };
  const [a, b] = readDemoGuests().filter(g => g.status === 'checked_in');
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  const aPassport = await turn(`Room ${a.room_number}, last name ${a.last_name}`);
  assert.equal(aPassport.stage, 'passport'); assert.ok(aPassport.scanContextToken);
  channel = 1;
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  assert.equal((await turn(`My booking reference is ${b.booking_reference} and my last name is ${b.last_name}`)).stage, 'passport');
  channel = 0;
  // OCR remains pinned to the speaker who opened the passport prompt.
  const scanned = await post('chat', { messages: [{ role: 'user', content: a.passport_number }], scanContextToken: aPassport.scanContextToken });
  assert.equal(scanned.stage, 'card');
  const first = await turn(a.credit_card_last4);
  assert.ok(first.completed.keycard); assert.equal(bindings.size, 1);
  channel = 1;
  await turn(b.passport_number); const second = await turn(b.credit_card_last4);
  assert.equal(second.completed.keycard.roomNumber, b.room_number); assert.equal(bindings.size, 2);
  channel = 0;
  const returning = await turn("I'm back, I lost my keycard again");
  assert.equal(returning.completed.keycard.roomNumber, a.room_number);
  assert.match(returning.text, /voice is recognized/);
  channel = 2;
  const unknown = await turn('I lost my keycard');
  assert.equal(unknown.stage, 'identity'); assert.equal(unknown.completed, null);
  assert.ok(!JSON.stringify(unknown).includes(a.passport_number));
  const exposed = JSON.stringify(unknown); assert.ok(!exposed.includes('channel')); assert.ok(!exposed.includes('speakerId'));
  channel = 3;
  const checkin = await turn('I would like to check in');
  assert.equal(checkin.stage, 'passport');
  const named = await post('chat', { messages: [{ role: 'user', content: 'RRW112B' }], scanContextToken: checkin.scanContextToken, documentData: { number: 'RRW112B', name: 'New Guest' } });
  assert.equal(named.stage, 'full_name');
  const assigned = await turn('My name is New Guest');
  assert.ok(assigned.completed.keycard);
  const room = assigned.completed.keycard.roomNumber;
  assert.equal((await turn('I lost my keycard')).completed.keycard.roomNumber, room);
  channel = 4;
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  assert.equal((await turn(`Room ${room}, last name Guest`)).stage, 'passport');
  assert.ok((await turn('RRW112B')).completed.keycard);
  channel = 3;
  const checkout = await turn('I would like to check out');
  assert.equal(checkout.completed.action, 'check_out');
  assert.match(checkout.text, /room is now free/);
  assert.equal((await turn('I lost my keycard')).completed, null);
  channel = 1;
  await turn('Hello my name is Different Person');
  const untrusted = await turn('I lost my keycard');
  assert.equal(untrusted.completed, null);
  assert.equal(untrusted.stage, 'identity');
  await post('session/reset', { sessionToken }); assert.equal(bindings.size, 0);
});

test('email OTP gates voice checkout and replacement keys, including backup authentication', async t => {
  const bindings = new Map(); let channel = 0, mail;
  const bridge = { ready: true, async request(op, stream, data) {
    if (op === 'finish') return { status: 'accepted', channel, identity: { authenticated: bindings.has(`${stream}:${channel}`) } };
    if (op === 'bind') bindings.set(`${stream}:${data.channel}`, data);
    if (op === 'unbind') bindings.delete(`${stream}:${data.channel}`);
    return {};
  } };
  const env = { AURI_SESSION_MODE: '1', OTP_REQUIRED: '1', BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'hotel@example.com', LLM_NAME: 'test', LLM_BASE_URL: 'https://llm.invalid', LLM_API_KEY: 'test' };
  const app = createApp(env, async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.includes('brevo.com')) { mail = body; return Response.json({ messageId: 'test' }, { status: 201 }); }
    const approved = body.messages.at(-1).content;
    return Response.json({ choices: [{ message: { content: approved.startsWith('Approved question: ') ? approved.slice(19) : 'Hello.' } }] });
  }, undefined, bridge);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const post = async (route, data, status = 200) => {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, status, await response.clone().text()); return response.json();
  };
  const { sessionToken } = await post('session/open', {});
  const turn = async text => {
    const { captureToken } = await post('session/begin', { sessionToken });
    await fetch(base + 'session/audio', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': '0' }, body: Buffer.alloc(6400) });
    const { voiceTurnToken } = await post('session/finish', { captureToken, text });
    return post('chat', { messages: [{ role: 'user', content: text }], voiceTurnToken });
  };
  await turn('Hello my name is Test Guest');
  const checkin = await turn('I want to check in');
  await post('chat', { messages: [{ role: 'user', content: 'OTP12345' }], scanContextToken: checkin.scanContextToken, documentData: { number: 'OTP12345', name: 'Test Guest' } });
  const email = await turn('My name is Test Guest'); assert.equal(email.stage, 'email');
  const stay = await post('chat', { messages: [{ role: 'user', content: 'guest@example.com' }], scanContextToken: email.scanContextToken });
  assert.ok(stay.completed.keycard); assert.equal(bindings.size, 1);
  const pending = await turn('I want to check out');
  assert.equal(pending.completed, null); assert.equal(pending.otp.status, 'pending');
  const code = mail.textContent.match(/code is (\d{6})/)[1];
  await post('otp/verify', { id: pending.otp.id, code: code === '000000' ? '000001' : '000000' }, 409);
  assert.equal(bindings.size, 1);
  const done = await post('otp/verify', { id: pending.otp.id, code });
  assert.equal(done.state.completed.action, 'check_out'); assert.equal(bindings.size, 0);
  await post('otp/verify', { id: pending.otp.id, code }, 409);

  // Another checked-in guest has no email: backup details cannot issue a card.
  channel = 1; const guest = readDemoGuests().find(g => g.status === 'checked_in');
  await turn('Hello my name is Backup Guest');
  await turn('I lost my keycard'); await turn(`Room ${guest.room_number}, last name ${guest.last_name}`);
  await turn(guest.passport_number); const backup = await turn(guest.credit_card_last4);
  assert.equal(backup.completed, null); assert.equal(backup.otp.status, 'missing_email'); assert.equal(bindings.size, 0);
});

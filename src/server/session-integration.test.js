import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { readDemoGuests } from './front-desk.js';

// Check-in asks for a voice email, reads it back, then verifies the emailed code before room choice.
async function withEmail(turn, reply, mailOf) {
  let x = reply;
  for (let i = 0; i < 5; i++) {
    if (/Is that correct|still correct/.test(x.text)) x = await turn('yes');
    else if (/four-digit code/.test(x.text)) x = await turn(mailOf().textContent.match(/code is (\d{4})/)[1]);
    else if (/email address/.test(x.text)) x = await turn('guest at example dot com');
    else break;
  }
  return x;
}

function bookedGuest(t,name) {
 const directory=mkdtempSync(join(tmpdir(),'auri-booked-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 writeFileSync(join(directory,'demo-bookings.json'),JSON.stringify([{guest_id:'TEST-BOOKED',first_name:name.split(' ')[0],last_name:name.split(' ').slice(1).join(' '),passport_number:null,email:'guest@example.com',booking_reference:'AURI-TESTBOOK',room_number:'401',status:'reserved',synthetic:'true'}]));return directory;
}
test('NVIDIA demo authenticates two guests once, recognizes returns, rejects third and resets', async t => {
  const bindings = new Map(); let channel = 0, mail;
  const bridge = { ready: true, async request(op, stream, data) {
    const key = `${stream}:${channel}`;
    if (op === 'finish') return { status: 'accepted', channel, identity: { authenticated: bindings.has(key) } };
    if (op === 'bind') bindings.set(`${stream}:${data.channel}`, data);
    if (op === 'unbind') bindings.delete(`${stream}:${data.channel}`);
    if (op === 'reset') for (const key of bindings.keys()) if (key.startsWith(stream)) bindings.delete(key);
    return {};
  } };
  const env = { AURI_SESSION_MODE: '1', LLM_NAME: 'apertus-test', LLM_BASE_URL: 'https://test.invalid', LLM_API_KEY: 'test', ELEVENLABS_API_KEY: 'test', BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'hotel@example.com' };
  const app = (await createApp(env, async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.includes('brevo.com')) { mail = body; return Response.json({ messageId: 'test' }, { status: 201 }); }
    const approved = body.messages.at(-1).content;
    return Response.json({ choices: [{ message: { content: approved.startsWith('Approved question: ') ? approved.slice(19) : 'Welcome back.' } }] });
  }, undefined, bridge));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, data) => {
    const response = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  const { sessionToken } = await post('session/open', {});
  const introduced = new Set();
  // The emailed code is spoken on its own turn and checked by the OTP route with that turn's proof.
  const spokenCode = async (challenge, code) => {
    const { captureToken } = await post('session/begin', { sessionToken });
    await fetch(`${base}/api/session/audio`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': '0' }, body: Buffer.alloc(6400) });
    const { voiceTurnToken } = await post('session/finish', { captureToken, text: code });
    return post('otp/voice', { id: challenge.id, text: code, voiceTurnToken });
  };
  const turn = async text => {
    if (!introduced.has(channel)) { introduced.add(channel); await turn('Hello my name is ' + ['Alpha Guest','Beta Guest','Gamma Guest','New Guest','Delta Guest'][channel]); }
    const { captureToken } = await post('session/begin', { sessionToken });
    const pcm = await fetch(`${base}/api/session/audio`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': '0' }, body: Buffer.alloc(6400) });
    assert.equal(pcm.status, 200);
    const { voiceTurnToken } = await post('session/finish', { captureToken, text });
    const reply = await post('chat', { messages: [{ role: 'user', content: text }], voiceTurnToken });
    return reply.stage === 'auth_choice' ? turn('Use ID verification') : reply.stage === 'room_class' ? turn('Standard') : reply;
  };
  const [a, b] = readDemoGuests().filter(g => g.status === 'checked_in');
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  const aPassport = await turn(`Room ${a.room_number}, last name ${a.last_name}`);
  assert.equal(aPassport.stage, 'passport'); assert.ok(aPassport.scanContextToken);
  channel = 1;
  assert.match((await turn('I lost my keycard')).text, /do not recognize you/); // a new voice is announced once
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  assert.equal((await turn(`My booking reference is ${b.booking_reference} and my last name is ${b.last_name}`)).stage, 'passport');
  channel = 0;
  // OCR remains pinned to the speaker who opened the passport prompt.
  const scanned = await post('chat', { messages: [{ role: 'user', content: a.passport_number }], scanContextToken: aPassport.scanContextToken });
  assert.equal(scanned.stage, 'card');
  // Voice or identity alone is not enough: the emailed code completes every checkout or replacement key.
  const firstChallenge = await turn(a.credit_card_last4); assert.equal(firstChallenge.stage, 'otp');
  const first = await spokenCode(firstChallenge.otp, mail.textContent.match(/code is (\d{4})/)[1]);
  assert.ok(first.state.completed.keycard); assert.equal(bindings.size, 1);
  channel = 1;
  await turn(b.passport_number); const secondChallenge = await turn(b.credit_card_last4); assert.equal(secondChallenge.stage, 'otp');
  const second = await spokenCode(secondChallenge.otp, mail.textContent.match(/code is (\d{4})/)[1]);
  assert.equal(second.state.completed.keycard.roomNumber, b.room_number); assert.equal(bindings.size, 2);
  channel = 0;
  // A returning voice is recognized but still needs the emailed code. The code was sent a moment ago,
  // so the resend throttle holds the request; no key is issued until a fresh code is verified.
  const returningChallenge = await turn("I'm back, I lost my keycard again");
  assert.equal(returningChallenge.stage, 'otp_wait'); assert.match(returningChallenge.text, /wait/);
  assert.equal(returningChallenge.completed, null);
  channel = 2;
  assert.match((await turn('I lost my keycard')).text, /do not recognize you/); // announced once
  const unknown = await turn('I lost my keycard');
  assert.equal(unknown.stage, 'identity'); assert.equal(unknown.completed, null);
  assert.ok(!JSON.stringify(unknown).includes(a.passport_number));
  const exposed = JSON.stringify(unknown); assert.ok(!exposed.includes('channel')); assert.ok(!exposed.includes('speakerId'));
  channel = 3;
  const checkin = await turn('I would like to check in');
  assert.equal(checkin.stage, 'passport');
  const named = await post('chat', { messages: [{ role: 'user', content: 'RRW112B' }], scanContextToken: checkin.scanContextToken, serviceContextToken: checkin.serviceContextToken, documentData: { number: 'RRW112B', name: 'New Guest' } });
  assert.equal(named.stage, 'full_name');
  const assigned = await withEmail(turn, await turn('My name is New Guest'), () => mail);
  assert.ok(assigned.completed.keycard);
  const room = assigned.completed.keycard.roomNumber;
  const replacementStep = await turn('I lost my keycard'); assert.equal(replacementStep.stage, 'otp');
  assert.equal((await spokenCode(replacementStep.otp, mail.textContent.match(/code is (\d{4})/)[1])).state.completed.keycard.roomNumber, room);
  channel = 4;
  assert.match((await turn('I lost my keycard')).text, /do not recognize you/); // announced once
  assert.equal((await turn('I lost my keycard')).stage, 'identity');
  assert.equal((await turn(`Room ${room}, last name Guest`)).stage, 'passport');
  // Passport, room and surname identify the guest; the code request is held by the resend throttle, so no key is issued yet.
  const alternateStep = await turn('RRW112B'); assert.equal(alternateStep.stage, 'otp_wait'); assert.equal(alternateStep.completed, null);
  channel = 3;
  // Checkout needs the same emailed code; the resend throttle still holds it, so it is asserted here as waiting.
  const checkoutStep = await turn('I would like to check out'); assert.equal(checkoutStep.stage, 'otp_wait'); assert.equal(checkoutStep.completed, null);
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
  const env = { AURI_DATA_DIR: bookedGuest(t,'Test Guest'), AURI_SESSION_MODE: '1', OTP_REQUIRED: '1', BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'hotel@example.com', LLM_NAME: 'test', LLM_BASE_URL: 'https://llm.invalid', LLM_API_KEY: 'test' };
  const app = (await createApp(env, async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.includes('brevo.com')) { mail = body; return Response.json({ messageId: 'test' }, { status: 201 }); }
    const approved = body.messages.at(-1).content;
    return Response.json({ choices: [{ message: { content: approved.startsWith('Approved question: ') ? approved.slice(19) : 'Hello.' } }] });
  }, undefined, bridge));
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
    const reply = await post('chat', { messages: [{ role: 'user', content: text }], voiceTurnToken });
    return reply.stage === 'auth_choice' ? turn('Use ID verification') : reply.stage === 'room_class' ? turn('Standard') : reply;
  };
  await turn('Hello my name is Test Guest');
  const checkin = await turn('I want to check in');
  await post('chat', { messages: [{ role: 'user', content: 'OTP12345' }], scanContextToken: checkin.scanContextToken, documentData: { number: 'OTP12345', name: 'Test Guest' } });
  const stay = await withEmail(turn, await turn('My name is Test Guest'), () => mail); assert.ok(stay.completed);
  assert.ok(!stay.text.includes('email address'));
  assert.ok(stay.completed.keycard); assert.equal(bindings.size, 1);
  const pending = await turn('I want to check out');
  assert.equal(pending.completed, null); assert.equal(pending.otp.status, 'pending');
  const code = mail.textContent.match(/code is (\d{4})/)[1];
  await post('otp/verify', { id: pending.otp.id, code: code === '000000' ? '000001' : '000000' }, 409);
  assert.equal(bindings.size, 1);
  const done = await post('otp/verify', { id: pending.otp.id, code });
  assert.equal(done.state.completed.action, 'check_out'); assert.equal(bindings.size, 0);
  await post('otp/verify', { id: pending.otp.id, code }, 409);

  // Backup details still require email verification before issuing a card.
  channel = 1; const guest = readDemoGuests().find(g => g.status === 'checked_in');
  await turn('Hello my name is Backup Guest');
  assert.match((await turn('I lost my keycard')).text, /do not recognize you/); await turn('I lost my keycard'); await turn(`Room ${guest.room_number}, last name ${guest.last_name}`);
  await turn(guest.passport_number); const backup = await turn(guest.credit_card_last4);
  assert.equal(backup.completed, null); assert.equal(backup.otp.status, 'pending'); assert.equal(bindings.size, 0);
  const backupCode=mail.textContent.match(/code is (\d{4})/)[1];
  const reissued=await post('otp/verify',{id:backup.otp.id,code:backupCode});assert.ok(reissued.state.completed.keycard);assert.equal(bindings.size,1);
});

test('spoken OTP stays local and typed feedback retains the guest and complaint', async t => {
  const { mkdtempSync, readFileSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const directory = bookedGuest(t,'Demo Guest');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bindings = new Map(); let channel = 0, mail; const modelInputs = [];
  const bridge = { ready: true, async request(op, stream, data) {
    if (op === 'finish') return { status: 'accepted', channel, identity: { authenticated: bindings.has(`${stream}:${channel}`) } };
    if (op === 'audio') return { channel };
    if (op === 'bind') bindings.set(`${stream}:${data.channel}`, data);
    if (op === 'unbind') bindings.delete(`${stream}:${data.channel}`);
    return {};
  } };
  const app = (await createApp({ AURI_SESSION_MODE: '1', OTP_REQUIRED: '1', AURI_DATA_DIR: directory, BREVO_API_KEY: 'test', BREVO_SENDER_EMAIL: 'hotel@example.com', LLM_NAME: 'test', LLM_BASE_URL: 'https://llm.invalid', LLM_API_KEY: 'test' }, async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.includes('brevo.com')) { mail = body; return Response.json({ messageId: 'test' }, { status: 201 }); }
    modelInputs.push(JSON.stringify(body));
    return Response.json({ choices: [{ message: { content: body.messages.at(-1).content.replace(/^Approved question: /, '') } }] });
  }, undefined, bridge));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const post = async (route, data, status = 200) => {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, status, await response.clone().text()); return response.json();
  };
  const { sessionToken } = await post('session/open', {});
  const proof = async text => {
    const { captureToken } = await post('session/begin', { sessionToken });
    await fetch(base + 'session/audio', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Capture-Token': captureToken, 'X-Audio-Sequence': '0' }, body: Buffer.alloc(6400) });
    return (await post('session/finish', { captureToken, text })).voiceTurnToken;
  };
  const turn = async text => { const reply=await post('chat', { messages: [{ role: 'user', content: text }], voiceTurnToken: await proof(text) }); return reply.stage==='room_class'?turn('Standard'):reply; };
  const typed = (text, serviceContextToken, status = 200) => post('chat', { messages: [{ role: 'user', content: text }], serviceContextToken }, status);
  await turn('Hello my name is Demo Guest');
  const first = await turn('I want to check in');
  await post('chat', { messages: [{ role: 'user', content: 'VOICEOTP12' }], scanContextToken: first.scanContextToken, documentData: { number: 'VOICEOTP12', name: 'Demo Guest' } });
  assert.ok((await withEmail(turn, await turn('My name is Demo Guest'), () => mail)).completed);
  const pending = await turn('I lost my keycard'); assert.equal(pending.completed, null); assert.match(pending.text, /say the four-digit code/); assert.equal(pending.expression, 'concerned');
  const code = mail.textContent.match(/code is (\d{4})/)[1];
  const wrong = code === '000000' ? '000001' : '000000';
  await post('otp/voice', { id: pending.otp.id, text: wrong, voiceTurnToken: await proof(wrong) }, 409);
  const spoken = 'My code is ' + code.split('').join(' '), voiceTurnToken = await proof(spoken);
  const done = await post('otp/voice', { id: pending.otp.id, text: spoken, voiceTurnToken });
  assert.equal(done.state.completed.action, 'lockout'); assert.ok(done.state.serviceContextToken);
  await post('otp/voice', { id: pending.otp.id, text: spoken, voiceTurnToken }, 409);
  assert.ok(modelInputs.every(input => !input.includes(code) && !input.includes(spoken)));
  assert.ok(!readFileSync(join(directory, 'events.jsonl'), 'utf8').includes(spoken));
  // Automatic listening may already have started when feedback is typed.
  const { captureToken } = await post('session/begin', { sessionToken });
  const complaint = 'No, I am not happy because the shower is leaking';
  const offered = await typed(complaint, done.state.serviceContextToken);
  assert.match(offered.text, /so sorry.*report a problem/); assert.equal(offered.expression, 'concerned'); assert.equal(offered.displayName, 'Demo Guest');
  assert.equal(existsSync(join(directory, 'support-tickets.json')), false);
  await post('session/cancel', { captureToken });
  const draft = await typed('Yes please, thank you.', offered.serviceContextToken);
  assert.match(draft.text, /shower is leaking.*correct/);
  const confirmed = await typed("Yes, that's correct, thank you.", draft.serviceContextToken);
  assert.match(confirmed.text, /recorded.*happy/);
  const ticket = JSON.parse(readFileSync(join(directory, 'support-tickets.json'), 'utf8'))[0];
  assert.equal(ticket.request, complaint); assert.equal(ticket.name, 'Demo Guest'); assert.equal(ticket.status, 'open');
  channel = 1; await turn('Hello my name is Other Guest');
  await typed('yes', confirmed.serviceContextToken, 409);
  channel = 0; assert.equal((await turn('Yes I am happy with that, thank you.')).endConversation, true);
  channel = 2; assert.match((await turn('I am having problems with the hotel')).text, /do not recognize you/); // a new voice is announced once
  const anonymous = await turn('I am having problems with the hotel');
  assert.match(anonymous.text, /so sorry.*report a problem/); assert.equal(anonymous.displayName, '');
  const anonymousDraft = await turn('Yes please, thank you.');
  assert.match(anonymousDraft.text, /Ticket.*having problems with the hotel.*correct/); assert.equal(anonymousDraft.displayName, '');
});

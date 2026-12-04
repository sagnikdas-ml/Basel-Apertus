import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
import { createReceptionWorkflow } from './reception-workflow.js';
import { voiceDecision } from '../../auth/authorization.js';
const guest = readDemoGuests()[0];
const sample = { buffer: Buffer.from('synthetic-test-audio'), mimetype: 'audio/wav' };
function setup(options = {}) {
  let clock = Date.UTC(2026, 11, 4, 12);
  const rows = readDemoGuests();
  if (options.enrolled) rows[0].voiceEnrolledUntil = new Date(clock + 86400000).toISOString();
  const desk = createFrontDesk(rows, () => clock);
  const deleted = []; const enrolled = [];
  const voice = { enabled: options.enabled ?? true, verify: options.verify || (async () => ({ decision: options.decision || 'fallback' })),
    enroll: async (id, files) => { enrolled.push(files.length); return { status: 'enrolled', guest_id: id, expires_at_utc: new Date(clock + 172800000).toISOString() }; },
    delete: async id => { deleted.push(id); return true; }, ...options.voice };
  const flow = createReceptionWorkflow(desk, voice, undefined, () => clock);
  const say = (state, text) => flow.advance(state?.token, text, 'en', 'test');
  return { flow, desk, say, deleted, enrolled, advance: ms => clock += ms };
}
async function details(f, start = 'I lost my keycard, room 101, surname Everly') {
  let state = await f.say(null, start);
  if (state.capture) state = await f.flow.samples(state.token, state.capture.requestId, [sample]);
  if (state.question?.includes('last name')) state = await f.say(state, 'Everly');
  assert.match(state.question, /passport/);
  state = await f.say(state, guest.passport_number); assert.match(state.question, /four/);
  return f.say(state, guest.credit_card_last4);
}
test('full details fallback completes and remembers the guest; repeat asks why and reauthenticates', async () => {
  const f = setup({ enabled: false }); const result = await details(f); assert.ok(result.completed.keycard);
  const memory = await f.say(result, 'Where can I walk in Basel?'); assert.equal(memory.handled, false); assert.equal(memory.receiptToken, result.receiptToken);
  const again = await f.say(result, 'Another keycard please'); assert.match(again.reply, /what happened/);
  const refused = await f.say(again, 'A spare for my friend'); assert.match(refused.reply, /cannot authorize/);
  const lost = await f.say(again, 'I lost the keycard'); assert.match(lost.reply, /what happened/);
  const retry = await f.say(lost, 'It is broken'); assert.match(retry.question, /last name/);
});
test('very strong voice completes without surname, passport or card', async () => {
  const f = setup({ enrolled: true, decision: 'authorize' }); const s = await f.say(null, 'I lost my keycard, room 101');
  assert.equal(s.capture.purpose, 'verify');
  const done = await f.flow.samples(s.token, s.capture.requestId, [sample]); assert.ok(done.completed.keycard); assert.equal(done.question, undefined);
  assert.equal((await f.flow.samples(s.token, s.capture.requestId, [sample])).status, 403);
});
for (const decision of ['fallback', 'deny']) test(`voice ${decision} follows the policy`, async () => {
  const f = setup({ enrolled: true, decision }); const s = await f.say(null, 'Keycard please, room 101');
  const next = await f.flow.samples(s.token, s.capture.requestId, [sample]);
  if (decision === 'deny') { assert.match(next.reply, /cannot authorize/); assert.equal(next.completed, undefined); assert.match((await f.say(next, 'My passport is BB5623756')).reply, /cannot authorize/); }
  else { assert.match(next.question, /last name/); assert.ok((await details(f)).completed); }
});
for (const [stage, answer] of [['identity', 'surname Wrong'], ['passport', 'ZZ0000000'], ['card', '9999']]) test(`${stage} mismatch stops without later questions`, async () => {
  const f = setup({ enabled: false }); let s = await f.say(null, 'Keycard please, room 101');
  s = await f.say(s, stage === 'identity' ? answer : 'Everly');
  if (stage !== 'identity') s = await f.say(s, stage === 'passport' ? answer : guest.passport_number);
  if (stage === 'card') s = await f.say(s, answer);
  assert.match(s.reply, /cannot authorize/); assert.equal(s.question, undefined); assert.equal(s.completed, undefined);
});
test('walk-in retains Emily, collects only missing fields, consent refusal completes without enrolling', async () => {
  const f = setup(); let s = await f.say(null, "Hi, I'm Emily and I want to check in"); assert.match(s.question, /last name/);
  s = await f.say(s, 'Hart'); assert.match(s.question, /passport/);
  s = await f.say(s, 'QA1234567'); assert.match(s.question, /four/);
  s = await f.say(s, '0042'); assert.match(s.question, /three short voice/);
  s = await f.say(s, 'No'); assert.ok(s.completed); assert.equal(s.completed.keycard.roomNumber, '317'); assert.deepEqual(f.enrolled, []);
  assert.match(f.desk.context(s.receiptToken), /Emily/);
});
test('consented enrollment is three samples, activates only after completion, checkout deletes template', async () => {
  const f = setup(); let s = await f.say(null, "I'm Emily Hart and I want to check in, passport QA1234567, card ending in 0042");
  assert.match(s.question, /three short voice/); assert.equal(f.desk.claim('317', 'lockout'), null);
  s = await f.say(s, 'yes'); const prompts = new Set();
  for (let i = 0; i < 3; i++) { assert.equal(s.capture.sampleIndex, i); prompts.add(s.capture.prompt); s = await f.flow.samples(s.token, s.capture.requestId, [sample]); }
  assert.equal(prompts.size, 3); assert.ok(s.completed); assert.deepEqual(f.enrolled, [3]); assert.ok(f.desk.claim('317', 'lockout').voiceEnrolledUntil);
  s = await f.say(s, 'I want to check out'); assert.equal(s.capture.purpose, 'verify');
  s = await f.flow.samples(s.token, s.capture.requestId, [], true); assert.match(s.question, /last name/);
  s = await f.say(s, 'Hart'); s = await f.say(s, 'QA1234567'); s = await f.say(s, '0042'); assert.equal(s.completed.action, 'check_out'); assert.equal(f.deleted.length, 1);
  assert.equal(f.desk.claim('317', 'lockout'), null); assert.match((await f.say(s, 'I need a keycard')).reply, /already checked out/);
});
test('reservation cannot enroll with wrong credentials; correct reservation keeps its room', async () => {
  const f = setup(); let s = await f.say(null, "I'm Avery Ashford and I want to check in, passport ZZ0000000, card ending in 5487"); assert.match(s.reply, /cannot authorize/);
  s = await f.say(null, "I'm Avery Ashford and I want to check in, passport DA3930945, card ending in 5487"); assert.match(s.question, /three short/);
  s = await f.say(s, 'no'); assert.equal(s.completed.keycard.roomNumber, '301');
});
test('cancellation and expiry consume capture and release pending rooms', async () => {
  const f = setup(); let s = await f.say(null, "I'm Emily Hart and I want to check in, passport QA1234567, card ending in 0042"); s = await f.say(s, 'yes');
  f.flow.cancel(s.token); assert.equal((await f.flow.samples(s.token, s.capture.requestId, [sample])).status, 403);
  s = await f.say(null, "I'm Emma Lane and I want to check in, passport QZ1234567, card ending in 0042"); s = await f.say(s, 'no'); assert.equal(s.completed.keycard.roomNumber, '317');
  const enrolled = setup({ enrolled: true }); const pending = await enrolled.say(null, 'Keycard room 101'); enrolled.advance(600001);
  assert.equal((await enrolled.flow.samples(pending.token, pending.capture.requestId, [sample])).status, 403);
});
test('cancellation during an in-flight voice decision cannot authorize', async () => {
  let resolve; const gate = new Promise(r => resolve = r); const f = setup({ enrolled: true, verify: () => gate });
  const s = await f.say(null, 'Keycard room 101'); const result = f.flow.samples(s.token, s.capture.requestId, [sample]); f.flow.cancel(s.token); resolve({ decision: 'authorize' });
  assert.equal((await result).status, 403); assert.equal(f.desk.claim('101', 'lockout').lastKeycardIssuedAt, undefined);
});
test('enrollment outage and capture failure do not block check-in', async () => {
  const f = setup(); let s = await f.say(null, "I'm Emily Hart and I want to check in, passport QA1234567, card ending in 0042"); s = await f.say(s, 'yes'); s = await f.flow.samples(s.token, s.capture.requestId, [], true);
  assert.ok(s.completed); assert.equal(f.desk.claim('317', 'lockout').voiceEnrolledUntil, null);
});
test('form proofs are bound, deferred, single-use and cannot bypass voice', async () => {
  const f = setup({ enabled: false }); let s = await f.flow.form({ action: 'lockout', roomNumber: '101', lastName: 'Everly' }, 'test'); assert.equal(s.stage, 'passport');
  assert.equal((await f.flow.form({ conversationToken: s.token, passportNumber: guest.passport_number }, 'other')).status, 403);
  s = await f.flow.form({ conversationToken: s.token, passportNumber: guest.passport_number }, 'test'); s = await f.flow.form({ conversationToken: s.token, cardLast4: guest.credit_card_last4 }, 'test'); assert.ok(s.verified); assert.equal(s.completed, undefined);
  assert.equal((await f.flow.completeForm({ action: 'check_out', verificationToken: s.verificationToken })).status, 403);
  const done = await f.flow.completeForm({ action: 'lockout', verificationToken: s.verificationToken }); assert.ok(done.completed);
  assert.equal((await f.flow.completeForm({ action: 'lockout', verificationToken: s.verificationToken })).status, 403);
  const v = setup({ enrolled: true, decision: 'deny' }); const voice = await v.flow.form({ action: 'lockout', roomNumber: '101', lastName: 'Everly', passportNumber: guest.passport_number, cardLast4: guest.credit_card_last4 }, 'test'); assert.ok(voice.capture);
  assert.match((await v.flow.samples(voice.token, voice.capture.requestId, [sample])).reply, /cannot authorize/);
});
test('no rooms never enrolls or activates a stay', async () => {
  const rows = readDemoGuests().map(row => ({ ...row, status: 'checked_in' })); const flow = createReceptionWorkflow(createFrontDesk(rows), { enabled: false });
  const s = await flow.advance('', "I'm Emily Hart and I want to check in, passport QA1234567, card ending in 0042", 'en', 'test'); assert.match(s.reply, /cannot authorize/); assert.equal(s.completed, undefined);
});
test('voice policy trusts only private versioned strong evidence, never a client confidence claim', () => {
  const base = { status: 'match', strong_match: true, policy_version: 'ecapa-strong-v1', scores: [.9] };
  assert.equal(voiceDecision(base).decision, 'authorize');
  for (const change of [{ strong_match: false }, { scores: [] }, { scores: [NaN] }, { scores: [2] }, { policy_version: 'other' }, { status: 'review' }, { status: 'fake' }]) assert.equal(voiceDecision({ ...base, ...change }).decision, 'fallback');
  assert.equal(voiceDecision({ ...base, status: 'no_match' }).decision, 'deny');
});

test('reservation passport mismatch denies before asking for card; a wrong room claim cannot become a walk-in', async () => {
  const f = setup(); let s = await f.say(null, "I'm Avery Ashford and I want to check in"); assert.match(s.question, /passport/);
  s = await f.say(s, 'ZZ0000000'); assert.match(s.reply, /cannot authorize/); assert.equal(s.question, undefined);
  const other = await f.say(null, "I'm Emily Hart and I want to check in, room 301"); assert.match(other.reply, /cannot authorize/);
});

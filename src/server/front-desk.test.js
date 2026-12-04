import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
const correct = { action: 'lockout', lastName: 'Everly', roomNumber: '101', passportNumber: 'BB5623756', cardLast4: '0007' };
test('fixture has 60 unique rooms and explicit fictional IDs; leading card zeros survive', () => {
  const guests = readDemoGuests(); assert.equal(guests.length, 60);
  assert.equal(new Set(guests.map(g => g.room_number)).size, 60);
  assert.ok(guests.every(g => g.synthetic === 'true' && /^[A-Z]{2}\d{7}$/.test(g.passport_number)));
  assert.equal(guests[0].credit_card_last4, '0007');
});
test('all four fields must match exactly one eligible guest; failures reveal no matching field', () => {
  const desk = createFrontDesk(); const failures = [];
  for (const [field, value] of [['lastName', 'SomeoneElse'], ['roomNumber', '999'], ['passportNumber', 'ZZ0000000'], ['cardLast4', '1234']]) {
    const result = desk.verify({ ...correct, [field]: value }, 'test'); assert.equal(result.status, 401); failures.push(result.body.error);
    assert.ok(!JSON.stringify(result.body).includes('Everly')); assert.ok(!JSON.stringify(result.body).includes('0007'));
  }
  assert.equal(new Set(failures).size, 1);
  const success = desk.verify(correct, 'test'); assert.equal(success.body.verified, true); assert.equal(success.body.verificationToken.length, 64);
  assert.deepEqual(Object.keys(success.body).sort(), ['expiresInSeconds', 'verificationToken', 'verified']);
});
test('completion requires an unexpired, action-bound, single-use proof', () => {
  let time = 1000; const desk = createFrontDesk(undefined, () => time);
  assert.equal(desk.complete({ action: 'lockout', verificationToken: 'invented' }).status, 403);
  const proof = desk.verify(correct, 'test').body.verificationToken;
  assert.equal(desk.complete({ action: 'check_out', verificationToken: proof }).status, 403);
  const result = desk.complete({ action: 'lockout', verificationToken: proof }); assert.equal(result.status, 200);
  assert.equal(result.body.demo, true); assert.equal(result.body.keycard.roomNumber, '101'); assert.match(result.body.keycard.label, /does not open a door/);
  assert.equal(desk.complete({ action: 'lockout', verificationToken: proof }).status, 403);
  const expired = desk.verify(correct, 'test').body.verificationToken; time += 120001;
  assert.equal(desk.complete({ action: 'lockout', verificationToken: expired }).status, 403);
});
test('receipt context contains only action outcome, never identity values, and expires', () => {
  let time = 1000; const desk = createFrontDesk(undefined, () => time);
  const proof = desk.verify(correct, 'test').body.verificationToken;
  const result = desk.complete({ action: 'lockout', verificationToken: proof });
  const context = desk.context(result.body.receiptToken); assert.match(context, /replacement demo keycard/);
  for (const value of ['Everly', '101', '0007', 'BB5623756']) assert.ok(!context.includes(value));
  assert.equal(desk.context('forged-receipt'), ''); time += 86400001; assert.equal(desk.context(result.body.receiptToken), '');
});
test('check-out changes demo eligibility; old or new lockout attempts cannot issue keys afterwards', () => {
  const desk = createFrontDesk(); const lockoutProof = desk.verify(correct, 'test').body.verificationToken;
  const checkoutProof = desk.verify({ ...correct, action: 'check_out' }, 'test').body.verificationToken;
  assert.equal(desk.complete({ action: 'check_out', verificationToken: checkoutProof }).body.keycard, null);
  assert.equal(desk.complete({ action: 'lockout', verificationToken: lockoutProof }).status, 409);
  assert.equal(desk.verify(correct, 'test').status, 401);
});
test('reserved guest can complete a simulated check-in and then replace a demo key', () => {
  const desk = createFrontDesk(); const guest = { ...correct, action: 'check_in', lastName: 'Ashford', roomNumber: '301', passportNumber: 'DA3930945', cardLast4: '5487' };
  const proof = desk.verify(guest, 'test').body.verificationToken; assert.ok(proof);
  const result = desk.complete({ action: 'check_in', verificationToken: proof }); assert.equal(result.body.keycard.roomNumber, '301');
  assert.equal(desk.verify({ ...guest, action: 'check_in' }, 'test').status, 401);
  assert.equal(desk.verify({ ...guest, action: 'lockout' }, 'test').status, 200);
});
test('brute force attempts are bounded and recover after cooldown', () => {
  let time = 1000; const desk = createFrontDesk(undefined, () => time);
  for (let i = 0; i < 6; i++) assert.equal(desk.verify({ ...correct, lastName: 'incorrect' }, 'client').status, 401);
  assert.equal(desk.verify(correct, 'client').status, 429); time += 60001;
  assert.equal(desk.verify(correct, 'client').status, 200);
});

test('staged checks deny identity and passport mismatches before issuing any authorization', () => {
  const desk = createFrontDesk();
  assert.equal(desk.identify({ action: 'lockout', roomNumber: '999', lastName: 'Everly' }, 'test').status, 401);
  const identified = desk.identify(correct, 'test'); assert.equal(identified.body.next, 'passport'); assert.equal(identified.body.verified, undefined);
  const token = identified.body.checkpointToken;
  assert.equal(desk.card({ checkpointToken: token, cardLast4: '0007' }).status, 403);
  assert.equal(desk.passport({ checkpointToken: token, passportNumber: 'wrong' }).status, 401);
  assert.equal(desk.passport({ checkpointToken: token, passportNumber: correct.passportNumber }).status, 403);
});
test('staged passport and card tickets are single-use and only the final match authorizes issuance', () => {
  const desk = createFrontDesk();
  const identity = desk.identify(correct, 'test').body;
  const passport = desk.passport({ checkpointToken: identity.checkpointToken, passportNumber: correct.passportNumber }).body;
  assert.equal(passport.next, 'card'); assert.equal(passport.verified, undefined);
  assert.equal(desk.passport({ checkpointToken: identity.checkpointToken, passportNumber: correct.passportNumber }).status, 403);
  const card = desk.card({ checkpointToken: passport.checkpointToken, cardLast4: correct.cardLast4 }); assert.equal(card.body.verified, true);
  assert.equal(desk.card({ checkpointToken: passport.checkpointToken, cardLast4: correct.cardLast4 }).status, 403);
  assert.equal(desk.complete({ action: 'lockout', verificationToken: card.body.verificationToken }).body.completed, true);
});

test('Basel stay dates use Zurich time while exact audit times stay UTC', () => {
  const now = () => Date.UTC(2026, 11, 4, 23, 30);
  const desk = createFrontDesk(undefined, now);
  const pending = desk.prepareCheckIn({ firstName: 'Emily', lastName: 'Hart', passportNumber: 'QA1234567', cardLast4: '0042' });
  desk.finishCheckIn(pending.token);
  const row = desk.claim(pending.roomNumber, 'lockout');
  assert.equal(row.check_in, '2026-12-05'); assert.equal(row.checkedInAt, '2026-12-04T23:30:00.000Z');
});

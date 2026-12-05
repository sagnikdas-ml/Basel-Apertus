import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
const correct = { action: 'lockout', lastName: 'Everly', roomNumber: '101', passportNumber: 'BB5623756', cardLast4: '0007' };
test('fixture has 25 unique rooms and explicit fictional IDs; leading card zeros survive', () => {
  const guests = readDemoGuests(); assert.equal(guests.length, 25);
  assert.equal(new Set(guests.map(g => g.room_number)).size, 25);
  assert.ok(guests.every(g => g.synthetic === 'true' && /^[A-Z]{2}\d{7}$/.test(g.passport_number)));
  assert.equal(guests[0].credit_card_last4, '0007');
});
test('all four fields must match exactly one eligible guest; failures reveal no matching field', async () => {
  const desk = (await createFrontDesk()); const failures = [];
  for (const [field, value] of [['lastName', 'SomeoneElse'], ['roomNumber', '999'], ['passportNumber', 'ZZ0000000'], ['cardLast4', '1234']]) {
    const result = desk.verify({ ...correct, [field]: value }, 'test'); assert.equal(result.status, 401); failures.push(result.body.error);
    assert.ok(!JSON.stringify(result.body).includes('Everly')); assert.ok(!JSON.stringify(result.body).includes('0007'));
  }
  assert.equal(new Set(failures).size, 1);
  const success = desk.verify(correct, 'test'); assert.equal(success.body.verified, true); assert.equal(success.body.verificationToken.length, 64);
  assert.deepEqual(Object.keys(success.body).sort(), ['expiresInSeconds', 'verificationToken', 'verified']);
});
test('completion requires an unexpired, action-bound, single-use proof', async () => {
  let time = 1000; const desk = (await createFrontDesk(undefined, () => time));
  assert.equal((await desk.complete({ action: 'lockout', verificationToken: 'invented' })).status, 403);
  const proof = desk.verify(correct, 'test').body.verificationToken;
  assert.equal((await desk.complete({ action: 'check_out', verificationToken: proof })).status, 403);
  const result = (await desk.complete({ action: 'lockout', verificationToken: proof })); assert.equal(result.status, 200);
  assert.equal(result.body.demo, true); assert.equal(result.body.keycard.roomNumber, '101'); assert.equal(result.body.keycard.label, 'Hotel Auri Basel keycard');
  assert.equal((await desk.complete({ action: 'lockout', verificationToken: proof })).status, 403);
  const expired = desk.verify(correct, 'test').body.verificationToken; time += 120001;
  assert.equal((await desk.complete({ action: 'lockout', verificationToken: expired })).status, 403);
});
test('receipt context contains only action outcome, never identity values, and expires', async () => {
  let time = 1000; const desk = (await createFrontDesk(undefined, () => time));
  const proof = desk.verify(correct, 'test').body.verificationToken;
  const result = (await desk.complete({ action: 'lockout', verificationToken: proof }));
  const context = desk.context(result.body.receiptToken); assert.match(context, /replacement keycard/);
  for (const value of ['Everly', '0007', 'BB5623756']) assert.ok(!context.includes(value));
  assert.match(context,/Own room: 101/); assert.match(context,/turn left/);
  assert.equal(desk.context('forged-receipt'), ''); time += 86400001; assert.equal(desk.context(result.body.receiptToken), '');
});
test('check-out changes demo eligibility; old or new lockout attempts cannot issue keys afterwards', async () => {
  const desk = (await createFrontDesk()); const lockoutProof = desk.verify(correct, 'test').body.verificationToken;
  const checkoutProof = desk.verify({ ...correct, action: 'check_out' }, 'test').body.verificationToken;
  assert.equal((await desk.complete({ action: 'check_out', verificationToken: checkoutProof })).body.keycard, null);
  assert.equal((await desk.complete({ action: 'lockout', verificationToken: lockoutProof })).status, 409);
  assert.equal(desk.verify(correct, 'test').status, 401);
});
test('reserved guest can complete a simulated check-in and then replace a demo key', async () => {
  const desk = (await createFrontDesk()); const guest = { ...correct, action: 'check_in', lastName: 'Ashford', roomNumber: '301', passportNumber: 'DA3930945', cardLast4: '5487' };
  const proof = desk.verify(guest, 'test').body.verificationToken; assert.ok(proof);
  const result = (await desk.complete({ action: 'check_in', verificationToken: proof })); assert.equal(result.body.keycard.roomClass, 'standard');
  assert.equal(desk.verify({ ...guest, action: 'check_in' }, 'test').status, 401);
  assert.equal(desk.verify({ ...guest, roomNumber:result.body.keycard.roomNumber, action: 'lockout' }, 'test').status, 200);
});
test('brute force attempts are bounded and recover after cooldown', async () => {
  let time = 1000; const desk = (await createFrontDesk(undefined, () => time));
  for (let i = 0; i < 6; i++) assert.equal(desk.verify({ ...correct, lastName: 'incorrect' }, 'client').status, 401);
  assert.equal(desk.verify(correct, 'client').status, 429); time += 60001;
  assert.equal(desk.verify(correct, 'client').status, 200);
});

test('staged checks deny identity and passport mismatches before issuing any authorization', async () => {
  const desk = (await createFrontDesk());
  assert.equal(desk.identify({ action: 'lockout', roomNumber: '999', lastName: 'Everly' }, 'test').status, 401);
  const identified = desk.identify(correct, 'test'); assert.equal(identified.body.next, 'passport'); assert.equal(identified.body.verified, undefined);
  const token = identified.body.checkpointToken;
  assert.equal(desk.card({ checkpointToken: token, cardLast4: '0007' }).status, 403);
  assert.equal(desk.passport({ checkpointToken: token, passportNumber: 'wrong' }).status, 401);
  assert.equal(desk.passport({ checkpointToken: token, passportNumber: correct.passportNumber }).status, 403);
});
test('staged passport and card tickets are single-use and only the final match authorizes issuance', async () => {
  const desk = (await createFrontDesk());
  const identity = desk.identify(correct, 'test').body;
  const passport = desk.passport({ checkpointToken: identity.checkpointToken, passportNumber: correct.passportNumber }).body;
  assert.equal(passport.next, 'card'); assert.equal(passport.verified, undefined);
  assert.equal(desk.passport({ checkpointToken: identity.checkpointToken, passportNumber: correct.passportNumber }).status, 403);
  const card = desk.card({ checkpointToken: passport.checkpointToken, cardLast4: correct.cardLast4 }); assert.equal(card.body.verified, true);
  assert.equal(desk.card({ checkpointToken: passport.checkpointToken, cardLast4: correct.cardLast4 }).status, 403);
  assert.equal((await desk.complete({ action: 'lockout', verificationToken: card.body.verificationToken })).body.completed, true);
});

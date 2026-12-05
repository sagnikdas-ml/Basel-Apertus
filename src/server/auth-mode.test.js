import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
import { authModeChoice } from './auth-mode.js';

const advance = (d, token, text, mode = '') => d.advance(token, text, 'en', 'test', false, false, mode);

test('the spoken choice selects one verification method', () => {
  assert.equal(authModeChoice('use my passport'), 'passport');
  assert.equal(authModeChoice('Swiss ID please'), 'passport');
  assert.equal(authModeChoice('the card digits'), 'card');
  assert.equal(authModeChoice('room 305 and surname Everly'), 'combo');
  assert.equal(authModeChoice('Use ID verification'), 'combo');
  assert.equal(authModeChoice('room number, surname and passport'), 'combo');
  assert.equal(authModeChoice('try my voice again'), 'voice');
  assert.equal(authModeChoice('cancel'), '');
});

test('passport mode asks only for the passport number and completes on a match', async () => {
  const guest = readDemoGuests()[0];
  const d = createReceptionDialogue(await createFrontDesk());
  const start = await advance(d, '', 'I lost my keycard', 'passport');
  assert.equal(start.stage, 'passport_only'); assert.match(start.question, /passport number/);
  const wrong = await advance(d, start.token, 'ZZ0000000');
  assert.ok(!wrong.completed);
  const restart = await advance(d, start.token, 'I lost my keycard', 'passport');
  assert.ok(restart);
  const passport = await advance(d, start.token, guest.passport_number);
  assert.ok(passport.completed || passport.secondFactor, 'matching passport proceeds to completion or the email code');
});

test('card mode asks for room and surname, then the card digits, and skips the passport', async () => {
  const guest = readDemoGuests()[0];
  assert.ok(guest.credit_card_last4, 'seed guest has a card suffix');
  const d = createReceptionDialogue(await createFrontDesk());
  const start = await advance(d, '', 'I lost my keycard', 'card');
  assert.equal(start.stage, 'identity');
  const card = await advance(d, start.token, `${guest.room_number} ${guest.last_name}`);
  assert.equal(card.stage, 'card'); assert.match(card.question, /last four digits/);
  const done = await advance(d, start.token, guest.credit_card_last4);
  assert.ok(done.completed || done.secondFactor);
});

test('the default combo path still asks room and surname, then passport', async () => {
  const guest = readDemoGuests()[0];
  const d = createReceptionDialogue(await createFrontDesk());
  const start = await advance(d, '', 'I lost my keycard', '');
  const identity = await advance(d, start.token, `${guest.room_number} ${guest.last_name}`);
  assert.equal(identity.stage, 'passport');
});

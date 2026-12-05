import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk } from './front-desk.js';
import { advanceSessionCheckin } from './session-checkin.js';
import { createReceptionDialogue } from './reception-dialogue.js';

test('ID-first checkin accepts spelled name, assigns room, recovers key and releases room', () => {
  const desk = createFrontDesk([]), context = {};
  assert.equal(advanceSessionCheckin(context, 'check in', null, desk).stage, 'passport');
  assert.equal(advanceSessionCheckin(context, 'RRW112B', { number: 'RRW112B', name: 'Bass Praq' }, desk).stage, 'full_name');
  assert.equal(advanceSessionCheckin(context, 'My name is John Smith', null, desk).stage, 'spelling');
  const result = advanceSessionCheckin(context, 'J O H N, S M I T H', null, desk);
  assert.ok(result.completed.keycard);
  const guest = desk.guestSession(result.receiptToken);
  assert.equal(guest.firstName, 'JOHN'); assert.equal(guest.lastName, 'SMITH');
  const replacement = desk.voiceAction(result.receiptToken, 'lockout');
  assert.equal(replacement.body.keycard.roomNumber, guest.roomNumber);
  const dialogue = createReceptionDialogue(desk);
  const start = dialogue.advance('', 'I lost my keycard', 'en', 'test');
  const identity = dialogue.advance(start.token, `${guest.roomNumber} SMITH`, 'en', 'test');
  assert.equal(identity.stage, 'passport');
  const recovered = dialogue.advance(start.token, 'RRW112B', 'en', 'test');
  assert.ok(recovered.completed.keycard);
  const out = desk.voiceAction(result.receiptToken, 'check_out');
  assert.equal(desk.guestSession(out.body.receiptToken).status, 'checked_out');
  assert.equal(desk.voiceAction(result.receiptToken, 'lockout').status, 403);
  const next = desk.demoCheckin('ZZ1234567', 'Next Guest');
  assert.equal(next.body.keycard.roomNumber, guest.roomNumber);
});

test('matching ID name needs no spelling', () => {
  const desk = createFrontDesk([]), context = {};
  advanceSessionCheckin(context, 'check in', null, desk);
  advanceSessionCheckin(context, 'AB1234567', { number: 'AB1234567', name: 'Alex Demo' }, desk);
  assert.ok(advanceSessionCheckin(context, 'My name is Alex Demo', null, desk).completed);
});

test('lost ID exits blocked check-in without granting access', () => {
  const desk = createFrontDesk([]);
  const context = {};

  assert.equal(
    advanceSessionCheckin(context, 'I want to check in', null, desk).stage,
    'passport'
  );

  const result = advanceSessionCheckin(
    context,
    'I lost my document. What do I do?',
    null,
    desk
  );

  assert.match(result.reply, /reception staff/i);
  assert.equal(context.checkin, null);
  assert.equal(result.completed, undefined);
});

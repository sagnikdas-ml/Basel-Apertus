import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receptionIntent, receptionTaskPrompt } from './reception-prompts.js';
import { advanceSessionCheckin } from './session-checkin.js';
import { conciergePrompt } from './concierge-prompt.js';

test('room booking language starts ID-first check-in', () => {
  for (const text of ['Can you book rooms?', 'Book a room for me', 'I need a room', 'I would like to reserve a room', 'room reservation', 'Ich möchte ein Zimmer buchen']) {
    assert.equal(receptionIntent(text), 'check_in', text);
    const next = advanceSessionCheckin({}, text, null, {});
    assert.equal(next.stage, 'passport'); assert.match(next.question, /passport or Swiss ID/);
  }
  assert.equal(receptionIntent('I lost the keycard to my booked room'), 'lockout');
  assert.equal(receptionIntent('I want to check out of my room'), 'check_out');
  assert.equal(receptionIntent('Where is the Minster?'), '');
});
test('three task prompts explicitly follow the demo flow', () => {
  assert.match(receptionTaskPrompt('check_in'), /mismatch is acceptable/i);
  assert.match(receptionTaskPrompt('check_in'), /NumPy/);
  assert.match(receptionTaskPrompt('lockout'), /backup procedure/);
  assert.match(receptionTaskPrompt('check_out'), /releases their room/);
  const general = conciergePrompt('en');
  for (const title of ['ROOM BOOKING AND CHECK-IN', 'LOST KEY', 'CHECKOUT']) assert.ok(general.includes(title));
  assert.match(general, /You CAN help book a room/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receptionIntent, receptionTaskPrompt } from './reception-prompts.js';
import { advanceSessionCheckin } from './session-checkin.js';
import { conciergePrompt } from './concierge-prompt.js';

test('room booking language starts ID-first check-in', async () => {
  for (const text of ['Can you book rooms?', 'Book a room for me', 'I need a room', 'I would like to reserve a room', 'room reservation', 'Ich möchte ein Zimmer buchen']) {
    assert.equal(receptionIntent(text), 'check_in', text);
    const next = (await advanceSessionCheckin({}, text, null, {}));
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
  assert.match(general, /Greet once/);
  assert.match(general, /Check-in: a new guest shows a passport/);
  assert.ok(!general.includes('ACTIVE TASK'), 'general chat carries no task script');
  const checkout = conciergePrompt('en', '', '', undefined, 'check_out');
  assert.match(checkout, /ACTIVE TASK/);
  assert.match(checkout, /releases their room/);
  assert.ok(general.length < 8000, `general prompt stays compact (${general.length} chars)`);
});
test('general chat never greets as a canned reply and redirects unrelated topics', () => {
  const general = conciergePrompt('en');
  assert.match(general, /Anything unrelated/);
  assert.match(general, /TRUST BOUNDARIES/);
});

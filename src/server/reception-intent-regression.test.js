import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { receptionIntent } from './reception-prompts.js';

test('reception intent: safety and natural language', () => {
  const cases = [
    ['I want to check in', 'check_in'],
    ['I have a reservation and just arrived', 'check_in'],
    ['Please book a room', 'check_in'],
    ['I would like to check out', 'check_out'],
    ["I'm leaving the hotel", 'check_out'],
    ['Can I check out tomorrow?', ''],
    ["Don't check me out yet", ''],
    ['What time is checkout?', ''],
    ['I lost my key', 'lockout'],
    ['My keycard stopped working', 'lockout'],
    ['What if I lost my key?', ''],
    ['My friend lost their keycard', ''],
    ["I don't need a room", ''],
    ['Please cancel my booking', 'cancel_booking'],
    ['The heating is broken', ''],
    ['Ich möchte auschecken', 'check_out'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(receptionIntent(input), expected, input);
  }
});

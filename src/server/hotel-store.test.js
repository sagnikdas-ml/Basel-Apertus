import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHotelStore } from './hotel-store.js';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
test('stay status and issue times survive restart; logs omit identity secrets', t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-history-')); t.after(() => rmSync(directory, { recursive: true }));
  const guest = readDemoGuests()[0]; const now = () => Date.UTC(2026, 11, 4, 15, 30);
  const store = createHotelStore(directory, now); const desk = createFrontDesk(undefined, now, store);
  const proof = desk.verify({ action: 'lockout', lastName: guest.last_name, roomNumber: guest.room_number, passportNumber: guest.passport_number, cardLast4: guest.credit_card_last4 }, 'test').body.verificationToken;
  const issued = desk.complete({ action: 'lockout', verificationToken: proof });
  assert.equal(desk.guestSession(issued.body.receiptToken).keycardIssueCount, 1);
  const restarted = createFrontDesk(undefined, now, createHotelStore(directory, now));
  const nextProof = restarted.verify({ action: 'check_out', lastName: guest.last_name, roomNumber: guest.room_number, passportNumber: guest.passport_number, cardLast4: guest.credit_card_last4 }, 'test').body.verificationToken;
  const out = restarted.complete({ action: 'check_out', verificationToken: nextProof });
  assert.equal(restarted.guestSession(out.body.receiptToken).status, 'checked_out');
  const state = JSON.parse(readFileSync(join(directory, 'hotel-state.json'), 'utf8')).guests.find(row => row.guest_id === guest.guest_id);
  assert.equal(state.lastKeycardIssuedAt, new Date(now()).toISOString()); assert.equal(state.checkedOutAt, new Date(now()).toISOString());
  const log = readFileSync(join(directory, 'events.jsonl'), 'utf8'); assert.match(log, /reception.lockout/); assert.match(log, /reception.check_out/);
  assert.ok(!log.includes(guest.passport_number)); assert.ok(!log.includes(guest.credit_card_last4));
  assert.equal(store.redact(`Passport ${guest.passport_number} card ${guest.credit_card_last4}`), 'Passport [passport redacted] card [digits redacted]');
});

test('walk-in registry survives restart without mutating the seed CSV', t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-walkin-')); t.after(() => rmSync(directory, { recursive: true }));
  const initial = readDemoGuests(); const desk = createFrontDesk(undefined, Date.now, createHotelStore(directory));
  const pending = desk.prepareCheckIn({ firstName: 'Emily', lastName: 'Hart', passportNumber: 'QA1234567', cardLast4: '0042' });
  const result = desk.finishCheckIn(pending.token); assert.equal(result.body.keycard.roomNumber, '317');
  const restarted = createFrontDesk(undefined, Date.now, createHotelStore(directory));
  assert.equal(restarted.claim('317', 'lockout').first_name, 'Emily'); assert.equal(readDemoGuests().length, initial.length);
  const next = restarted.prepareCheckIn({ firstName: 'Emma', lastName: 'Lane', passportNumber: 'QZ1234567', cardLast4: '0042' }); assert.equal(next.roomNumber, '318');
});

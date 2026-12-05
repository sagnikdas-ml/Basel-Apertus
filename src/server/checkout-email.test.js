import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk } from './front-desk.js';

test('an email spoken at checkout is saved to the booking and is returned for the guest session', async () => {
  const desk = await createFrontDesk([]);
  const stay = (await desk.demoCheckin('NOEMAIL123', 'Nora Blank')).body;
  assert.equal(stay.completed, true);
  assert.equal(desk.guestSession(stay.receiptToken).email, '');
  assert.equal(await desk.saveGuestEmail(stay.receiptToken, 'not-an-email'), false);
  assert.equal(await desk.saveGuestEmail(stay.receiptToken, 'nora@example.com'), true);
  assert.equal(desk.guestSession(stay.receiptToken).email, 'nora@example.com');
});

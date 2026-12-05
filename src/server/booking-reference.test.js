import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookingReference } from './booking-reference.js';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
test('every seeded guest has a unique reference; backup accepts reference plus surname', async () => {
 const guests=readDemoGuests(); assert.equal(new Set(guests.map(g=>g.booking_reference)).size,guests.length);
 const g=guests.find(g=>g.status==='checked_in'), desk=(await createFrontDesk());
 assert.equal(desk.identify({action:'lockout',bookingReference:g.booking_reference,lastName:g.last_name},'ref').status,200);
 assert.notEqual(desk.identify({action:'lockout',bookingReference:g.booking_reference,lastName:'Wrong'},'wrong').status,200);
 const d=createReceptionDialogue(desk), start=(await d.advance('','I lost my keycard','en','dialogue'));
 const next=(await d.advance(start.token,`My booking reference is ${g.booking_reference} and my last name is ${g.last_name}`,'en','dialogue'));
 assert.equal(next.stage,'passport');
});
test('existing reservation reference is validated and new bookings receive references',async ()=>{
 const g=readDemoGuests().find(g=>g.status==='reserved'), desk=(await createFrontDesk());
 assert.notEqual((await desk.demoCheckin('WRONG123','Demo Guest',g.booking_reference)).status,200);
 const checked=(await desk.demoCheckin(g.passport_number,'Demo Guest',g.booking_reference));
 assert.equal(checked.body.bookingReference,g.booking_reference);
 const fresh=(await (await createFrontDesk([])).demoCheckin('DOC12345','New Guest'));
 assert.match(fresh.body.bookingReference,/^AURI-[A-F0-9]{8}$/);
 assert.equal(bookingReference('booking ref auri 0001'),'AURI-0001');
});

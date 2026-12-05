import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSupportDesk } from './support-desk.js';
import { createFrontDesk,readDemoGuests } from './front-desk.js';
test('support tickets store STT request, read back, correct, confirm and end politely', async t=>{
 const dir=mkdtempSync(join(tmpdir(),'auri-tickets-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const support=createSupportDesk(dir),context={claimedName:'Demo Guest'}, desk=(await createFrontDesk([]));
 const offered=(await support.advance(context,'The heating is broken and I need two blankets','',desk));
 assert.match(offered.reply,/Do you want to report/);
 const first=(await support.advance(context,'yes','',desk));
 assert.match(first.reply,/heating is broken.*two blankets.*correct/);
 const tickets=()=>JSON.parse(readFileSync(join(dir,'support-tickets.json'),'utf8'));
 assert.ok(tickets()[0].id>=1&&tickets()[0].id<=9999);assert.equal(tickets()[0].status,'awaiting_confirmation');
 (await support.advance(context,'Actually three blankets','',desk));assert.equal(tickets()[0].request,'Actually three blankets');
 assert.match((await support.advance(context,'yes','',desk)).reply,/happy/);assert.equal(tickets()[0].status,'open');
 const done=(await support.advance(context,'yes','',desk));assert.equal(done.endConversation,true);assert.match(done.reply,/Goodbye/);
 const other={claimedName:'Other'};(await support.advance(other,'My shower is leaking','',desk)); (await support.advance(other,'yes','',desk));assert.notEqual(tickets()[0].id,tickets()[1].id);
 (await support.advance(other,'no','',desk));assert.equal(tickets()[1].status,'cancelled');
});
test('reservation cancellation needs details and confirmation; cannot cancel occupied stay',async ()=>{
 const desk=(await createFrontDesk()), service=createSupportDesk(), context={};
 const guest=readDemoGuests().find(g=>g.status==='reserved');
 (await service.advance(context,'Cancel my booking','cancel_booking',desk));
 (await service.advance(context,guest.booking_reference,'',desk));(await service.advance(context,`${guest.first_name} ${guest.last_name}`,'',desk));
 assert.match((await service.advance(context,guest.passport_number,'',desk)).reply,/confirm/);
 assert.match((await service.advance(context,'yes','',desk)).reply,/booking is cancelled/);
 assert.equal((await desk.demoCheckin(guest.passport_number,`${guest.first_name} ${guest.last_name}`,guest.booking_reference)).status,401);
 const occupied=readDemoGuests().find(g=>g.status==='checked_in');assert.equal((await desk.cancelReservation(occupied.booking_reference,occupied.last_name,occupied.passport_number)),false);
});

test('hotel questions and unrelated questions never allocate tickets; reporting requires consent',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'auri-consent-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const support=createSupportDesk(dir), context={claimedName:'Demo'},desk=(await createFrontDesk([]));
 assert.equal((await support.advance(context,'What time is breakfast?','',desk)),null);
 assert.match((await support.advance(context,'Explain how to program a compiler','',desk)).reply,/hotel, Basel or Switzerland/);
 assert.match((await support.advance(context,'My room is too cold','',desk)).reply,/Do you want to report/);
 assert.match((await support.advance(context,'no','',desk)).reply,/not created/);
 assert.throws(()=>readFileSync(join(dir,'support-tickets.json')));
 (await support.advance(context,'The shower is broken','',desk));(await support.advance(context,'yes','',desk));
 assert.equal(JSON.parse(readFileSync(join(dir,'support-tickets.json')))[0].request,'The shower is broken');
});

test('polite feedback preserves dissatisfaction and requires consent before a ticket', async t => {
 const dir=mkdtempSync(join(tmpdir(),'auri-feedback-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const support=createSupportDesk(dir),context={claimedName:'Demo',service:{stage:'happy'}},desk=(await createFrontDesk([]));
 const complaint='No, I am not happy because the shower is leaking';
 assert.match((await support.advance(context,complaint,'',desk)).reply,/so sorry.*Do you want to report/);
 assert.throws(()=>readFileSync(join(dir,'support-tickets.json')));
 assert.match((await support.advance(context,'Yes, please, thank you.','',desk)).reply,/shower is leaking.*correct/);
 const done=(await support.advance(context,"Yes, that's correct, thank you.",'',desk));assert.match(done.reply,/recorded.*happy/);
 assert.equal(JSON.parse(readFileSync(join(dir,'support-tickets.json')))[0].request,complaint);
 assert.equal((await support.advance(context,"Yes, I'm happy with that, thank you.",'',desk)).endConversation,true);
 const other={claimedName:'Other'};
 assert.match((await support.advance(other,'I am having problems with the hotel','',desk)).reply,/so sorry.*report/);
 assert.match((await support.advance(other,'No, thank you.','',desk)).reply,/not created/);
});

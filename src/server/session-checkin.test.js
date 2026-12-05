import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDesk } from './test-support.js';
import { advanceSessionCheckin as rawCheckin } from './session-checkin.js';
import { createReceptionDialogue } from './reception-dialogue.js';

// Existing flow checks answer the email step and choose Standard explicitly; dedicated tests below inspect those steps.
async function advanceSessionCheckin(context,text,document,desk) {
  let result = await rawCheckin(context,text,document,desk);
  for (let steps = 0; steps < 6; steps++) {
    if (result?.stage === 'email') result = await rawCheckin(context, /correct/.test(result.question) ? 'yes' : 'guest@example.com', null, desk);
    else if (result?.stage === 'email_code') result = await rawCheckin(context, desk.codes.lastCode(), null, desk);
    else if (result?.stage === 'room_class' && !/rooms available/.test(result.question)) result = await rawCheckin(context, 'Standard', null, desk);
    else break;
  }
  return result;
}

test('check-in asks for a spoken email and does not complete without a confirmed one', async () => {
  const desk = (await testDesk([])), context = {};
  await rawCheckin(context, 'check in', null, desk);
  await rawCheckin(context, 'AB7654321', { number: 'AB7654321', name: 'Alex Demo' }, desk);
  const named = await rawCheckin(context, 'yes', null, desk);
  assert.equal(named.stage, 'email'); assert.match(named.question, /email address/);
  const unclear = await rawCheckin(context, 'I do not know', null, desk);
  assert.equal(unclear.stage, 'email'); assert.ok(!unclear.completed);
  const readBack = await rawCheckin(context, 'a l e x dot demo at example dot com', null, desk);
  assert.equal(readBack.stage, 'email'); assert.match(readBack.question, /alex dot demo at example dot com/);
  assert.ok(!readBack.completed, 'read-back alone must not complete check-in');
  const redo = await rawCheckin(context, 'no', null, desk);
  assert.equal(redo.stage, 'email'); assert.match(redo.question, /email address/);
  await rawCheckin(context, 'alex dot demo at example dot com', null, desk);
  const confirmed = await rawCheckin(context, 'yes', null, desk);
  assert.equal(confirmed.stage, 'email_code'); assert.match(confirmed.question, /four-digit code/);
  const wrongCode = await rawCheckin(context, 'ZZZZ', null, desk);
  assert.equal(wrongCode.stage, 'email_code'); assert.ok(!wrongCode.completed);
  const roomStep = await rawCheckin(context, desk.codes.lastCode(), null, desk);
  assert.equal(roomStep.stage, 'room_class');
  const done = await rawCheckin(context, 'Standard', null, desk);
  assert.ok(done.completed.keycard);
  assert.equal(desk.guestSession(done.receiptToken).email, 'alex.demo@example.com');
});

test('ID-first checkin accepts spelled name, assigns room, recovers key and releases room', async () => {
  const desk = (await testDesk([])), context = {};
  assert.equal((await advanceSessionCheckin(context, 'check in', null, desk)).stage, 'passport');
  assert.equal((await advanceSessionCheckin(context, 'RRW112B', { number: 'RRW112B', name: 'Bass Praq' }, desk)).stage, 'full_name');
  assert.equal((await advanceSessionCheckin(context, 'no', null, desk)).stage, 'full_name');
  const result = (await advanceSessionCheckin(context, 'J O H N, S M I T H', null, desk));
  assert.ok(result.completed.keycard);
  const guest = desk.guestSession(result.receiptToken);
  assert.equal(guest.firstName, 'John'); assert.equal(guest.lastName, 'Smith');
  const replacement = (await desk.voiceAction(result.receiptToken, 'lockout'));
  assert.equal(replacement.body.keycard.roomNumber, guest.roomNumber);
  const dialogue = createReceptionDialogue(desk);
  const start = (await dialogue.advance('', 'I lost my keycard', 'en', 'test'));
  const identity = (await dialogue.advance(start.token, `${guest.roomNumber} SMITH`, 'en', 'test'));
  assert.equal(identity.stage, 'passport');
  const recovered = (await dialogue.advance(start.token, 'RRW112B', 'en', 'test'));
  assert.ok(recovered.completed.keycard);
  const out = (await desk.voiceAction(result.receiptToken, 'check_out'));
  assert.equal(desk.guestSession(out.body.receiptToken).status, 'checked_out');
  assert.equal((await desk.voiceAction(result.receiptToken, 'lockout')).status, 403);
  const next = (await desk.demoCheckin('ZZ1234567', 'Next Guest'));
  assert.equal(next.body.keycard.roomClass, 'standard');
});

test('matching ID name needs no spelling', async () => {
  const desk = (await testDesk([])), context = {};
  (await advanceSessionCheckin(context, 'check in', null, desk));
  (await advanceSessionCheckin(context, 'AB1234567', { number: 'AB1234567', name: 'Alex Demo' }, desk));
  assert.ok((await advanceSessionCheckin(context, 'My name is Alex Demo', null, desk)).completed);
});

test('the logged repeated spelling is stored and addressed as a natural name',async ()=>{
 const desk=(await testDesk([])), context={};
 (await advanceSessionCheckin(context,'Check in',null,desk));
 (await advanceSessionCheckin(context,'TESTNAME1',{number:'TESTNAME1',name:'Other Name'},desk));
 assert.equal((await advanceSessionCheckin(context,'no',null,desk)).stage,'full_name');
 const done=(await advanceSessionCheckin(context,'S-A-G-N-I-K Sagnik. D-A-S Das.',null,desk));
 assert.match(done.reply,/Welcome, Sagnik Das\./);
 const guest=desk.guestSession(done.receiptToken);assert.equal(guest.firstName,'Sagnik');assert.equal(guest.lastName,'Das');
});
test('already-spelled answers are accepted once, and separate name turns are combined',async ()=>{
 for(const separate of [false,true]) {
  const desk=(await testDesk([])),context={};
  (await advanceSessionCheckin(context,'Check in',null,desk));(await advanceSessionCheckin(context,'TESTNAME2',{number:'TESTNAME2',name:'Other Name'},desk));
  let answer;
  if(separate){const first=(await advanceSessionCheckin(context,'S-A-G-N-I-K Sagnik',null,desk));assert.equal(first.stage,'spelling');assert.match(first.question,/last name/);answer=(await advanceSessionCheckin(context,'D-A-S Das',null,desk));}
  else answer=(await advanceSessionCheckin(context,'My first name is S-A-G-N-I-K, Sagnik, and my last name is D-A-S, Das.',null,desk));
  assert.ok(answer.completed);assert.match(answer.reply,/Welcome, Sagnik Das\./);
 }
});

test('a readable ID name needs only confirmation and a clear correction needs no spelling',async ()=>{
 for(const answer of ['Yes, that is correct','No, my name is Ana Maria']){
  const desk=(await testDesk([])),context={};(await advanceSessionCheckin(context,'Check in',null,desk));
  const question=(await advanceSessionCheckin(context,'IDNAME123',{number:'IDNAME123',name:'Alex Demo'},desk));assert.match(question.question,/Alex Demo.*May I use that name/);
  const done=(await advanceSessionCheckin(context,answer,null,desk));assert.ok(done.completed);assert.match(done.reply,answer.startsWith('Yes')?/Welcome, Alex Demo/:/Welcome, Ana Maria/);
 }
});
test('missing OCR name asks once and accepts a clear full name',async ()=>{
 const desk=(await testDesk([])),context={};(await advanceSessionCheckin(context,'Check in',null,desk));
 assert.match((await advanceSessionCheckin(context,'IDNAME124',{number:'IDNAME124',name:''},desk)).question,/full name/);
 assert.ok((await advanceSessionCheckin(context,'My name is Ana Maria',null,desk)).completed);
});

test('spoken room class is respected and completion gives actual floor and elevator directions',async()=>{
 const desk=await testDesk([]),context={};
 await advanceSessionCheckin(context,'I want to check in to a suite',null,desk);
 await advanceSessionCheckin(context,'ROOMID123',{number:'ROOMID123',name:'Alex Smith'},desk);
 const result=await advanceSessionCheckin(context,'Yes',null,desk);
 const key=result.completed.keycard;
 assert.equal(key.roomClass,'suite');assert.equal(key.elevatorSide,'right');
 assert.match(result.reply,new RegExp(`floor ${key.floor}, then turn right`));
 assert.ok(!/demo|simulat/i.test(result.reply));assert.match(desk.context(result.receiptToken),new RegExp(`Own room: ${key.roomNumber}`));
});

test('a full class lets the guest choose another class without repeating ID and name',async()=>{
 const desk=await testDesk([]);
 for(let i=0;i<5;i++)assert.equal((await desk.demoCheckin('SUITEID'+i,'Suite Guest'+i,'','','suite')).status,200);
 const context={};await advanceSessionCheckin(context,'I want to check in to a suite',null,desk);
 await advanceSessionCheckin(context,'NEWGUEST123',{number:'NEWGUEST123',name:'Alex Smith'},desk);
 const full=await advanceSessionCheckin(context,'Yes',null,desk);assert.equal(full.stage,'room_class');
 const changed=await advanceSessionCheckin(context,'Deluxe please',null,desk);assert.equal(changed.completed.keycard.roomClass,'deluxe');
 assert.match(changed.reply,/Welcome, Alex Smith/);
});

test('check-in asks for a room class before assigning any room',async()=>{
 const desk=await testDesk([]),context={};
 await rawCheckin(context,'I want to check in',null,desk);
 await rawCheckin(context,'ASKCLASS123',{number:'ASKCLASS123',name:'Alex Smith'},desk);
 const emailStep=await rawCheckin(context,'Yes',null,desk);assert.equal(emailStep.stage,'email');
 await rawCheckin(context,'alex at example dot com',null,desk);
 const codeStep=await rawCheckin(context,'yes',null,desk);assert.equal(codeStep.stage,'email_code');const choice=await rawCheckin(context,desk.codes.lastCode(),null,desk);
 assert.equal(choice.stage,'room_class');assert.match(choice.question,/Which room.*Standard.*Deluxe.*Suite/);assert.equal(choice.completed,undefined);
 assert.equal((await desk.rooms({available:true})).length,25);
 const done=await rawCheckin(context,'Deluxe',null,desk);assert.equal(done.completed.keycard.roomClass,'deluxe');
});

test('a matching stored passport identifies the customer and asks only for their room choice',async()=>{
 const guest={guest_id:'KNOWN',first_name:'Known',last_name:'Customer',passport_number:'KNOWNID123',email:'known@example.invalid',room_number:'401',booking_reference:'AURI-KNOWN',status:'reserved',synthetic:'true'};
 const desk=await testDesk([guest]),context={};await rawCheckin(context,'Check in',null,desk);
 const emailStep=await rawCheckin(context,'KNOWNID123',{number:'KNOWNID123',name:'Incorrect OCR'},desk);
 assert.equal(emailStep.stage,'email');assert.match(emailStep.question,/known at example dot invalid on file/);assert.ok(!/spell|full name|May I use/.test(emailStep.question));
 const identified=await rawCheckin(context,'yes',null,desk);
 assert.equal(identified.stage,'room_class');assert.match(identified.question,/Known Customer/);
 const done=await rawCheckin(context,'Suite',null,desk);assert.equal(done.completed.keycard.roomClass,'suite');
 const saved=desk.guestSession(done.receiptToken);assert.equal(saved.email,guest.email);assert.equal(saved.firstName,'Known');
});

test('typed corrections work at the ID name confirmation and at the email read-back', async () => {
  const desk = await testDesk([]), context = {};
  await rawCheckin(context, 'check in', null, desk);
  await rawCheckin(context, 'TYPED123', { number: 'TYPED123', name: 'Alex Demo' }, desk);
  const typedName = await rawCheckin(context, 'Alexander Demo', null, desk);
  assert.equal(typedName.stage, 'email'); assert.match(typedName.question, /email address/);
  await rawCheckin(context, 'alex at example dot com', null, desk);
  const corrected = await rawCheckin(context, 'alexander.demo@example.com', null, desk);
  assert.equal(corrected.stage, 'email'); assert.match(corrected.question, /alexander dot demo at example dot com/);
  const confirmed = await rawCheckin(context, 'yes', null, desk);
  assert.equal(confirmed.stage, 'email_code');
});

test('read-backs carry the spoken address or ID name so the typed box can be prefilled', async () => {
  const desk = await testDesk([]), context = {};
  await rawCheckin(context, 'check in', null, desk);
  const idName = await rawCheckin(context, 'PREFILL1', { number: 'PREFILL1', name: 'Alex Demo' }, desk);
  assert.equal(idName.prefill, 'Alex Demo');
  await rawCheckin(context, 'yes', null, desk);
  const readBack = await rawCheckin(context, 'alex at example dot com', null, desk);
  assert.equal(readBack.prefill, 'alex@example.com');
  assert.equal((await rawCheckin(context, 'no', null, desk)).prefill, '');
});
test('room class accepts spoken variants of suite and keeps standard and deluxe', async () => {
  const { requestedRoomClass } = await import('./room-layout.js');
  for (const text of ['a sweet please', 'I would like a suit', 'the Sweat room', 'Suite']) assert.equal(requestedRoomClass(text), 'suite', text);
  assert.equal(requestedRoomClass('sweet, standard please'), 'standard');
  assert.equal(requestedRoomClass('de lux'), 'deluxe');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk } from './front-desk.js';
import { advanceSessionCheckin } from './session-checkin.js';
import { createReceptionDialogue } from './reception-dialogue.js';

test('ID-first checkin accepts spelled name, assigns room, recovers key and releases room', () => {
  const desk = createFrontDesk([]), context = {};
  assert.equal(advanceSessionCheckin(context, 'check in', null, desk).stage, 'passport');
  assert.equal(advanceSessionCheckin(context, 'RRW112B', { number: 'RRW112B', name: 'Bass Praq' }, desk).stage, 'full_name');
  assert.equal(advanceSessionCheckin(context, 'no', null, desk).stage, 'full_name');
  const result = advanceSessionCheckin(context, 'J O H N, S M I T H', null, desk);
  assert.ok(result.completed.keycard);
  const guest = desk.guestSession(result.receiptToken);
  assert.equal(guest.firstName, 'John'); assert.equal(guest.lastName, 'Smith');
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

test('the logged repeated spelling is stored and addressed as a natural name',()=>{
 const desk=createFrontDesk([]), context={};
 advanceSessionCheckin(context,'Check in',null,desk);
 advanceSessionCheckin(context,'TESTNAME1',{number:'TESTNAME1',name:'Other Name'},desk);
 assert.equal(advanceSessionCheckin(context,'no',null,desk).stage,'full_name');
 const done=advanceSessionCheckin(context,'S-A-G-N-I-K Sagnik. D-A-S Das.',null,desk);
 assert.match(done.reply,/Welcome, Sagnik Das\./);
 const guest=desk.guestSession(done.receiptToken);assert.equal(guest.firstName,'Sagnik');assert.equal(guest.lastName,'Das');
});
test('already-spelled answers are accepted once, and separate name turns are combined',()=>{
 for(const separate of [false,true]) {
  const desk=createFrontDesk([]),context={};
  advanceSessionCheckin(context,'Check in',null,desk);advanceSessionCheckin(context,'TESTNAME2',{number:'TESTNAME2',name:'Other Name'},desk);
  let answer;
  if(separate){const first=advanceSessionCheckin(context,'S-A-G-N-I-K Sagnik',null,desk);assert.equal(first.stage,'spelling');assert.match(first.question,/last name/);answer=advanceSessionCheckin(context,'D-A-S Das',null,desk);}
  else answer=advanceSessionCheckin(context,'My first name is S-A-G-N-I-K, Sagnik, and my last name is D-A-S, Das.',null,desk);
  assert.ok(answer.completed);assert.match(answer.reply,/Welcome, Sagnik Das\./);
 }
});

test('a readable ID name needs only confirmation and a clear correction needs no spelling',()=>{
 for(const answer of ['Yes, that is correct','No, my name is Ana Maria']){
  const desk=createFrontDesk([]),context={};advanceSessionCheckin(context,'Check in',null,desk);
  const question=advanceSessionCheckin(context,'IDNAME123',{number:'IDNAME123',name:'Alex Demo'},desk);assert.match(question.question,/Alex Demo.*May I use that name/);
  const done=advanceSessionCheckin(context,answer,null,desk);assert.ok(done.completed);assert.match(done.reply,answer.startsWith('Yes')?/Welcome, Alex Demo/:/Welcome, Ana Maria/);
 }
});
test('missing OCR name asks once and accepts a clear full name',()=>{
 const desk=createFrontDesk([]),context={};advanceSessionCheckin(context,'Check in',null,desk);
 assert.match(advanceSessionCheckin(context,'IDNAME124',{number:'IDNAME124',name:''},desk).question,/full name/);
 assert.ok(advanceSessionCheckin(context,'My name is Ana Maria',null,desk).completed);
});

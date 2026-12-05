import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
const start = async () => createReceptionDialogue((await createFrontDesk()));
const advance = async (d, token, text) => (await d.advance(token, text, 'auto', 'test-client'));
test('room and surname, passport, then card authenticate in strict order', async () => {
  const d = (await start()), first = (await advance(d, '', 'I forgot my keycard.')); const token = first.token;
  assert.match(first.question, /room number and last name/); assert.equal(first.stage, 'identity');
  const identity = (await advance(d, token, 'My room is one zero one and my last name is Everly.')); assert.match(identity.question, /passport/); assert.equal(identity.completed, undefined); assert.equal(identity.stage, 'passport');
  const passport = (await advance(d, token, 'B B five six two three seven five six')); assert.match(passport.question, /last four/); assert.equal(passport.stage, 'card');
  const result = (await advance(d, token, 'zero zero zero seven')); assert.equal(result.completed.keycard.roomNumber, '101'); assert.match(result.reply, /authenticated/);
});
test('wrong room and surname stop immediately, without asking for passport or card', async () => {
  const d = (await start()), token = (await advance(d, '', 'I lost my keycard.')).token;
  const result = (await advance(d, token, 'Room 999, last name Everly')); assert.match(result.reply, /not authorized/); assert.equal(result.question, undefined); assert.equal(result.completed, undefined);
  assert.equal((await advance(d, token, 'BB5623756')).completed, undefined);
});
test('wrong surname for a valid room is denied immediately', async () => {
  const d = (await start()), token = (await advance(d, '', 'I lost my keycard.')).token;
  assert.match((await advance(d, token, 'Room 101, last name Wrong')).reply, /not authorized/);
});
test('incorrect passport stops before requesting card digits', async () => {
  const d = (await start()), token = (await advance(d, '', 'I lost my keycard.')).token;
  (await advance(d, token, '101 Everly'));
  const result = (await advance(d, token, 'VF3837241')); assert.match(result.reply, /not authorized/); assert.equal(result.question, undefined); assert.equal(result.completed, undefined);
});
test('wrong card suffix denies the keycard after successful earlier checks', async () => {
  const d = (await start()), token = (await advance(d, '', 'I lost my keycard.')).token;
  (await advance(d, token, '101 Everly')); (await advance(d, token, 'BB5623756'));
  const result = (await advance(d, token, '9999')); assert.match(result.reply, /not authorized/); assert.equal(result.completed, undefined);
});
test('missing surname prompts only for surname and never asks for passport early', async () => {
  const d = (await start()), token = (await advance(d, '', 'I lost my keycard.')).token;
  assert.match((await advance(d, token, '101')).question, /last name/);
  assert.match((await advance(d, token, 'Everly')).question, /passport/);
});
test('introductory surname is retained, cancellation and expired sessions never authenticate', async () => {
  let time = 0; const d = createReceptionDialogue((await createFrontDesk()), () => time);
  const first = (await advance(d, '', "Hi, I'm Avery Everly, and I forgot my keycard.")); assert.match(first.question, /room number/);
  const cancel = (await advance(d, first.token, 'cancel')); assert.match(cancel.reply, /no keycard/);
  const token = (await advance(d, '', 'I lost my keycard.')).token; time = 600001;
  assert.match((await advance(d, token, '101 Everly')).reply, /expired/);
});

test('verified guest is remembered; repeat key asks why and then requires fresh verification', async () => {
  const d = (await start()), token = (await advance(d, '', 'I forgot my keycard.')).token;
  (await advance(d, token, '101 Everly')); (await advance(d, token, readDemoGuests()[0].passport_number));
  const authenticated = (await advance(d, token, '0007')); assert.ok(authenticated.completed);
  const local = (await advance(d, token, 'Where is the Minster?')); assert.equal(local.receiptToken, authenticated.receiptToken);
  const again = (await advance(d, token, 'Can I have another keycard?')); assert.match(again.reply, /what happened/); assert.equal(again.completed, undefined);
  const reason = (await advance(d, token, 'I lost it.')); assert.match(reason.question, /room number and last name/); assert.equal(reason.completed, undefined); assert.notEqual(reason.token, token);
});
test('an explicit changed identity clears the remembered guest and starts fresh verification', async () => {
  const d = (await start()), token = (await advance(d, '', 'I forgot my keycard.')).token;
  (await advance(d, token, '101 Everly')); (await advance(d, token, readDemoGuests()[0].passport_number)); (await advance(d, token, '0007'));
  const changed = (await advance(d, token, 'My last name is SomeoneElse.')); assert.ok(changed.question); assert.notEqual(changed.token, token); assert.equal(changed.receiptToken, undefined);
});

test('a checked-out remembered guest cannot receive another card', async () => {
  const desk = (await createFrontDesk()); const d = createReceptionDialogue(desk); const guest = readDemoGuests()[0];
  const token = (await advance(d, '', 'I forgot my keycard.')).token;
  (await advance(d, token, '101 Everly')); (await advance(d, token, guest.passport_number)); (await advance(d, token, '0007'));
  const proof = desk.verify({ action: 'check_out', roomNumber: '101', lastName: 'Everly', passportNumber: guest.passport_number, cardLast4: '0007' }, 'checkout').body.verificationToken;
  (await desk.complete({ action: 'check_out', verificationToken: proof }));
  const again = (await advance(d, token, 'Please give me another keycard.')); assert.match(again.reply, /already checked out/); assert.equal(again.completed, undefined);
});
test('French and Italian focus languages keep verification questions in that language', async () => {
  const french = (await (await start()).advance('', 'J’ai perdu ma carte de chambre.', 'fr', 'test')); assert.match(french.question, /chambre/); assert.equal(french.replyLanguage, 'fr');
  const italian = (await (await start()).advance('', 'Ho perso la chiave.', 'it', 'test')); assert.match(italian.question, /camera/); assert.equal(italian.replyLanguage, 'it');
});

test('an expired session does not block ordinary questions, but late verification answers still get the notice', async () => {
  let time = 0; const d = createReceptionDialogue((await createFrontDesk()), () => time);
  const token = (await advance(d, '', 'I lost my keycard.')).token; time = 600001;
  assert.equal(await advance(d, token, 'Where is the Basel Minster?'), null);
  const late = await advance(d, token, '101 Everly');
  assert.match(late.reply, /expired/);
});

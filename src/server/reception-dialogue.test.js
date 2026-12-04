import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
const start = () => createReceptionDialogue(createFrontDesk());
const advance = (d, token, text) => d.advance(token, text, 'auto', 'test-client');
test('room and surname, passport, then card authenticate in strict order', () => {
  const d = start(), first = advance(d, '', 'I forgot my keycard.'); const token = first.token;
  assert.match(first.question, /room number and last name/); assert.equal(first.stage, 'identity');
  const identity = advance(d, token, 'My room is one zero one and my last name is Everly.'); assert.match(identity.question, /passport/); assert.equal(identity.completed, undefined); assert.equal(identity.stage, 'passport');
  const passport = advance(d, token, 'B B five six two three seven five six'); assert.match(passport.question, /last four/); assert.equal(passport.stage, 'card');
  const result = advance(d, token, 'zero zero zero seven'); assert.equal(result.completed.keycard.roomNumber, '101'); assert.match(result.reply, /authenticated/);
});
test('wrong room and surname stop immediately, without asking for passport or card', () => {
  const d = start(), token = advance(d, '', 'I lost my keycard.').token;
  const result = advance(d, token, 'Room 999, last name Everly'); assert.match(result.reply, /not authorized/); assert.equal(result.question, undefined); assert.equal(result.completed, undefined);
  assert.equal(advance(d, token, 'BB5623756').completed, undefined);
});
test('wrong surname for a valid room is denied immediately', () => {
  const d = start(), token = advance(d, '', 'I lost my keycard.').token;
  assert.match(advance(d, token, 'Room 101, last name Wrong').reply, /not authorized/);
});
test('incorrect passport stops before requesting card digits', () => {
  const d = start(), token = advance(d, '', 'I lost my keycard.').token;
  advance(d, token, '101 Everly');
  const result = advance(d, token, 'VF3837241'); assert.match(result.reply, /not authorized/); assert.equal(result.question, undefined); assert.equal(result.completed, undefined);
});
test('wrong card suffix denies the keycard after successful earlier checks', () => {
  const d = start(), token = advance(d, '', 'I lost my keycard.').token;
  advance(d, token, '101 Everly'); advance(d, token, 'BB5623756');
  const result = advance(d, token, '9999'); assert.match(result.reply, /not authorized/); assert.equal(result.completed, undefined);
});
test('missing surname prompts only for surname and never asks for passport early', () => {
  const d = start(), token = advance(d, '', 'I lost my keycard.').token;
  assert.match(advance(d, token, '101').question, /last name/);
  assert.match(advance(d, token, 'Everly').question, /passport/);
});
test('introductory surname is retained, cancellation and expired sessions never authenticate', () => {
  let time = 0; const d = createReceptionDialogue(createFrontDesk(), () => time);
  const first = advance(d, '', "Hi, I'm Avery Everly, and I forgot my keycard."); assert.match(first.question, /room number/);
  const cancel = advance(d, first.token, 'cancel'); assert.match(cancel.reply, /no keycard/);
  const token = advance(d, '', 'I lost my keycard.').token; time = 600001;
  assert.match(advance(d, token, '101 Everly').reply, /expired/);
});

test('verified guest is remembered; repeat key asks why and then requires fresh verification', () => {
  const d = start(), token = advance(d, '', 'I forgot my keycard.').token;
  advance(d, token, '101 Everly'); advance(d, token, readDemoGuests()[0].passport_number);
  const authenticated = advance(d, token, '0007'); assert.ok(authenticated.completed);
  const local = advance(d, token, 'Where is the Minster?'); assert.equal(local.receiptToken, authenticated.receiptToken);
  const again = advance(d, token, 'Can I have another keycard?'); assert.match(again.reply, /what happened/); assert.equal(again.completed, undefined);
  const reason = advance(d, token, 'I lost it.'); assert.match(reason.question, /room number and last name/); assert.equal(reason.completed, undefined); assert.notEqual(reason.token, token);
});
test('an explicit changed identity clears the remembered guest and starts fresh verification', () => {
  const d = start(), token = advance(d, '', 'I forgot my keycard.').token;
  advance(d, token, '101 Everly'); advance(d, token, readDemoGuests()[0].passport_number); advance(d, token, '0007');
  const changed = advance(d, token, 'My last name is SomeoneElse.'); assert.ok(changed.question); assert.notEqual(changed.token, token); assert.equal(changed.receiptToken, undefined);
});

test('a checked-out remembered guest cannot receive another card', () => {
  const desk = createFrontDesk(); const d = createReceptionDialogue(desk); const guest = readDemoGuests()[0];
  const token = advance(d, '', 'I forgot my keycard.').token;
  advance(d, token, '101 Everly'); advance(d, token, guest.passport_number); advance(d, token, '0007');
  const proof = desk.verify({ action: 'check_out', roomNumber: '101', lastName: 'Everly', passportNumber: guest.passport_number, cardLast4: '0007' }, 'checkout').body.verificationToken;
  desk.complete({ action: 'check_out', verificationToken: proof });
  const again = advance(d, token, 'Please give me another keycard.'); assert.match(again.reply, /already checked out/); assert.equal(again.completed, undefined);
});
test('French and Italian focus languages keep verification questions in that language', () => {
  const french = start().advance('', 'J’ai perdu ma carte de chambre.', 'fr', 'test'); assert.match(french.question, /chambre/); assert.equal(french.replyLanguage, 'fr');
  const italian = start().advance('', 'Ho perso la chiave.', 'it', 'test'); assert.match(italian.question, /camera/); assert.equal(italian.replyLanguage, 'it');
});

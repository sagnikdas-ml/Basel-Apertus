import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passportCandidate, readIdentity, mrzCheckDigit } from './passport.ts';

test('extracts a synthetic passport but refuses ambiguous candidates', () => {
  assert.equal(passportCandidate('DEMO ONLY\nPassport number: ZZ1234567'), 'ZZ1234567');
  assert.equal(passportCandidate('ZZ1234567 XX7654321'), '');
  assert.equal(passportCandidate('Unreadable passport'), '');
});
test('extracts the document number from a TD3 passport MRZ', () => {
  assert.equal(passportCandidate('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10'), 'L898902C3');
});


test('recognizes the attached Swiss specimen layout without a passport-only regex', () => {
  const result = readIdentity('SCHWEIZ SUISSE SVIZZERA SVIZRA SWITZERLAND\nIDENTITY CARD\nRRW112B\nName Surname\nPRAQ\n01.01.1996\n16 09 2034');
  assert.equal(result.number, 'RRW112B');
  assert.equal(result.source, 'swiss-id');
  assert.equal(result.numberChecksum, null);
  assert.equal(readIdentity('SWITZERLAND 01.01.1996 16 09 2034'), null);
  assert.equal(readIdentity('SWITZERLAND RRW112B ABC1234'), null);
});

test('supports TD1 IDs, TD2 cards and reports a failed document-number checksum', () => {
  const number = 'D23145890';
  const first = 'I<UTO' + number + mrzCheckDigit(number) + '<'.repeat(15);
  assert.equal(first.length, 30);
  assert.equal(readIdentity(first).number, number);
  assert.equal(readIdentity(first).numberChecksum, true);
  const second = number + mrzCheckDigit(number) + 'UTO7408122F1204159' + '<'.repeat(8);
  assert.equal(second.length, 36);
  assert.equal(readIdentity(second).number, number);
  assert.equal(readIdentity(second).numberChecksum, true);
  const wrong = 'L898902C30UTO7408122F1204159ZE184226B<<<<<10';
  assert.equal(readIdentity(wrong).numberChecksum, false);
  assert.equal(readIdentity('L898902C36UT07408122F1204159ZE184226B<<<<<10').number, 'L898902C3');
});

test('uses labelled general passport numbers and refuses ambiguous labels', () => {
  assert.equal(passportCandidate('Passport No.: A12345678'), 'A12345678');
  assert.equal(passportCandidate('Passport number: 123456789'), '123456789');
  assert.equal(passportCandidate('Passport No: A12345678\nDocument number: B98765432'), '');
  assert.equal(passportCandidate('1996 2034 NAME NATIONALITY SWITZERLAND'), '');
});

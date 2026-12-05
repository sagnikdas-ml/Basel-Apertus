import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenEmail, spokenForm } from './spoken-email.js';

test('spoken and transcribed addresses become one normalized email', () => {
  assert.equal(spokenEmail('s a g n i k dot das at gmail dot com'), 'sagnik.das@gmail.com');
  assert.equal(spokenEmail('My email is sagnik.das@gmail.com.'), 'sagnik.das@gmail.com');
  assert.equal(spokenEmail('it is anna underscore b at hotel dash basel dot ch'), 'anna_b@hotel-basel.ch');
  assert.equal(spokenEmail('Ana Lopez at example point org'), 'analopez@example.org');
});

test('answers without a valid address produce no email', () => {
  assert.equal(spokenEmail('I do not know'), '');
  assert.equal(spokenEmail('sagnik at gmail'), '');
  assert.equal(spokenEmail('why do you need it?'), '');
});

test('read-back form speaks the symbols', () => {
  assert.equal(spokenForm('sagnik.das@gmail.com'), 'sagnik dot das at gmail dot com');
});

test('spelled letters with separators, commas and filler words become one address', () => {
  assert.equal(spokenEmail('P-R-A-B-I-N, Sharma, S-H-A-R-M-A, Poudel, P-O-U-D-E-L, @gmail.com altogether.'), 'prabinsharmapoudel@gmail.com');
  assert.equal(spokenEmail('Um, it is p dash r dash a at gmail dot com'), 'p-r-a@gmail.com');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomDirectionAnswer, HOTEL_ROOMS } from './room-layout.js';

test('room directions give floor and side from the public layout', () => {
  assert.equal(HOTEL_ROOMS.length, 25);
  assert.match(roomDirectionAnswer('Which floor is room 305 and which way do I turn?'), /floor 3, then turn right; room 305/);
  assert.match(roomDirectionAnswer('Where is room 102?'), /floor 1, then turn left; room 102/);
  assert.match(roomDirectionAnswer('Where is room 999?'), /not one of our rooms/);
});

test('room directions ignore booking, key and plain conversation', () => {
  assert.equal(roomDirectionAnswer('I would like to book room 305'), '');
  assert.equal(roomDirectionAnswer('My card for room 305 is lost, where do I go?'), '');
  assert.equal(roomDirectionAnswer('Where is the Minster?'), '');
});

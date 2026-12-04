import { test } from 'node:test';
import assert from 'node:assert/strict';
import { establishName } from './introduction.js';
test('new speakers establish name before task checks without borrowing the previous name', () => {
 const a = {channel:0}, b = {channel:1};
 assert.equal(establishName(a,'I need a room','check_in').reception.stage,'introduction');
 assert.equal(a.checkin,undefined);
 assert.equal(establishName(a,'Ana Maria','').taskText,'I would like to check in');
 assert.equal(a.claimedName,'Ana Maria');
 assert.equal(b.claimedName,undefined);
 assert.equal(establishName(b,'Hello','').reception.stage,'introduction');
 assert.match(establishName(b,'My name is Bob','').reception.reply,/Bob.*help/);
 assert.equal(establishName(a,'I lost my key','lockout'),null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { establishName } from './introduction.js';
import { hotelGreeting } from '../shared/hotel.ts';
test('neutral greetings do not require or assign a guest name',()=>{
 const context={channel:0};
 assert.equal(establishName(context,'Hello',''),null);
 assert.equal(establishName(context,'What time is breakfast?',''),null);
 assert.equal(context.awaitingName,undefined);assert.equal(context.claimedName,undefined);
 for(const language of ['en','de','fr','it'])assert.ok(!/name|heißen|appelez|chiama/i.test(hotelGreeting(language)));
});
test('optional introductions are remembered without assigning a voice name before a task',()=>{
 const context={channel:0};assert.match(establishName(context,'My name is Ana Maria','').reception.reply,/Ana Maria/);
 assert.equal(context.claimedName,undefined);assert.equal(context.offeredName,'Ana Maria');
 assert.match(establishName(context,'Check out','check_out').taskText,/check out.*last name Maria/);assert.equal(context.claimedName,'Ana Maria');
});
test('check-in uses the ID while unknown checkout guests receive a polite task-specific name question',()=>{
 const a={channel:0},b={channel:1};assert.equal(establishName(a,'I need a room','check_in'),null);assert.equal(a.claimedName,undefined);
 const next=establishName(b,'I want to check out','check_out');assert.equal(next.reception.stage,'introduction');assert.match(next.reception.question,/full name on your booking/);assert.ok(!next.reception.question.includes('recognize'));
 assert.match(establishName(b,'Bob Guest','').taskText,/check out.*last name Guest/);assert.equal(b.claimedName,'Bob Guest');assert.equal(a.claimedName,undefined);
 assert.equal(establishName({channel:0,voiceAuthenticated:true},'I lost my key','lockout'),null);
});

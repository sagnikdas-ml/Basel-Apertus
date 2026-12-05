import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explicitTaskSwitch, cancelRequest, flowAside, isOtpConversationControl } from '../shared/dialogue.ts';
import { receptionIntent } from './reception-prompts.js';
import { flowControl } from './flow-policy.js';

test('explicit changes of mind override a negated or cancelled old task', () => {
 for (const text of ["I don't want to check in anymore, I want to check out", 'Cancel check-in and check out instead', 'I would like to check out instead of checking in', 'Actually, could we switch to checkout please?']) {
  assert.equal(explicitTaskSwitch(text),'check_out',text); assert.equal(receptionIntent(text),'check_out',text);
 }
 assert.equal(receptionIntent('Change my request to replace my lost card'),'lockout');
 for (const text of ['What if I check out?', "Don't check me out", 'My friend wants to check in', 'He said "check out"']) assert.equal(receptionIntent(text),'',text);
});
test('cancellation and side questions are independent of credential stages', () => {
 for(const text of ['I would like to cancel my request, please', "Actually I'll check in later", "I don't want to check in anymore", 'Never mind, thank you']) assert.equal(cancelRequest(text),true,text);
 assert.equal(cancelRequest('Cancel my booking'),false);
 const context={verifying:true,activeAction:'check_in',stage:'full_name'};
 for(const text of ['hello','thank you','yes','no']) assert.equal(flowControl(context,text,'').kind,'social');
 assert.equal(flowAside('Why do you need my passport?'),'explain');
 assert.equal(flowAside("I can't find my passport"),'missing');
 assert.equal(flowControl(context,'Can we check out instead?','check_out').kind,'switch');
 assert.equal(flowControl(context,'Call me Ana please','').kind,'name');
 for(const text of ['Please cancel','What time is breakfast?','I want to check in instead']) assert.equal(isOtpConversationControl(text),true);
 for (const text of ['My code is one two three four five six', '123456?', '1 2 3 4 5 6.']) assert.equal(isOtpConversationControl(text),false);
});

test('lost-card paraphrases select card recovery instead of remaining in check-in',()=>{
 const context={checkin:{stage:'full_name'},activeAction:'check_in',verifying:true,stage:'full_name'};
 for(const text of ["I can't find my room card",'My card went missing','My card is lost']){const action=receptionIntent(text);assert.equal(action,'lockout');assert.equal(flowControl(context,text,action).kind,'switch');}
});

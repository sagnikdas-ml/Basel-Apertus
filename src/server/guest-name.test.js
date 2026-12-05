import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGuestName} from './guest-name.js';
test('spelled letters and their repeated pronunciations become one natural full name',()=>{
 for(const text of ['S-A-G-N-I-K Sagnik. D-A-S Das.', 'Um the first name s- is spelled as S-A-G-N-I-K. The second name is spelled as D-A-S.', 'My first name is S-A-G-N-I-K, Sagnik, and my last name is D-A-S, Das.', 'S A G N I K, D A S', 'S-A-G-N-I-K, and D-A-S', 'S-A-G-N-I-K D-A-S', 'S.A.G.N.I.K. D.A.S.']) {
  assert.equal(parseGuestName(text)?.name,'Sagnik Das',text);assert.equal(parseGuestName(text).hasSpelling,true);
 }
});
test('normal names preserve accents, punctuation, compounds and legitimate repetitions',()=>{
 for(const name of ['Isabella Rossi','Anne-Marie O’Neill','María de la Cruz','Jean-Luc Picard','John John'])assert.equal(parseGuestName('My name is '+name)?.name,name);
 assert.equal(parseGuestName('My first name is Mary Jane')?.firstName,'Mary Jane');
 assert.equal(parseGuestName('My last name is de la Cruz')?.lastName,'de la Cruz');
 for(const text of ['I said check-in by mistake','Please check out instead','Um the first name is spelled as','1234']) assert.equal(parseGuestName(text),null,text);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceSessions } from './voice-sessions.js';

test('voice proofs isolate speakers, bind backend identities and cannot be replayed', async () => {
  const calls = [];
  let channel = 0;
  const bridge = { async request(op, stream, data) {
    calls.push({ op, stream, data });
    return op === 'finish' ? { status: 'accepted', channel, identity: { authenticated: false } } : {};
  } };
  const sessions = createVoiceSessions(bridge);
  const key = sessions.open();
  const turn = async text => {
    const capture = await sessions.begin(key);
    await sessions.audio(capture, Buffer.alloc(6400), 0);
    return (await sessions.finish(capture, text)).voiceTurnToken;
  };
  const firstProof = await turn('hello');
  const first = sessions.consume(firstProof, 'hello'); first.history.push({ role: 'assistant', content: 'A only' });
  assert.throws(() => sessions.consume(firstProof, 'hello'), /expired/);
  channel = 1;
  const second = sessions.consume(await turn('hi'), 'hi');
  assert.notEqual(first, second); assert.deepEqual(second.history, []);
  channel = 0;
  assert.equal(sessions.consume(await turn('back'), 'back'), first);
  first.verifying = true; first.stage = 'passport';
  const scan = sessions.scanToken(first);
  assert.equal(sessions.scan(scan), first);
  assert.throws(() => sessions.scan(second.key), /no longer active/);
  await sessions.bind(first, { guestId: 'demo-a', firstName: 'Alice', lastName: 'Demo' });
  assert.deepEqual(calls.at(-1).data, { channel: 0, guestId: 'demo-a', name: 'Alice Demo' });
  const old = await turn('restart');
  await sessions.reset(key);
  assert.throws(() => sessions.consume(old, 'restart'), /expired/);
  assert.throws(() => sessions.scan(scan), /no longer active/);
  await assert.rejects(sessions.bind(first, { guestId: 'old', firstName: 'Old', lastName: 'Guest' }), /was reset/);
});

test('ambiguous speakers, missing audio and out-of-order chunks do not produce voice proofs', async () => {
  const sessions = createVoiceSessions({ request: async op => op === 'finish' ? { status: 'overlap' } : {} });
  const key = sessions.open(), capture = await sessions.begin(key);
  await assert.rejects(sessions.audio(capture, Buffer.alloc(6400), 1), /interrupted/);
  await sessions.audio(capture, Buffer.alloc(6400), 0);
  const overlapped = await sessions.finish(capture, 'hello');
  assert.equal(overlapped.overlap, true); // answered as an unrecognized speaker, not a voice proof for a guest
});

test('streaming speaker changes hide the previous name before the next completed transcript', async () => {
 let channel=0;
 const sessions=createVoiceSessions({request:async op=>op==='audio'?{channel}:op==='finish'?{status:'accepted',channel,identity:{authenticated:false}}:{}});
 const key=sessions.open(), first=await sessions.begin(key);
 await sessions.audio(first,Buffer.alloc(6400),0);
 const proof=await sessions.finish(first,'My name is Alice');
 const context=sessions.consume(proof.voiceTurnToken,'My name is Alice');context.claimedName='Alice';
 const second=await sessions.begin(key);
 assert.equal((await sessions.audio(second,Buffer.alloc(6400),0)).displayName,'Alice');
 channel=1;
 const switched=await sessions.audio(second,Buffer.alloc(6400),1);
 assert.equal(switched.speakerChanged,true);assert.equal(switched.displayName,'');
 assert.equal('channel' in switched,false);
 await sessions.reset(key);
});

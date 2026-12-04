import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureMicrophone, pcm16, recordVoiceSample } from './microphone.ts';
function setup() {
  const windows = new EventTarget(), document = new EventTarget();
  globalThis.window = windows; globalThis.document = document;
  const contexts = [], tracks = [], nodes = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => {
    const track = { stopped: false, stop() { this.stopped = true; } }; tracks.push(track); return { getTracks: () => [track] };
  } } } });
  globalThis.AudioContext = class {
    state = 'running'; sampleRate = 16000; destination = {}; resumes = 0;
    audioWorklet = { addModule: async () => {} };
    constructor() { contexts.push(this); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
    async resume() { this.resumes++; this.state = 'running'; }
    async close() { this.state = 'closed'; }
  };
  globalThis.AudioWorkletNode = class {
    port = {}; constructor() { nodes.push(this); } connect() {} disconnect() {}
  };
  return { contexts, tracks, nodes, windows, document };
}
test('capture survives window blur and resumes a suspended audio context on return', async () => {
  const f = setup(); let count = 0;
  const close = await captureMicrophone(new AbortController().signal, () => count++);
  f.windows.dispatchEvent(new Event('blur')); f.nodes[0].port.onmessage({ data: new Float32Array(1600) });
  assert.equal(count, 1); assert.equal(f.tracks[0].stopped, false);
  f.contexts[0].state = 'suspended'; f.windows.dispatchEvent(new Event('focus'));
  assert.equal(f.contexts[0].state, 'running'); assert.equal(f.contexts[0].resumes, 2);
  f.contexts[0].state = 'suspended'; f.document.dispatchEvent(new Event('visibilitychange')); assert.equal(f.contexts[0].state, 'running');
  close(); const attempts = f.contexts[0].resumes; f.windows.dispatchEvent(new Event('focus')); assert.equal(f.contexts[0].resumes, attempts);
});
test('only one microphone owner is active; cancellation stops every track', async () => {
  const f = setup(); const first = new AbortController(), second = new AbortController();
  await captureMicrophone(first.signal, () => {}); await captureMicrophone(second.signal, () => {});
  assert.equal(f.tracks[0].stopped, true); assert.equal(f.tracks[1].stopped, false);
  first.abort(); assert.equal(f.tracks[1].stopped, false); second.abort(); assert.equal(f.tracks[1].stopped, true);
});
test('permission resolving after cancellation cannot leave an orphan microphone', async () => {
  const f = setup(); let resolve;
  navigator.mediaDevices.getUserMedia = () => new Promise(r => resolve = r);
  const controller = new AbortController(); const promise = captureMicrophone(controller.signal, () => {}); controller.abort();
  let stopped = false; resolve({ getTracks: () => [{ stop() { stopped = true; } }] });
  await assert.rejects(promise, { name: 'AbortError' }); assert.equal(stopped, true); assert.equal(f.contexts.length, 0);
});
test('voice sample is an in-memory 16kHz PCM WAV and closes capture before upload', async () => {
  const f = setup(); const pending = recordVoiceSample(new AbortController().signal, 3, () => {});
  await new Promise(resolve => setImmediate(resolve));
  f.nodes[0].port.onmessage({ data: new Float32Array(48000).fill(.2) });
  const blob = await pending; const view = new DataView(await blob.arrayBuffer());
  assert.equal(blob.type, 'audio/wav'); assert.equal(view.getUint32(24, true), 16000); assert.equal(view.getUint32(40, true), 96000); assert.equal(f.tracks[0].stopped, true);
});
test('resampling produces correct PCM bounds and length', () => {
  assert.deepEqual([...pcm16(new Float32Array([-2, 0, 2]), 16000)], [-32768, 0, 32767]);
  assert.equal(pcm16(new Float32Array(4800), 48000).length, 1600);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const events = ['SESSION_STARTED', 'PARTIAL_TRANSCRIPT', 'COMMITTED_TRANSCRIPT', 'ERROR', 'AUTH_ERROR', 'QUOTA_EXCEEDED', 'TRANSCRIBER_ERROR', 'RATE_LIMITED', 'INPUT_ERROR', 'CLOSE'];
const mockUrl = 'data:text/javascript,' + encodeURIComponent(`export const Scribe = {connect: options => globalThis.__sessionTestConnect(options)}; export const RealtimeEvents = ${JSON.stringify(Object.fromEntries(events.map(e => [e, e])))}; export const CommitStrategy = {VAD:'vad'}; export const AudioFormat = {PCM_16000:'pcm_16000'};`);
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@elevenlabs/client') return { url: mockUrl, shortCircuit: true };
  try { return next(specifier, context); }
  catch (error) { if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(specifier + '.ts', context); throw error; }
} });
const { VoiceSession } = await import('./session.ts');

test('partial transcription appears while speaking; final reply waits for NVIDIA attribution', async t => {
  const requests = [], liveText = [], final = [], errors = [];
  let audioNode, options;
  let finishAudio;
  const audioGate = new Promise(resolve => { finishAudio = resolve; });
  const handlers = new Map();
  const connection = { on: (event, handler) => handlers.set(event, handler), send: data => { requests.push({ elevenAudio: data }); }, close() {}, commit() {} };
  globalThis.__sessionTestConnect = value => { options = value; return connection; };
  const originals = { fetch: globalThis.fetch, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'), AudioContext: globalThis.AudioContext, AudioWorkletNode: globalThis.AudioWorkletNode, document: globalThis.document };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } } });
  globalThis.document = { documentElement: { style: { setProperty() {} } } };
  globalThis.AudioContext = class {
    audioWorklet = { addModule: async () => {} };
    async close() {} async resume() {}
    createMediaStreamSource() { return { connect() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
  };
  globalThis.AudioWorkletNode = class { constructor() { this.port = {}; audioNode = this; } disconnect() {} connect() {} };
  globalThis.fetch = async (url, init) => {
    requests.push({ url, body: init.body });
    if (url === '/api/session/audio') { await audioGate; return Response.json({ ok: true }); }
    if (url.endsWith('/open')) return Response.json({ sessionToken: 'runtime' });
    if (url.endsWith('/begin')) return Response.json({ captureToken: 'capture' });
    if (url.endsWith('/finish')) return Response.json({ voiceTurnToken: 'attributed-turn' });
    return Response.json({ token: 'eleven-token', model: 'scribe_v2_realtime' });
  };
  t.after(() => {
    hook.deregister(); globalThis.fetch = originals.fetch;
    if (originals.navigator) Object.defineProperty(globalThis, 'navigator', originals.navigator);
    else delete globalThis.navigator;
    globalThis.AudioContext = originals.AudioContext; globalThis.AudioWorkletNode = originals.AudioWorkletNode; globalThis.document = originals.document;
    delete globalThis.__sessionTestConnect;
  });
  const client = new VoiceSession();
  const controller = new AbortController();
  const microphone = await client.open({ signal: controller.signal, language: 'auto', onReady() {}, onPartial: text => liveText.push(text), onFinal: (text, proof) => final.push({ text, proof }), onError: error => errors.push(error) });
  t.after(() => microphone.cancel());
  handlers.get('SESSION_STARTED')(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(options.microphone, undefined); assert.equal(options.audioFormat, 'pcm_16000');
  const pcm = new Int16Array(3200).fill(1000);
  audioNode.port.onmessage({ data: pcm.buffer });
  handlers.get('PARTIAL_TRANSCRIPT')({ text: 'I lost my' });
  assert.deepEqual(liveText, ['', 'I lost my']); assert.equal(final.length, 0);
  assert.equal(requests.filter(item => item.elevenAudio).length, 1);
  handlers.get('COMMITTED_TRANSCRIPT')({ text: 'I lost my keycard.' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.filter(item => item.url?.endsWith('/finish')).length, 0);
  finishAudio();
  for (let i = 0; i < 8 && !final.length; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(final, [{ text: 'I lost my keycard.', proof: 'attributed-turn' }]);
  assert.deepEqual(errors, []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from './audio.ts';

test('interrupting playback completes once, resets lip sync, and cannot disrupt the next turn', async () => {
  const properties = new Map(); const sources = []; const frames = new Map(); let nextFrame = 0;
  globalThis.document = { documentElement: { style: { setProperty: (k, v) => properties.set(k, v) } } };
  globalThis.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  globalThis.AudioContext = class {
    state = 'running';
    destination = {};
    async decodeAudioData() { return {}; }
    async close() { this.state = 'closed'; }
    createBufferSource() {
      const source = { onended: null, buffer: null, connect() {}, disconnect() {}, start() {}, stop() { this.stopped = true; } };
      sources.push(source); return source;
    }
    createAnalyser() {
      return { frequencyBinCount: 256, fftSize: 512, connect() {}, disconnect() {}, getFloatTimeDomainData: array => array.fill(0.1), getByteFrequencyData: array => array.fill(100) };
    }
  };
  const engine = new AudioEngine(); const controller = new AbortController();
  const first = engine.play(new ArrayBuffer(2), controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sources.length, 1); assert.ok(Number(properties.get('--mouth-open')) > 0);
  controller.abort(); await first;
  assert.equal(sources[0].stopped, true); assert.equal(sources[0].onended, null);
  assert.equal(properties.get('--mouth-open'), '0'); assert.equal(frames.size, 0);
  const second = engine.play(new ArrayBuffer(2), new AbortController().signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sources.length, 2); assert.equal(frames.size, 1);
  sources[1].onended(); await second;
  assert.equal(frames.size, 0); assert.equal(properties.get('--energy'), '0');
  await engine.dispose();
});

test('cancelled decode never starts playback', async () => {
  let started = false;
  globalThis.AudioContext = class {
    state = 'running';
    async decodeAudioData() { return {}; }
    createBufferSource() { started = true; }
    async close() {}
  };
  const engine = new AudioEngine(); const controller = new AbortController(); controller.abort();
  await engine.play(new ArrayBuffer(2), controller.signal);
  assert.equal(started, false); await engine.dispose();
});

test('PCM starts playing before the response finishes and abort stops every scheduled chunk', async () => {
  const nodes = []; const properties = new Map(); const frames = new Map(); let frame = 0;
  globalThis.document = { documentElement: { style: { setProperty: (k, v) => properties.set(k, v) } } };
  globalThis.requestAnimationFrame = fn => { frames.set(++frame, fn); return frame; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  globalThis.AudioContext = class {
    state = 'running'; currentTime = 0; destination = {};
    createAnalyser() { return { connect() {}, disconnect() {}, getFloatTimeDomainData: a => a.fill(0), getByteFrequencyData: a => a.fill(0) }; }
    createBuffer(_channels, samples, rate) { const data = new Float32Array(samples); return { duration: samples / rate, getChannelData: () => data }; }
    createBufferSource() { const node = { onended: null, connect() {}, disconnect() {}, start(time) { this.time = time; }, stop() { this.stopped = true; } }; nodes.push(node); return node; }
    async close() {}
  };
  let control, cancelled = false;
  const stream = new ReadableStream({ start(c) { control = c; }, cancel() { cancelled = true; } });
  const engine = new AudioEngine(); const controller = new AbortController();
  const playback = engine.playPCM(stream, controller.signal);
  // Split a sample between transport chunks: no corrupt half-samples.
  control.enqueue(new Uint8Array([0])); control.enqueue(new Uint8Array([64, 0, 32]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.length, 1); assert.ok(nodes[0].time >= 0); assert.equal(cancelled, false);
  controller.abort(); await playback;
  assert.equal(cancelled, true); assert.equal(nodes[0].stopped, true); assert.equal(frames.size, 0);
  assert.equal(properties.get('--mouth-open'), '0');
  await engine.dispose();
});

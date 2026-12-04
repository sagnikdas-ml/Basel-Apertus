import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('one audio worklet produces bounded 16-kHz PCM for both live STT and NVIDIA', () => {
  for (const sampleRate of [16000, 48000]) {
    let Capture;
    const chunks = [];
    const context = vm.createContext({ sampleRate, Int16Array, Math,
      AudioWorkletProcessor: class { constructor() { this.port = { postMessage: buffer => chunks.push(new Int16Array(buffer)) }; } },
      registerProcessor: (_name, processor) => { Capture = processor; },
    });
    vm.runInContext(readFileSync(new URL('../../public/audio/session-capture.js', import.meta.url), 'utf8'), context);
    const processor = new Capture();
    const seconds = 1;
    let sent = 0;
    while (sent < sampleRate * seconds) {
      const length = Math.min(128, sampleRate - sent);
      processor.process([[new Float32Array(length).fill(.5)]]); sent += length;
    }
    assert.equal(chunks.length, 5);
    assert.equal(chunks.reduce((sum, chunk) => sum + chunk.length, 0), 16000);
    assert.ok(chunks.every(chunk => chunk.every(value => value === 16384)));
  }
});

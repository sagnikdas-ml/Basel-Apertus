import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceService } from './voice-service.js';
const env = { VOICEPRINT_SERVICE_URL: 'http://127.0.0.1:8001', VOICEPRINT_SERVICE_TOKEN: 'private-test-token' };
const file = { buffer: Buffer.from('audio'), mimetype: 'audio/wav', originalname: 'sample.wav' };
test('voice service is local-only and fails to details on unavailable or mismatched evidence', async () => {
  assert.throws(() => createVoiceService({ ...env, VOICEPRINT_SERVICE_URL: 'https://remote.example' }), /localhost/);
  assert.equal(createVoiceService({}).enabled, false);
  const good = { guest_id: 'guest', status: 'match', strong_match: true, policy_version: 'ecapa-strong-v1', scores: [.9], authorizes_room_access: false };
  for (const evidence of [good, { ...good, guest_id: 'other' }, { ...good, authorizes_room_access: true }]) {
    const service = createVoiceService(env, async (_url, options) => {
      assert.equal(options.body.get('guest_id'), 'guest'); assert.equal(options.headers['X-Voice-Service-Token'], env.VOICEPRINT_SERVICE_TOKEN); return Response.json(evidence);
    });
    assert.equal((await service.verify('guest', [file])).decision, evidence === good ? 'authorize' : 'fallback');
  }
  assert.equal((await createVoiceService(env, async () => { throw new Error('secret'); }).verify('guest', [file])).decision, 'fallback');
});

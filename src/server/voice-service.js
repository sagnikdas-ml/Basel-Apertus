import { voiceDecision } from '../../auth/authorization.js';
export function createVoiceService(env, request = fetch) {
  const enabled = !!(env.VOICEPRINT_SERVICE_URL && env.VOICEPRINT_SERVICE_TOKEN);
  const base = (env.VOICEPRINT_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
  const endpoint = new URL(base);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || endpoint.protocol !== 'http:') throw new Error('Voice service must use private localhost HTTP.');
  async function call(route, options = {}, timeout = 45000) {
    if (!enabled) throw new Error('Voice service is not configured.');
    const response = await request(`${base}${route}`, { ...options, headers: { 'X-Voice-Service-Token': env.VOICEPRINT_SERVICE_TOKEN }, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw Object.assign(new Error('Voice service could not process this recording.'), { status: response.status });
    return response.json();
  }
  function form(guestId, files) {
    const body = new FormData(); body.set('guest_id', guestId);
    for (const [i, file] of files.entries()) body.append('files', new Blob([file.buffer], { type: file.mimetype || 'audio/webm' }), file.originalname || `sample-${i}.webm`);
    return body;
  }
  return {
    enabled,
    async enroll(guestId, files) { return call('/api/voiceprint/enroll', { method: 'POST', body: form(guestId, files) }); },
    async verify(guestId, files) {
      try { const evidence = await call('/api/voiceprint/verify', { method: 'POST', body: form(guestId, files) }, 15000);
        if (evidence.guest_id !== guestId || evidence.authorizes_room_access !== false) return { decision: 'fallback', reason: 'invalid_voice_evidence' };
        return { ...voiceDecision(evidence), evidence };
      } catch { return { decision: 'fallback', reason: 'voice_unavailable' }; }
    },
    async delete(guestId) { if (!enabled) return false; try { await call(`/api/voiceprint/enroll/${encodeURIComponent(guestId)}`, { method: 'DELETE' }, 4000); return true; } catch { return false; } },
  };
}

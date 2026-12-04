// Adapted from auth/helbling_auth.py: a fail-closed decision is separate from
// Apertus wording. Recognition owns raw ECAPA scoring; do not re-score rounded data.
export const VOICE_POLICY_VERSION = 'ecapa-strong-v1';
export function voiceDecision(evidence) {
  if (!evidence || !['match', 'review', 'no_match'].includes(evidence.status)) return { decision: 'fallback', reason: 'voice_unavailable' };
  if (evidence.status === 'no_match') return { decision: 'deny', reason: 'voice_mismatch' };
  if (!Array.isArray(evidence.scores) || !evidence.scores.length || evidence.scores.some(score => !Number.isFinite(score) || score < -1 || score > 1)) return { decision: 'fallback', reason: 'invalid_voice_evidence' };
  if (evidence.status === 'match' && evidence.strong_match === true && evidence.policy_version === VOICE_POLICY_VERSION) return { decision: 'authorize', reason: 'strong_voice_match' };
  return { decision: 'fallback', reason: 'voice_not_strong_enough' };
}

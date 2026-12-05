export type ModelChoice = 'default' | '70b';
export type CurrentTask = 'check_in' | 'check_out' | 'lockout' | 'cancel_booking' | 'support';
export type OtpChallenge = { id?: string; status: 'pending' | 'waiting' | 'setup_required' | 'missing_email'; action?: 'check_out' | 'lockout'; maskedEmail?: string; expiresAt?: number; resendAfter?: number; message?: string };
export type RouteMap = { title: string; from: { name: string; lat: number; lon: number }; to: { name: string; lat: number; lon: number } };
export type ReceptionState = { task?: CurrentTask | null; otp?: OtpChallenge | null; serviceContextToken?: string; expression?: 'warm' | 'concerned'; endConversation?: boolean; displayName?: string; prefill?: string; map?: RouteMap | null; scanContextToken?: string; history?: { role: 'user' | 'assistant'; content: string }[]; stage?: 'room_class' | 'auth_choice' | 'identity' | 'passport' | 'card' | 'full_name' | 'spelling' | 'introduction' | 'email' | 'otp' | 'otp_wait' | null; replyLanguage?: string; verifying: boolean; conversationToken: string; receiptToken: string; completed: null | { action: string; keycard: null | { id: string; roomNumber: string; label: string } } };

async function* streamReply(route: string, body: object, signal: AbortSignal, onReception?: (state: ReceptionState) => void, timeoutMs = 22000) {
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const response = await fetch(`/api/${route}`, { method: 'POST', signal: timeoutSignal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) { const data = await response.json(); throw new Error(data.error || 'Apertus is unavailable. Please try again.'); }
  if (!response.body) throw new Error('Streaming is not available in this browser.');
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = '', complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop() || '';
      if (done && pending) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'error') throw new Error(event.error);
        if (event.type === 'reception') onReception?.(event);
        if (event.type === 'text') yield event.text as string;
        if (event.type === 'done') complete = true;
      }
      if (done) { if (!complete) throw new Error('The reply was interrupted. Tap the microphone to try again.'); return; }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export async function* replyTokens(messages: { role: string; content: string }[], language: string, signal: AbortSignal, receiptToken = '', conversationToken = '', onReception?: (state: ReceptionState) => void, voiceTurnToken = '', scanContextToken = '', documentData?: { number: string; name: string }, serviceContextToken = '', model: ModelChoice = '70b') {
  yield* streamReply('chat/stream', { messages, language, receiptToken, conversationToken, voiceTurnToken, scanContextToken, documentData, serviceContextToken, model }, signal, onReception, model === '70b' ? 70000 : 22000);
}

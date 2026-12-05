export type OtpChallenge = { id?: string; status: 'pending' | 'waiting' | 'setup_required' | 'missing_email'; action?: 'check_out' | 'lockout'; maskedEmail?: string; expiresAt?: number; resendAfter?: number; message?: string };
export type ReceptionState = { otp?: OtpChallenge | null; serviceContextToken?: string; expression?: 'warm' | 'concerned'; endConversation?: boolean; displayName?: string; scanContextToken?: string; history?: { role: 'user' | 'assistant'; content: string }[]; stage?: 'identity' | 'passport' | 'card' | 'full_name' | 'spelling' | 'introduction' | 'email' | 'otp' | 'otp_wait' | null; replyLanguage?: string; verifying: boolean; conversationToken: string; receiptToken: string; completed: null | { action: string; keycard: null | { id: string; roomNumber: string; label: string } } };

async function* streamReply(route: string, body: object, signal: AbortSignal, onReception?: (state: ReceptionState) => void) {
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(22000)]);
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

export async function* replyTokens(messages: { role: string; content: string }[], language: string, signal: AbortSignal, receiptToken = '', conversationToken = '', onReception?: (state: ReceptionState) => void, voiceTurnToken = '', scanContextToken = '', documentData?: { number: string; name: string }, serviceContextToken = '') {
  yield* streamReply('chat/stream', { messages, language, receiptToken, conversationToken, voiceTurnToken, scanContextToken, documentData, serviceContextToken }, signal, onReception);
}

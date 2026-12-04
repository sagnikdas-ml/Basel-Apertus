export type VoiceCapture = { requestId: string; purpose: 'verify' | 'enroll'; sampleIndex: number; total: number; prompt: string; targetSeconds: number };
export type ReceptionState = { replyLanguage?: string; text?: string; capture?: VoiceCapture | null; verifying: boolean; conversationToken: string; receiptToken: string; completed: null | { action: string; keycard: null | { id: string; roomNumber: string; label: string } } };

async function* streamReply(route: string, body: object | FormData, signal: AbortSignal, onReception?: (state: ReceptionState) => void) {
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(route.includes('voice-samples') ? 65000 : 22000)]);
  const response = await fetch(`/api/${route}`, { method: 'POST', signal: timeoutSignal, headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' }, body: body instanceof FormData ? body : JSON.stringify(body) });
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

export async function* replyTokens(messages: { role: string; content: string }[], language: string, signal: AbortSignal, receiptToken = '', conversationToken = '', onReception?: (state: ReceptionState) => void) {
  yield* streamReply('chat/stream', { messages, language, receiptToken, conversationToken }, signal, onReception);
}

export async function* voiceSampleTokens(body: FormData, signal: AbortSignal, onReception: (state: ReceptionState) => void) {
  yield* streamReply('front-desk/voice-samples', body, signal, onReception);
}

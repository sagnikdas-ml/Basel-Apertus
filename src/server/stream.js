// OpenAI-compatible SSE can split UTF-8 characters and JSON across any chunk.
export async function* completionTokens(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop() || '';
      if (done && pending) { lines.push(pending); pending = ''; }
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        if (payload === '[DONE]') return;
        const data = JSON.parse(payload);
        if (data.error) throw new Error('The model stream was interrupted.');
        const content = data.choices?.[0]?.delta?.content;
        if (typeof content === 'string' && content) yield content;
      }
      if (done) return;
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

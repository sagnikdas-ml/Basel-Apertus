import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionTokens } from './stream.js';
test('SSE parser preserves German UTF-8 across arbitrary byte boundaries', async () => {
  const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Grüezi"}}]}\r\n\r\ndata: [DONE]\n\n');
  const stream = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close(); } });
  const tokens = []; for await (const token of completionTokens(stream)) tokens.push(token);
  assert.deepEqual(tokens, ['Grüezi']);
});

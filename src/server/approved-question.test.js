import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';

test('approved verification questions do not call Apertus', async t => {
  let llmCalls = 0;

  const app = createApp({
    LLM_NAME: 'apertus-test',
    LLM_BASE_URL: 'https://test.invalid',
    LLM_API_KEY: 'test',
    ELEVENLABS_API_KEY: 'test',
  }, async () => {
    llmCalls++;
    throw new Error('Unexpected LLM request');
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'I lost my keycard' }],
        language: 'en',
      }),
    }
  );

  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.text, /room number.*last name/i);
  assert.equal(llmCalls, 0);
});

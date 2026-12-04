import { HOTEL_NAME } from '../shared/hotel.ts';
import { createHotelStore } from './hotel-store.js';
import { isAllowedLanguage, spokenLanguage, languageInstruction, transcriptAllowed } from '../shared/languages.ts';
import express from 'express';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { completionTokens } from './stream.js';
import { conciergePrompt } from './concierge-prompt.js';
import { createFrontDesk } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function createApp(env = process.env, request = fetch, voiceClient) {
  const eleven = voiceClient || new ElevenLabsClient({ apiKey: env.ELEVENLABS_API_KEY || 'not-configured' });
  const app = express();
  const store = createHotelStore(env.AURI_DATA_DIR);
  const hotelName = env.HOTEL_NAME || HOTEL_NAME;
  const frontDesk = createFrontDesk(undefined, Date.now, store);
  const dialogue = createReceptionDialogue(frontDesk, Date.now, store);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const started = performance.now();
    res.on('finish', () => { if (req.path.startsWith('/api/')) store.log('api.request', { path: req.path, status: res.statusCode, durationMs: Math.round(performance.now() - started) }); });
    res.set('Cache-Control', 'no-store');
    // Validate the browser-facing origin, not only the rewritten upstream Host.
    // Forwarding headers are trusted only from the local reverse proxy.
    if (req.method === 'POST' && req.headers.origin) {
      const origins = new Set([`${req.protocol}://${req.headers.host}`]);
      const localProxy = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
      const forwardedHost = req.headers['x-forwarded-host'];
      const forwardedProto = req.headers['x-forwarded-proto'];
      if (localProxy && typeof forwardedHost === 'string' && !forwardedHost.includes(',') && ['http', 'https'].includes(forwardedProto)) {
        origins.add(`${forwardedProto}://${forwardedHost}`);
      }
      if (env.NODE_ENV !== 'production') {
        origins.add('http://localhost:5173');
        origins.add('http://127.0.0.1:5173');
        origins.add('http://[::1]:5173');
      }
      for (const origin of (env.APP_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean)) origins.add(origin);
      if (!origins.has(req.headers.origin)) return res.status(403).json({ error: 'This browser origin is not configured. Open http://localhost:5173 or configure APP_ORIGIN for your HTTPS address.' });
    }
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && ((typeof req.body?.text === 'string' && !transcriptAllowed(req.body.text)) || (Array.isArray(req.body?.messages) && typeof req.body.messages.at(-1)?.content === 'string' && !transcriptAllowed(req.body.messages.at(-1).content)))) return res.status(400).json({ error: 'Please use English, German, French, Italian or another selected EU language.' });
    if (req.method === 'POST' && req.body?.language !== undefined && !isAllowedLanguage(req.body.language)) return res.status(400).json({ error: 'Choose an EU or Swiss language. English, German, French and Italian are preferred.' });
    next();
  });
  const missing = () => ['LLM_NAME', 'LLM_BASE_URL', 'LLM_API_KEY', 'ELEVENLABS_API_KEY'].filter(key => !env[key]);
  app.get('/api/health', (_req, res) => res.json({ ready: !missing().length, missing: missing(), hotelName }));
  function textStream(res) {
    if (!res.headersSent) {
      res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
    }
  }
  const requireConfig = (keys) => (_req, res, next) => {
    if (keys.some(key => !env[key])) return res.status(503).json({ error: 'Connection is not configured yet. Add the required values to .env and restart the API.' });
    next();
  };
  async function upstream(req, res, url, options, consume) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', cancel);
    try {
      const response = await request(url, { ...options, signal: controller.signal });
      if (!response.ok) {
        // Never echo upstream bodies: they may contain account details or credentials.
        const error = new Error(response.status === 401 || response.status === 403 ? 'The provider rejected the credentials. Check your API key and model access.' : response.status === 429 ? 'The provider is busy or the account limit was reached. Please try again shortly.' : `The AI provider returned an error (${response.status}). Please try again.`);
        error.status = response.status === 429 ? 429 : 502;
        throw error;
      }
      if (consume) return await consume(response);
      // Consume bodies before removing timeout/abort listeners.
      return response.headers.get('content-type')?.includes('audio') ? Buffer.from(await response.arrayBuffer()) : await response.json();
    } finally { clearTimeout(timer); res.off('close', cancel); }
  }
  async function voiceRequest(res, action) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', cancel);
    try { return await action({ abortSignal: controller.signal, timeoutInSeconds: 20, maxRetries: 0 }); }
    catch (err) {
      const status = err.statusCode;
      const error = new Error(controller.signal.aborted ? 'The voice request was interrupted or timed out. Please try again.' : status === 401 || status === 403 ? 'ElevenLabs rejected the credentials. Check your key permissions.' : status === 429 ? 'ElevenLabs is busy or your account limit was reached. Please try again shortly.' : status === 402 ? 'Your ElevenLabs plan does not support this voice or model. Choose an available voice in .env.' : 'Could not reach ElevenLabs. Check your connection, voice ID, and model access.');
      error.status = status === 429 ? 429 : 502;
      throw error;
    } finally { clearTimeout(timer); res.off('close', cancel); }
  }
  app.post('/api/realtime-token', requireConfig(['ELEVENLABS_API_KEY']), async (_req, res) => {
    const data = await voiceRequest(res, options => eleven.tokens.singleUse.create('realtime_scribe', {}, options));
    res.json({ token: data.token, model: env.ELEVENLABS_REALTIME_MODEL || 'scribe_v2_realtime' });
  });
  for (const [route, method] of [['identity', 'identify'], ['passport', 'passport'], ['card', 'card']]) {
    app.post(`/api/front-desk/${route}`, (req, res) => {
      const result = frontDesk[method](req.body, req.socket.remoteAddress);
      res.status(result.status).json(result.body);
    });
  }
  app.post('/api/front-desk/verify', (req, res) => {
    const result = frontDesk.verify(req.body, req.socket.remoteAddress);
    res.status(result.status).json(result.body);
  });
  app.post('/api/front-desk/complete', (req, res) => {
    const result = frontDesk.complete(req.body);
    res.status(result.status).json(result.body);
  });
  app.post(['/api/chat', '/api/chat/stream'], requireConfig(['LLM_NAME', 'LLM_BASE_URL', 'LLM_API_KEY']), async (req, res) => {
    let { messages } = req.body;
    const { language } = req.body;
    const streaming = req.path.endsWith('/stream');
    if (!Array.isArray(messages) || !messages.length || messages.length > 24 || messages.some(m => !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim() || m.content.length > 3000) || messages.at(-1).role !== 'user') {
      return res.status(400).json({ error: 'Please send a valid conversation (up to 24 messages).' });
    }
    store.log('conversation.user', { session: store.sessionId(req.body.conversationToken), language: language || 'auto', text: req.body.conversationToken ? '[Private session message omitted]' : store.redact(messages.at(-1).content) });
    const reception = dialogue.advance(req.body.conversationToken, messages.at(-1).content, language, req.socket.remoteAddress);
    if (reception?.handled) {
      let text = reception.reply;
      if (reception.question) {
        // Apertus asks the next question; it receives no guest identifiers or records.
        // The exact approved question is the fallback if generation deviates.
        const generated = await upstream(req, res, `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: env.LLM_NAME, messages: [
            { role: 'system', content: `You are Auri, a friendly hotel receptionist conducting a private guest verification. Ask exactly the approved question, verbatim, with no greeting, answer, extra details or claims of verification. ${languageInstruction(language)}` },
            { role: 'user', content: `Approved question: ${reception.question}` },
          ], temperature: 0, max_tokens: 70, stream: false }),
        });
        const candidate = generated.choices?.[0]?.message?.content?.trim();
        text = candidate === reception.question ? candidate : reception.question;
      }
      store.log('conversation.assistant', { session: store.sessionId(reception.token), text, verified: !!reception.completed });
      const state = { type: 'reception', stage: reception.stage || null, replyLanguage: reception.replyLanguage || 'en', verifying: !!reception.question, conversationToken: reception.token, receiptToken: reception.receiptToken || '', completed: reception.completed || null };
      if (streaming) {
        textStream(res);
        res.write(JSON.stringify(state) + '\n'); res.write(JSON.stringify({ type: 'text', text }) + '\n');
        res.end(JSON.stringify({ type: 'done' }) + '\n');
      } else res.json({ text, ...state });
      return;
    }
    if (reception?.privateHistory) messages = [messages.at(-1)];
    const system = conciergePrompt(language, env.HOTEL_CONTEXT, frontDesk.context(reception?.receiptToken || req.body.receiptToken), hotelName);
    const data = await upstream(req, res, `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: env.LLM_NAME, messages: [{ role: 'system', content: system }, ...messages.slice(-20)], temperature: 0.65, max_tokens: 90, stream: streaming }) }, streaming ? async response => {
      textStream(res);
      let received = false, reply = '';

      for await (const text of completionTokens(response.body)) {
        if (!transcriptAllowed(text)) throw new Error('The response switched outside the allowed languages.');
        received = true; reply += text;
        if (res.destroyed) return;
        res.write(JSON.stringify({ type: 'text', text }) + '\n');
      }
      store.log('conversation.assistant', { session: store.sessionId(req.body.conversationToken), text: store.redact(reply) });
      if (!received) res.write(JSON.stringify({ type: 'error', error: 'Apertus returned an empty reply. Please try again.' }) + '\n');
      res.end(JSON.stringify({ type: 'done' }) + '\n');
    } : undefined);
    if (streaming) return;
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return res.status(502).json({ error: 'Auri received an empty response. Please try again.' });
    store.log('conversation.assistant', { session: store.sessionId(req.body.conversationToken), text: store.redact(text) });
    res.json({ text: text.trim() });
  });
  app.post('/api/speak', requireConfig(['ELEVENLABS_API_KEY']), async (req, res) => {
    if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > 4000) return res.status(400).json({ error: 'Speech text must be between 1 and 4,000 characters.' });
    const voice = env.ELEVENLABS_VOICE_ID || 'cgSgspJ2msm6clMCkdW9';
    const audio = await voiceRequest(res, async options => {
      const stream = await eleven.textToSpeech.convert(voice, {
        text: req.body.text, modelId: env.ELEVENLABS_TTS_MODEL || 'eleven_flash_v2_5',
        ...(spokenLanguage(req.body.language || 'auto') !== 'auto' ? { languageCode: spokenLanguage(req.body.language) } : {}),
        outputFormat: 'mp3_44100_128', voiceSettings: { stability: 0.45, similarityBoost: 0.75 },
      }, options);
      return Buffer.from(await new Response(stream).arrayBuffer());
    });
    res.type('audio/mpeg').send(audio);
  });
  app.post('/api/speak/stream', requireConfig(['ELEVENLABS_API_KEY']), async (req, res) => {
    if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > 4000) return res.status(400).json({ error: 'Speech text must be between 1 and 4,000 characters.' });
    await voiceRequest(res, async options => {
      const stream = await eleven.textToSpeech.stream(env.ELEVENLABS_VOICE_ID || 'cgSgspJ2msm6clMCkdW9', {
        text: req.body.text, modelId: env.ELEVENLABS_TTS_MODEL || 'eleven_flash_v2_5',
        ...(spokenLanguage(req.body.language || 'auto') !== 'auto' ? { languageCode: spokenLanguage(req.body.language) } : {}),
        outputFormat: 'pcm_24000', voiceSettings: { stability: 0.45, similarityBoost: 0.75 },
      }, options);
      res.set({ 'Content-Type': 'application/octet-stream', 'X-Audio-Sample-Rate': '24000', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      const reader = stream.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || res.destroyed) break;
          res.write(Buffer.from(value));
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      res.end();
    });
  });
  if (env.NODE_ENV === 'production') {
    const dist = fileURLToPath(new URL('../../dist', import.meta.url));
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use((err, _req, res, _next) => {
    if (res.destroyed) return;
    if (res.headersSent && res.getHeader('Content-Type') === 'application/octet-stream') { res.destroy(); return; }
    if (res.headersSent) { res.end(JSON.stringify({ type: 'error', error: 'The response stream was interrupted. Please try again.' }) + '\n'); return; }
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : err.status || (err.type === 'entity.parse.failed' ? 400 : 502);
    res.status(status).json({ error: err.name === 'AbortError' ? 'The request timed out. Please try again.' : err.code === 'LIMIT_FILE_SIZE' ? 'Recording is too large. Please keep it under 60 seconds.' : status === 502 && !err.status ? 'Could not reach the AI service. Check your connection and endpoint.' : err.message });
  });
  return app;
}

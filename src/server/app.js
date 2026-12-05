import { HOTEL_NAME } from '../shared/hotel.ts';
import { switchConsent } from '../shared/dialogue.ts';
import { createHotelStore } from './hotel-store.js';
import { isAllowedLanguage, spokenLanguage, languageInstruction, transcriptAllowed } from '../shared/languages.ts';
import express from 'express';
import { activeFlow, flowControl, flowPrompt, flowExplanation, taskLabel, currentTask } from './flow-policy.js';
import { createEmailOtp, createCheckinCodes } from './email-otp.js';
import { createSupportDesk } from './support-desk.js';
import { isProblem } from './topic-scope.js';
import { bookingReference } from './booking-reference.js';
import { establishName } from './introduction.js';
import { interactionGuard, checkoutInformation, introducedName, isCancel } from './interaction-policy.js';
import { spokenEmail, spokenForm } from './spoken-email.js';
import { advanceSessionCheckin } from './session-checkin.js';
import { createNemotronBridge } from './nemotron.js';
import { createVoiceSessions } from './voice-sessions.js';
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { completionTokens } from './stream.js';
import { receptionIntent, receptionTaskPrompt, INTERACTION_SYSTEM_PROMPT } from './reception-prompts.js';
import { conciergePrompt } from './concierge-prompt.js';
import { roomDirectionAnswer } from './room-layout.js';
import { directionsAnswer } from './directions.js';
import { authModeChoice, AUTH_MODE_QUESTION } from './auth-mode.js';
import { createFrontDesk } from './front-desk.js';
import { createReceptionDialogue } from './reception-dialogue.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function createApp(env = process.env, request = fetch, voiceClient, nemotronBridge) {
  const eleven = voiceClient || new ElevenLabsClient({ apiKey: env.ELEVENLABS_API_KEY || 'not-configured' });
  const app = express();
  const store = await createHotelStore(env.AURI_DATA_DIR);
  const hotelName = env.HOTEL_NAME || HOTEL_NAME;
  const modelChoices = [
    { value: 'default', label: /8b/i.test(env.LLM_NAME || '') ? 'Apertus 8B' : 'Configured default', name: env.LLM_NAME || '' },
    { value: '70b', label: 'Apertus 70B (default)', name: env.LLM_70B_NAME || 'apertus-v1-5-70b' },
  ];
  // Voice alone never completes checkout or replacement keys: the email code is always required.
  const otpRequired = true;
  const frontDesk = await createFrontDesk(undefined, Date.now, store, { requireOtp: otpRequired, codes: createCheckinCodes(env, request) });
  const dialogue = createReceptionDialogue(frontDesk, Date.now, store);
  const supportDesk = createSupportDesk(env.AURI_DATA_DIR);
  const sessionMode = env.AURI_SESSION_MODE === '1';
  const nemotron = sessionMode ? nemotronBridge || createNemotronBridge(env) : null;
  const voiceSessions = nemotron ? createVoiceSessions(nemotron) : null;
  const emailOtp = createEmailOtp(env, {
    isActive: context => !!voiceSessions?.isActive(context),
    isCurrent: context => !!voiceSessions?.isCurrent(context),
    cancelProof: token => frontDesk.revoke(token),
    completeAction: async (context, action, guestId, proof) => {
      const result = await (proof ? frontDesk.completeAfterOtp(proof, action, guestId) : frontDesk.voiceActionAfterOtp(context.receiptToken, action, guestId));
      if (!result.body.completed) throw Object.assign(new Error(result.body.error || 'The request is no longer eligible.'), { status: 409 });
      const guest = frontDesk.guestSession(result.body.receiptToken);
      await voiceSessions.bind(context, guest?.status === 'checked_out' ? null : guest);
      context.receiptToken = result.body.receiptToken; context.conversationToken = ''; context.verifying = false; context.stage = null;
      context.voiceAuthenticated = guest?.status !== 'checked_out'; context.service = { stage: 'happy' }; context.otp = null; context.pendingPrompt = null; context.activeAction = null; context.authChoice = null; context.authMethod = null;
      const text = action === 'check_out' ? 'Email verified. You are checked out and your room is free. Are you happy with that?' : `Email verified. Your replacement keycard for room ${result.body.keycard.roomNumber} is ready. Are you happy with that?`;
      context.history = [...context.history, { role: 'assistant', content: text }].slice(-20);
      return { text, state: { task: null, displayName: context.claimedName || '', verifying: false, conversationToken: '', receiptToken: context.receiptToken, serviceContextToken: context.key, expression: 'warm', completed: result.body, history: context.history } };
    },
  }, request);
  async function clearPending(context) {
    await dialogue.advance(context.conversationToken, '', 'auto', '', true);
    emailOtp.cancelContext(context);
    if (context.service?.stage === 'confirm-ticket') await supportDesk.advance(context, 'cancel', '', frontDesk);
    Object.assign(context, { checkin: null, authChoice: null, authMethod: null, switchOffer: null, otp: null, scanToken: '', pendingPrompt: null, pendingTask: null, pendingTaskText: '', pendingNeed: '', awaitingName: false, conversationToken: '', verifying: false, stage: null, activeAction: null, service: null });
  }
  app.locals.hotelStore = store;
  app.locals.closeHotelStore = () => store.close();
  const listen = app.listen.bind(app);
  app.listen = (...args) => { const server = listen(...args); server.once('close', () => store.close()); return server; };
  app.locals.closeVoiceSession = () => nemotron?.close?.();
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
  app.use('/api/session/audio', express.raw({ type: 'application/octet-stream', limit: '32kb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && ((typeof req.body?.text === 'string' && !transcriptAllowed(req.body.text)) || (Array.isArray(req.body?.messages) && typeof req.body.messages.at(-1)?.content === 'string' && !transcriptAllowed(req.body.messages.at(-1).content)))) return res.status(400).json({ error: 'Please use English, German, French, Italian or another selected EU language.' });
    if (req.method === 'POST' && req.body?.language !== undefined && !isAllowedLanguage(req.body.language)) return res.status(400).json({ error: 'Choose an EU or Swiss language. English, German, French and Italian are preferred.' });
    next();
  });
  const missing = () => ['LLM_NAME', 'LLM_BASE_URL', 'LLM_API_KEY', 'ELEVENLABS_API_KEY'].filter(key => !env[key]);
  app.get('/api/rooms', async (req,res) => {
    const floor = req.query.floor === undefined ? undefined : Number(req.query.floor);
    if (floor !== undefined && (!Number.isInteger(floor) || floor < 0)) return res.status(400).json({error:'Floor must be a non-negative integer.'});
    if (req.query.available !== undefined && !['true','false'].includes(req.query.available)) return res.status(400).json({error:'Available must be true or false.'});
    if(req.query.roomClass !== undefined && !['standard','deluxe','suite'].includes(req.query.roomClass)) return res.status(400).json({error:'Choose standard, deluxe or suite.'});
    const rooms = await store.rooms({floor,roomClass:req.query.roomClass,available:req.query.available===undefined?undefined:req.query.available==='true'});
    res.json({rooms,availableCount:rooms.filter(room=>room.available).length});
  });
  app.get('/api/models', (_req, res) => res.json({ models: modelChoices }));
  app.get('/api/health', (_req, res) => res.json({ ready: !missing().length && (!sessionMode || nemotron.ready), missing: missing(), hotelName, sessionMode, otpRequired, emailConfigured: !!env.BREVO_API_KEY && !!env.BREVO_SENDER_EMAIL, sessionError: nemotron?.error || '' }));
  app.use('/api/session', (_req, res, next) => {
    if (!voiceSessions) return res.status(404).json({ error: 'Start the voice session with npm run session.' });
    if (!nemotron.ready) return res.status(503).json({ error: nemotron.error || 'NVIDIA voice model is loading. Please wait.' });
    next();
  });
  app.post('/api/session/open', (req, res) => {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('auri_voice_runtime='))?.slice('auri_voice_runtime='.length);
    const sessionToken = voiceSessions.open(req.body.sessionToken || cookie);
    res.setHeader('Set-Cookie', `auri_voice_runtime=${sessionToken}; HttpOnly; SameSite=Strict; Path=/api/session`);
    res.json({ sessionToken });
  });
  app.post('/api/session/intent', (req, res) => { voiceSessions.intent(req.body.sessionToken, req.body.action); res.json({ ok: true }); });
  app.post('/api/session/begin', async (req, res) => res.json({ captureToken: await voiceSessions.begin(req.body.sessionToken) }));
  app.post('/api/session/audio', async (req, res) => {
    const speaker = await voiceSessions.audio(req.headers['x-capture-token'], req.body, Number(req.headers['x-audio-sequence']));
    res.json({ ok: true, ...speaker });
  });
  app.post('/api/session/finish', async (req, res) => {
    if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > 3000) return res.status(400).json({ error: 'Please repeat your message.' });
    res.json(await voiceSessions.finish(req.body.captureToken, req.body.text));
  });
  app.post('/api/session/cancel', async (req, res) => { await voiceSessions.cancel(req.body.captureToken); res.json({ ok: true }); });
  app.post('/api/session/reset', async (req, res) => { await voiceSessions.reset(req.body.sessionToken); res.json({ ok: true }); });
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
    const timer = setTimeout(() => controller.abort(), (req.body?.model || '70b') === '70b' ? 60000 : 20000);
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
  app.post('/api/otp/voice', async (req, res) => {
    if (!voiceSessions) return res.status(409).json({ error: 'Voice authentication is not enabled.' });
    const context = voiceSessions.consume(req.body.voiceTurnToken, req.body.text);
    res.json(await emailOtp.verifyVoice(req.body.id, req.body.text, context));
  });
  app.post('/api/otp/verify', async (req, res) => res.json(await emailOtp.verify(req.body.id, req.body.code)));
  app.post('/api/otp/resend', async (req, res) => res.json(await emailOtp.resend(req.body.id, (context, proof) => proof ? frontDesk.guestForProof(proof) : frontDesk.guestSession(context.receiptToken))));
  app.post('/api/otp/cancel', async (req, res) => { const context = emailOtp.cancel(req.body.id); if (context) await clearPending(context); res.json({ ok: true }); });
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
  app.post('/api/front-desk/complete', async (req, res) => {
    const result = await frontDesk.complete(req.body);
    res.status(result.status).json(result.body);
  });
  app.post(['/api/chat', '/api/chat/stream'], requireConfig(['LLM_NAME', 'LLM_BASE_URL', 'LLM_API_KEY']), async (req, res) => {
    let { messages } = req.body;
    const { language } = req.body;
    const selected = modelChoices.find(choice => choice.value === (req.body.model || '70b'));
    if (!selected) return res.status(400).json({ error: 'Choose the configured default or 70B model.' });
    const model = selected.name;
    const streaming = req.path.endsWith('/stream');
    if (!Array.isArray(messages) || !messages.length || messages.length > 24 || messages.some(m => !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim() || m.content.length > 3000) || messages.at(-1).role !== 'user') {
      return res.status(400).json({ error: 'Please send a valid conversation (up to 24 messages).' });
    }
    let voiceContext = null;
    if (req.body.voiceTurnToken || req.body.scanContextToken || req.body.serviceContextToken) {
      if (!voiceSessions || !nemotron.ready) return res.status(409).json({ error: 'Voice authentication is not enabled.' });
      voiceContext = req.body.voiceTurnToken ? voiceSessions.consume(req.body.voiceTurnToken, messages.at(-1).content) : req.body.scanContextToken ? voiceSessions.scan(req.body.scanContextToken) : voiceSessions.service(req.body.serviceContextToken);
      const offered = introducedName(messages.at(-1).content);
      const owner = frontDesk.guestSession(voiceContext.receiptToken);
      if (offered && owner && ![owner.firstName, owner.lastName, `${owner.firstName} ${owner.lastName}`].some(name => name.toLocaleLowerCase() === offered.toLocaleLowerCase())) voiceContext = voiceSessions.unverified(voiceContext, offered);
      if (voiceContext.busy) return res.status(409).json({ error: 'Please wait for the previous reply.' });
      voiceContext.busy = true;
      res.on('close', () => { voiceContext.busy = false; });
      req.body.conversationToken = voiceContext.conversationToken;
      req.body.receiptToken = voiceContext.receiptToken;
      messages = [...voiceContext.history, messages.at(-1)].slice(-20);
    }
    // Captures the missing booking email by voice, reads it back, saves it and then sends the checkout code.
    // Returns null when the guest starts another task, so normal routing takes over.
    const captureCheckoutEmail = async (context, text, requested) => {
      const capture = context.emailCapture;
      const base = { token: context.conversationToken || '', receiptToken: context.receiptToken, handled: true, privateHistory: true, action: capture.action, stage: 'email' };
      if (isCancel(text)) { context.emailCapture = null; return { ...base, stage: null, reply: 'Of course. Your request is cancelled; no code was sent.' }; }
      if (requested && requested !== capture.action) { context.emailCapture = null; return null; }
      if (capture.pendingEmail) {
        const answer = switchConsent(text);
        if (answer === 'yes') {
          const saved = await frontDesk.saveGuestEmail(context.receiptToken, capture.pendingEmail);
          if (!saved) return { ...base, reply: 'I could not save that email address. Please say it again, or cancel.' };
          context.emailCapture = null;
          const otp = await emailOtp.start(context, frontDesk.guestSession(context.receiptToken), capture.action);
          return { ...base, otp, stage: otp.status === 'waiting' ? 'otp_wait' : otp.status === 'pending' ? 'otp' : null, reply: otp.status === 'pending' ? `Thank you. Please say the four-digit code emailed to ${otp.maskedEmail}, one digit at a time.` : otp.message };
        }
        if (answer === 'no') { capture.pendingEmail = ''; return { ...base, reply: 'No problem. What email address should I use for your stay?' }; }
        const corrected = spokenEmail(text);
        if (corrected) { capture.pendingEmail = corrected; return { ...base, reply: `I have ${spokenForm(corrected)}. Is that correct?` }; }
        return { ...base, reply: `Please say yes or no, or type the correct address. Is ${spokenForm(capture.pendingEmail)} correct?` };
      }
      const email = spokenEmail(text);
      if (!email) return { ...base, reply: 'I did not catch a valid email address. Please say it again slowly, saying "at" and "dot".' };
      capture.pendingEmail = email;
      return { ...base, reply: `I have ${spokenForm(email)}. Is that correct?` };
    };
    const remember = async (text, reception) => {
      if (!voiceContext) return;
      if (reception?.handled && !reception.preserveFlow) {
        const previousReceipt = voiceContext.receiptToken;
        voiceContext.conversationToken = reception.token || '';
        voiceContext.receiptToken = reception.receiptToken ?? voiceContext.receiptToken ?? '';
        voiceContext.verifying = !!reception.question || ['pending', 'waiting'].includes(reception.otp?.status) || !!reception.retry;
        if (voiceContext.stage !== (reception.stage || null)) voiceContext.scanToken = '';
        voiceContext.stage = reception.stage || null;
        voiceContext.activeAction = reception.action || (voiceContext.verifying ? voiceContext.activeAction : null);
        voiceContext.otp = ['pending', 'waiting'].includes(reception.otp?.status) ? reception.otp : null;
        voiceContext.pendingPrompt = voiceContext.verifying ? { action: voiceContext.activeAction, stage: voiceContext.stage, question: reception.question || reception.retryPrompt || reception.reply } : null;
        if (voiceContext.checkin?.name && voiceContext.claimedName !== voiceContext.checkin.name) { voiceContext.claimedName = voiceContext.checkin.name; await voiceSessions.label(voiceContext, voiceContext.claimedName); }
        if (reception.completed) { voiceContext.authChoice = null; voiceContext.authMethod = null; voiceContext.authMode = null; const guest = frontDesk.guestSession(reception.receiptToken); await voiceSessions.bind(voiceContext, guest?.status === 'checked_out' ? null : guest); voiceContext.voiceAuthenticated = guest?.status !== 'checked_out'; if (guest?.status !== 'checked_out') voiceContext.claimedName = `${guest.firstName} ${guest.lastName}`; }
        else if (previousReceipt && !voiceContext.receiptToken) await voiceSessions.bind(voiceContext, null);
      }
      voiceContext.history = [...voiceContext.history,
        { role: 'user', content: reception?.privateHistory || voiceContext.verifying ? '[Private verification answer provided]' : messages.at(-1).content },
        { role: 'assistant', content: text }].slice(-20);
    };
    store.log('conversation.user', { session: store.sessionId(req.body.conversationToken), language: language || 'auto', text: voiceContext || req.body.conversationToken ? '[Private session message omitted]' : store.redact(messages.at(-1).content) });
    let reception;
    let utterance = messages.at(-1).content;
    const introduction = introducedName(utterance);

    let requestedAction = receptionIntent(utterance);
    if (voiceContext?.verifying && voiceContext.activeAction !== 'check_in' && bookingReference(utterance) && !/check[ -]?in|book (?:a |my )?room/i.test(utterance)) requestedAction = '';
    let guarded = interactionGuard(utterance) || (!voiceContext ? checkoutInformation(utterance, env.HOTEL_CHECKOUT_TIME || '11:00') : '');
    const requestedRoom = utterance.match(/\b(?:room|zimmer|chambre|camera)\s+(\d{1,4})\b/i)?.[1];
    if (voiceContext?.voiceAuthenticated && !voiceContext.receiptToken && voiceContext.boundGuestId) voiceContext.receiptToken = frontDesk.receiptForGuest(voiceContext.boundGuestId);
    const currentGuest = voiceContext?.receiptToken ? frontDesk.guestSession(voiceContext.receiptToken) : null;
    if (!guarded && voiceContext?.voiceAuthenticated && currentGuest && requestedRoom && requestedRoom !== currentGuest.roomNumber && ['lockout', 'check_out'].includes(requestedAction)) guarded = 'Please contact reception staff for requests involving a different room.';
    // Overlapping voices (a second person speaking over the guest) are never trusted; they must identify themselves.
    if (!guarded && voiceContext?.overlapped) reception = { token: '', receiptToken: '', handled: true, privateHistory: true, reply: 'I do not recognize you, identify yourself.' };
    // Only the voice that arrived after the first one is announced; a new guest who introduces themselves or asks to check in goes straight on.
    if (!reception && !guarded && voiceContext && voiceContext.channel >= 0 && !voiceContext.voiceAuthenticated && !voiceContext.announced && !introducedName(utterance) && receptionIntent(utterance) !== 'check_in' && !voiceContext.checkin && !voiceContext.verifying && [...voiceContext.session.speakers.values()].find(other => other.channel >= 0) !== voiceContext) {
      voiceContext.announced = true;
      reception = { token: '', receiptToken: '', handled: true, privateHistory: true, reply: 'I do not recognize you, identify yourself.' };
    }
    if (voiceContext?.authChoice) {
      const action = voiceContext.authChoice.action;
      // A restated task ("my card is lost") is not a verification choice.
      const mode = requestedAction ? '' : authModeChoice(utterance);
      if ((mode && mode !== 'voice') || (!mode && voiceContext.voiceAuthenticated) || (mode === 'voice' && voiceContext.voiceAuthenticated)) {
        const method = mode && mode !== 'voice' ? mode : 'voice';
        voiceContext.authMethod = method === 'voice' ? 'voice' : 'id';
        voiceContext.authMode = method === 'voice' ? '' : method;
        voiceContext.authChoice = null; voiceContext.verifying = false; voiceContext.activeAction = null; voiceContext.stage = null; voiceContext.pendingPrompt = null;
        requestedAction = action; utterance = action === 'check_out' ? 'I want to check out' : 'I lost my keycard'; messages.at(-1).content = utterance;
      } else if (mode === 'voice') {
        reception = { token: '', receiptToken: voiceContext.receiptToken || '', handled: true, privateHistory: true, action, stage: 'auth_choice', question: `Please say a full sentence requesting ${taskLabel(action)} again. If voice verification still does not work, you can choose another verification method or cancel.` };
      }
    }
    // A checked-in guest whose booking has no email gives it by voice before the checkout code is sent.
    if (!guarded && voiceContext?.emailCapture && !reception) reception = await captureCheckoutEmail(voiceContext, utterance, requestedAction) || undefined;
    const control = voiceContext && !reception ? flowControl(voiceContext, utterance, requestedAction) : null;
    if (voiceContext && control?.kind !== 'offer-switch') voiceContext.switchOffer = null;
    let switchedFrom = '';
    const resetPending = async () => { await clearPending(voiceContext); req.body.conversationToken = ''; };
    const keepFlow = reply => ({ token: voiceContext.conversationToken || '', receiptToken: voiceContext.receiptToken || '', handled: true, privateHistory: true, preserveFlow: true, reply });
    if (guarded) reception = voiceContext ? keepFlow(`${guarded}${activeFlow(voiceContext) ? ' ' + flowPrompt(voiceContext) : ''}`) : { token: req.body.conversationToken || '', handled: true, privateHistory: true, reply: guarded };
    else if (control?.kind === 'cancel') {
      const pending = !!(control.active || voiceContext.service);
      await resetPending();
      reception = { token: '', receiptToken: voiceContext.receiptToken || '', handled: true, privateHistory: true, reply: pending ? 'Of course. Your unfinished request is cancelled; completed actions are unchanged. How can I help next?' : 'No request is in progress. Would you like to check in, check out, or replace a card?' };
    } else if (control?.kind === 'switch') {
      switchedFrom = taskLabel(control.active.action); requestedAction = control.action;
      await resetPending();
      // A 'yes' to a proposed switch selects that task, rather than becoming a credential.
      if (control.fromOffer) utterance = ({ check_in: 'I want to check in', check_out: 'I want to check out', lockout: 'I lost my keycard', cancel_booking: 'Cancel my booking' })[control.action];
      if (control.fromOffer) messages.at(-1).content = utterance;
    } else if (control?.kind === 'resume') { requestedAction = control.action;
    } else if (control?.kind === 'name') {
      if (control.active || voiceContext.claimedName || voiceContext.voiceAuthenticated) { voiceContext.claimedName = control.name; await voiceSessions.label(voiceContext, control.name); }
      else voiceContext.offeredName = control.name;
      reception = keepFlow(`Of course, I’ll call you ${control.name}.${control.active ? ' ' + flowPrompt(voiceContext) : ' How can I help?'}`);
    } else if (control) {
      const prompt = flowPrompt(voiceContext);
      let reply = prompt;
      if (['missing', 'explain'].includes(control.kind)) reply = flowExplanation(voiceContext, control.kind === 'missing');
      if (control.kind === 'offer-switch') {
        voiceContext.switchOffer = { action: control.action };
        reply = `I can help with ${taskLabel(control.action)} after verification. Would you like to stop ${taskLabel(control.active.action)} and switch to that?`;
      }
      if (control.kind === 'decline-switch') reply = `Of course. We can continue ${taskLabel(control.active.action)}. ${prompt}`;
      if (control.kind === 'choose') reply = 'Of course. Would you like to check in, check out, replace a card, or cancel the current request?';
      if (control.kind === 'social') reply = `Of course, take your time. ${prompt}`;
      if (control.kind === 'question') {
        // Side questions get only their public text and hotel facts, never private history.
        if (/\d|passport|document|verification|code|card digits/i.test(utterance)) reply = flowExplanation(voiceContext);
        else {
          const info = checkoutInformation(utterance, env.HOTEL_CHECKOUT_TIME || '11:00');
          const generated = info ? null : await upstream(req, res, `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST', headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, messages: [{ role: 'system', content: conciergePrompt(language, env.HOTEL_CONTEXT, '', hotelName) + '\nAnswer only this informational side question. An unfinished request is paused. Never claim an action completed or ask for credentials.' }, { role: 'user', content: utterance }], temperature: 0.2, max_tokens: 90, stream: false }),
          }).catch(() => null);
          const candidate = info || generated?.choices?.[0]?.message?.content?.trim();
          const safe = candidate && transcriptAllowed(candidate) && !/\b(?:you are (?:checked|booked)|checked you (?:in|out)|(?:issued|activated|released|replaced) (?:your|the) (?:keycard|key|card|room)|(?:check.?in|check.?out|keycard|booking|reservation) (?:is |has been )?(?:complete|confirmed|ready|issued)|room (?:is )?(?:released|free))\b/i.test(candidate);
          reply = `${safe ? candidate : 'I could not retrieve that information just now. Your request is still open.'} ${prompt}`;
        }
      }
      reception = keepFlow(reply);
    }
    const knownStay = voiceContext?.voiceAuthenticated && frontDesk.guestSession(voiceContext.receiptToken);
    if (!reception && currentGuest?.status === 'checked_out' && ['check_out', 'lockout'].includes(requestedAction)) reception = keepFlow('That stay is already checked out. I can help with a new check-in if you would like to stay again.');
    if (!reception && requestedAction === 'check_in' && knownStay?.status === 'checked_in') {
      reception = keepFlow('You are already checked in. Would you like to replace a lost card or check out?');
    }
    if (!reception && voiceContext && !voiceContext.voiceAuthenticated && !voiceContext.authMethod && !voiceContext.verifying && ['check_out','lockout'].includes(requestedAction)) {
      voiceContext.authChoice = { action: requestedAction };
      reception = { token: '', receiptToken: voiceContext.receiptToken || '', handled: true, privateHistory: true, action: requestedAction, stage: 'auth_choice', question: AUTH_MODE_QUESTION };
    }
    if (voiceContext && !reception && !voiceContext.service) {
      const established = establishName(voiceContext, utterance, requestedAction);
      if (established?.taskText && voiceContext.claimedName) await voiceSessions.label(voiceContext, voiceContext.claimedName);
      if (established?.reception) reception = established.reception;
      if (established?.taskText) { utterance = established.taskText; messages.at(-1).content = utterance; requestedAction = receptionIntent(utterance); }
    }
    // Room directions come from the public layout; they never reveal who occupies a room.
    if (!reception && !requestedAction && !voiceContext?.verifying && !voiceContext?.service) {
      const directions = roomDirectionAnswer(utterance);
      if (directions) reception = { token: req.body.conversationToken || '', receiptToken: voiceContext?.receiptToken, handled: true, reply: directions };
    }
    // Public transport from Dreispitz to the SBB, EuroAirport or our hotel, with live times and a map.
    if (!reception && !requestedAction && !voiceContext?.checkin && !voiceContext?.verifying && !voiceContext?.service) {
      const route = await directionsAnswer(utterance, { env });
      if (route) reception = { token: req.body.conversationToken || '', receiptToken: voiceContext?.receiptToken, handled: true, reply: route.reply, map: route.map };
    }
    if (voiceContext && !reception) reception = await supportDesk.advance(voiceContext, utterance, requestedAction, frontDesk);
    if (voiceContext && !reception) {
      reception = voiceContext.channel < 0 && receptionIntent(messages.at(-1).content) === 'check_in' ? { token: '', handled: true, privateHistory: true, reply: 'Please say a full sentence so I can remember your voice for check-in.' } : voiceContext.verifying && voiceContext.activeAction && voiceContext.activeAction !== 'check_in' && !requestedAction ? null : await advanceSessionCheckin(voiceContext, messages.at(-1).content, req.body.documentData, frontDesk);
      if (!reception && voiceContext.voiceAuthenticated && req.body.voiceTurnToken && voiceContext.receiptToken && ['lockout', 'check_out'].includes(requestedAction)) {
        const action = requestedAction;
        if (otpRequired) {
          const otp = await emailOtp.start(voiceContext, frontDesk.guestSession(voiceContext.receiptToken), action);
          if (otp.status === 'missing_email') {
            voiceContext.emailCapture = { action, pendingEmail: '' };
            reception = { token: voiceContext.conversationToken || '', receiptToken: voiceContext.receiptToken, handled: true, privateHistory: true, action, stage: 'email', reply: 'Your booking has no email address on file, so I need one to send your code. What email address should I use for your stay? Please say it slowly, saying "at" for the @ sign and "dot" for the full stop.' };
          } else reception = { token: voiceContext.conversationToken || '', receiptToken: voiceContext.receiptToken, handled: true, privateHistory: true, otp, action, stage: otp.status === 'waiting' ? 'otp_wait' : 'otp', reply: otp.status === 'pending' ? `Your voice is recognized. Please say the four-digit code emailed to ${otp.maskedEmail}, one digit at a time.` : otp.message };
        }
      }
    }
    reception ||= await dialogue.advance(req.body.conversationToken, messages.at(-1).content, language, req.socket.remoteAddress, false, !!req.body.voiceTurnToken && !!voiceContext?.voiceAuthenticated, voiceContext?.authMode || '');
    if (reception?.secondFactor && voiceContext && otpRequired) {
      const factor = reception.secondFactor;
      const otp = await emailOtp.start(voiceContext, frontDesk.guestForProof(factor.verificationToken), factor.action, factor.verificationToken);
      reception.otp = otp; reception.action = factor.action; reception.stage = otp.status === 'waiting' ? 'otp_wait' : 'otp';
      reception.reply = otp.status === 'pending' ? `Your details match. Please say the four-digit code emailed to ${otp.maskedEmail}, one digit at a time.` : otp.message;
    }
    if (reception?.handled) {
      let text = reception.reply;
      const empathize = requestedAction === 'lockout' && voiceContext && !voiceContext.lostConcernAcknowledged;
      if (empathize) voiceContext.lostConcernAcknowledged = true;
      if (voiceContext && reception.completed) { voiceContext.service = { stage: 'happy' }; text += ' Are you happy with that?'; }
      if (reception.question) {
        // Apertus asks the next question; it receives no guest identifiers or records.
        // The exact approved question is the fallback if generation deviates.
        const generated = await upstream(req, res, `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: [
            { role: 'system', content: `${INTERACTION_SYSTEM_PROMPT}\n${receptionTaskPrompt(reception.action || receptionIntent(messages.at(-1).content))}\nYou are Auri, a friendly hotel receptionist conducting a private guest verification. Ask the approved question verbatim. You may prefix one brief courtesy: Of course., Certainly., Thank you., or Happy to help. Do not add answers, details or claims of verification. ${languageInstruction(language)}` },
            { role: 'user', content: `Approved question: ${reception.question}` },
          ], temperature: 0, max_tokens: 70, stream: false }),
        }).catch(() => null);
        const candidate = generated?.choices?.[0]?.message?.content?.trim();
        const courtesy = /^(?:Of course\.|Certainly\.|Thank you\.|Happy to help\.)\s*/;
        const remainder = candidate?.replace(courtesy, '');
        text = remainder === reception.question ? candidate : reception.question;
      }
      if (switchedFrom) text = `Of course. I've cancelled the unfinished ${switchedFrom} request. ${text}`;
      if (empathize) text = `I'm sorry that happened. I'll help you get a replacement. ${text}`;
      if (reception.completed && voiceContext) voiceContext.lostConcernAcknowledged = false;
      store.log('conversation.assistant', { session: store.sessionId(reception.token), text, verified: !!reception.completed });
      await remember(text, reception);
      const state = { type: 'reception', task: currentTask(voiceContext, reception), ...(voiceContext ? { displayName: voiceContext.claimedName || '', serviceContextToken: voiceContext.service || voiceContext.verifying || voiceContext.checkin ? voiceContext.key : '', expression: reception.expression || ((requestedAction === 'lockout' && !reception.completed) || isProblem(utterance) || ['offer-ticket', 'details', 'confirm-ticket'].includes(voiceContext.service?.stage) ? 'concerned' : 'warm'), scanContextToken: voiceSessions.scanToken(voiceContext), history: voiceContext.history } : {}), stage: voiceContext?.stage || reception.stage || null, prefill: reception.prefill || '', map: reception.map || null, replyLanguage: reception.replyLanguage || 'en', verifying: voiceContext ? voiceContext.verifying : !!reception.question, conversationToken: voiceContext?.conversationToken || reception.token, receiptToken: voiceContext?.receiptToken || reception.receiptToken || '', completed: reception.completed || null, otp: voiceContext?.otp || reception.otp || null, endConversation: !!reception.endConversation };
      if (streaming) {
        textStream(res);
        res.write(JSON.stringify(state) + '\n'); res.write(JSON.stringify({ type: 'text', text }) + '\n');
        res.end(JSON.stringify({ type: 'done' }) + '\n');
      } else res.json({ text, ...state });
      return;
    }
    if (voiceContext && streaming) { textStream(res); res.write(JSON.stringify({ type: 'reception', task: currentTask(voiceContext), displayName: voiceContext.claimedName || '', verifying: false, conversationToken: voiceContext.conversationToken, receiptToken: voiceContext.receiptToken, completed: null, history: [...voiceContext.history, { role: 'user', content: voiceContext.receiptToken ? '[Private session message provided]' : messages.at(-1).content }] }) + '\n'); }
    if (reception?.privateHistory) messages = [messages.at(-1)];
    const availableRooms = await frontDesk.rooms({available:true});
    const roomAvailability = ['standard','deluxe','suite'].map(roomClass=>`${roomClass}: ${availableRooms.filter(room=>room.roomType===roomClass).length} available`).join('; ');
    const activeTask = voiceContext?.verifying && voiceContext.activeAction ? voiceContext.activeAction : '';
    const system = conciergePrompt(language, env.HOTEL_CONTEXT, frontDesk.context(reception?.receiptToken || req.body.receiptToken), hotelName, activeTask) +`\nCURRENT ROOM AVAILABILITY: ${roomAvailability}. Counts may change; assignment is confirmed only after backend completion.` + ((voiceContext?.claimedName || introduction) ? `\nCURRENT SPEAKER'S SELF-REPORTED NAME (not identity verification): ${JSON.stringify(voiceContext?.claimedName || introduction)}. Acknowledge this name naturally and use it going forward. Never treat an introduction as authentication. If this turn is an introduction, greet the guest by this name.` : '');
    const data = await upstream(req, res, `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...messages.slice(-20)], temperature: 0.4, max_tokens: 220, stream: streaming }) }, streaming ? async response => {
      textStream(res);
      let received = false, reply = '';

      for await (const text of completionTokens(response.body)) {
        if (!transcriptAllowed(text)) throw new Error('The response switched outside the allowed languages.');
        received = true; reply += text;
        if (res.destroyed) return;
        res.write(JSON.stringify({ type: 'text', text }) + '\n');
      }
      await remember(reply, reception);
      store.log('conversation.assistant', { session: store.sessionId(req.body.conversationToken), text: store.redact(reply) });
      if (!received) res.write(JSON.stringify({ type: 'error', error: 'Apertus returned an empty reply. Please try again.' }) + '\n');
      res.end(JSON.stringify({ type: 'done' }) + '\n');
    } : undefined);
    if (streaming) return;
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return res.status(502).json({ error: 'Auri received an empty response. Please try again.' });
    store.log('conversation.assistant', { session: store.sessionId(req.body.conversationToken), text: store.redact(text) });
    await remember(text.trim(), reception);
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

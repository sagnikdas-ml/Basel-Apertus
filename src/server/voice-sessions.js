import { randomBytes } from 'node:crypto';
const token = () => randomBytes(32).toString('hex');
const failure = message => Object.assign(new Error(message), { status: 409 });

// Node stores conversation state; the Python NumPy index owns name bindings.
export function createVoiceSessions(bridge, now = Date.now) {
  const sessions = new Map(), captures = new Map(), proofs = new Map(), contexts = new Map();
  const needSession = key => { const value = sessions.get(key); if (!value) throw failure('Voice session expired. Start a new session.'); return value; };
  return {
    open(existing) {
      if (existing && sessions.has(existing)) return existing;
      if (sessions.size >= 4) throw failure('Demo session limit reached. Restart the demo.');
      const key = token(); sessions.set(key, { key, speakers: new Map(), capture: null }); return key;
    },
    intent(key, action) {
      if (!['check_in', 'check_out', 'lockout'].includes(action)) throw failure('Unknown reception action.');
      needSession(key).pendingAction = action;
    },
    async begin(key) {
      const session = needSession(key);
      session.activeContext = null; session.voiceEpoch = (session.voiceEpoch || 0) + 1;
      if (session.capture) { captures.delete(session.capture); await bridge.request('cancel', key); }
      await bridge.request('begin', key);
      const capture = token(); session.capture = capture;
      captures.set(capture, { session, sequence: 0, bytes: 0, busy: false }); return capture;
    },
    async audio(capture, bytes, sequence) {
      const entry = captures.get(capture);
      if (!entry || entry.busy || sequence !== entry.sequence || !bytes?.length || bytes.length > 32000 || bytes.length % 2) throw failure('Audio stream interrupted. Please repeat.');
      if (entry.bytes + bytes.length > 16000 * 2 * 45) throw failure('Please keep each spoken turn under 45 seconds.');
      entry.busy = true;
      try { const result = await bridge.request('audio', entry.session.key, { audio: bytes.toString('base64') }); entry.sequence++; entry.bytes += bytes.length;
        const channel = Number.isInteger(result?.channel) ? result.channel : null;
        const changed = channel !== null && entry.session.lastObservedChannel !== channel;
        if (channel !== null) entry.session.lastObservedChannel = channel;
        if (channel !== null && entry.session.lastContext && channel !== entry.session.lastContext.channel && !entry.speakerChanged) {
          entry.speakerChanged = true; entry.session.speakerEpoch = (entry.session.speakerEpoch || 0) + 1; entry.session.lastContext = null;
        }
        return { speakerChanged: changed, displayName: channel !== null ? entry.session.speakers.get(channel)?.claimedName || '' : '' };
      }
      finally { entry.busy = false; }
    },
    async finish(capture, text) {
      const entry = captures.get(capture);
      if (!entry || entry.busy || entry.bytes < 6400) throw failure('Voice turn expired. Please repeat.');
      captures.delete(capture); entry.session.capture = null;
      const result = await bridge.request('finish', entry.session.key);
      // Overlapping voices are not an error: the turn is answered as an unrecognized speaker (see app.js).
      const overlapped = result.status === 'overlap';
      if (overlapped) { entry.session.lastContext = null; entry.session.speakerEpoch = (entry.session.speakerEpoch || 0) + 1; }
      if (result.status !== 'accepted') result.channel = -1;
      if (!Number.isInteger(result.channel) || result.channel < -1 || result.channel > 7) throw failure('Voice recognition interrupted. Please repeat.');
      let context = entry.session.speakers.get(result.channel);
      if (!context) {
        context = { key: token(), session: entry.session, channel: result.channel, conversationToken: '', receiptToken: '', history: [], verifying: false, busy: false };
        entry.session.speakers.set(result.channel, context); contexts.set(context.key, context);
      }
      for (const [key, proof] of proofs) if (proof.expires <= now()) proofs.delete(key);
      context.voiceAuthenticated = context.channel >= 0 && !!result.identity?.authenticated;
      context.boundGuestId = context.voiceAuthenticated ? result.identity.guestId || '' : '';
      const action = entry.session.pendingAction; entry.session.pendingAction = null;
      if (action) { if (action !== 'check_in') context.checkin = null; text = ({ check_in: 'I would like to check in. ', check_out: 'I would like to check out. ', lockout: 'I lost my keycard. ' })[action] + text; }
      if (entry.session.lastContext && entry.session.lastContext !== context) entry.session.speakerEpoch = (entry.session.speakerEpoch || 0) + 1;
      entry.session.lastContext = context;
      entry.session.activeContext = context;
      const proof = token(); proofs.set(proof, { context, text, overlap: overlapped, expires: now() + 120000 });
      return { voiceTurnToken: proof, text, overlap: overlapped };
    },
    isCurrent(context) { return contexts.get(context.key) === context && context.session.lastContext === context; },
    isActive(context) { return contexts.get(context.key) === context && context.session.activeContext === context; },
    unverified(context, name) {
      const fresh = { key: token(), session: context.session, channel: -1, conversationToken: '', receiptToken: '', history: [], verifying: false, busy: false, voiceAuthenticated: false, claimedName: name, announced: !!context.announced };
      contexts.set(fresh.key, fresh); context.session.speakers.set(context.channel, fresh); context.session.activeContext = fresh; context.session.lastContext = fresh; context.session.speakerEpoch = (context.session.speakerEpoch || 0) + 1; return fresh;
    },
    consume(proof, text) {
      const item = proofs.get(proof); proofs.delete(proof);
      if (!item || item.expires <= now() || item.text !== text) throw failure('Voice turn expired. Please speak again.');
      item.context.overlapped = !!item.overlap;
      return item.context;
    },
    service(key) {
      const context = contexts.get(key);
      if (!(context?.service || context?.verifying || context?.checkin) || context.session.lastContext !== context) throw failure('The speaker changed. Please speak again before leaving feedback.');
      return context;
    },
    scanToken(context) {
      if (!context?.verifying || !['passport', 'email'].includes(context.stage)) return '';
      return context.scanToken ||= token();
    },
    scan(key) {
      const context = [...contexts.values()].find(context => context.scanToken && context.scanToken === key);
      if (!context?.verifying || !['passport', 'email'].includes(context.stage)) throw failure('The passport step is no longer active. Please speak again.');
      return context;
    },
    async label(context, name) {
      if (context.channel >= 0 && contexts.get(context.key) === context) await bridge.request('label', context.session.key, { channel: context.channel, name });
    },
    async bind(context, guest) {
      if (contexts.get(context.key) !== context) throw failure('Voice session was reset. Please speak again.');
      if (context.channel < 0) return;
      context.boundGuestId = guest ? guest.guestId || '' : '';
      await bridge.request(guest ? 'bind' : 'unbind', context.session.key, guest ? { channel: context.channel, guestId: guest.guestId, name: `${guest.firstName} ${guest.lastName}` } : { channel: context.channel });
    },
    async cancel(capture) {
      const entry = captures.get(capture); if (!entry) return;
      captures.delete(capture); entry.session.capture = null;
      await bridge.request('cancel', entry.session.key);
    },
    async reset(key) {
      const session = sessions.get(key); if (!session) return;
      sessions.delete(key);
      if (session.capture) captures.delete(session.capture);
      for (const context of session.speakers.values()) contexts.delete(context.key);
      for (const [proof, item] of proofs) if (item.context.session === session) proofs.delete(proof);
      await bridge.request('reset', key);
    },
  };
}

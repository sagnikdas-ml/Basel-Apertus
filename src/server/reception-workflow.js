import { randomBytes } from 'node:crypto';
import { intentOf, extractFields } from './guest-fields.js';

const WORDS = {
  en: { room: 'What is your room number?', lastName: 'What is your last name?', firstName: 'What is your first name?', passport: 'What is your passport number? You can spell the letters and digits.', card: 'What are the last four digits of your reservation card?', consent: 'May I enroll three short voice samples locally for future demo verification? You can say yes or no.', denied: 'I cannot authorize this request; please contact reception staff.', cancelled: 'Your request is cancelled; no new keycard has been authorized.', checkin: 'Your demo check-in is complete and your keycard is ready; welcome to Hotel Auri Basel!', checkout: 'Your identity is verified and your demo check-out is complete.', key: 'Your identity is verified; your demo keycard is authenticated and ready to collect.', expired: 'This verification expired; please start again or contact reception staff.' },
  de: { room: 'Wie lautet Ihre Zimmernummer?', lastName: 'Wie lautet Ihr Nachname?', firstName: 'Wie lautet Ihr Vorname?', passport: 'Wie lautet Ihre Passnummer? Sie können Buchstaben und Ziffern einzeln nennen.', card: 'Wie lauten die letzten vier Ziffern Ihrer Reservierungskarte?', consent: 'Darf ich drei kurze Sprachproben lokal für spätere Demo-Verifizierungen speichern? Sie können ja oder nein sagen.', denied: 'Ich kann diese Anfrage nicht autorisieren; bitte wenden Sie sich an die Rezeption.', cancelled: 'Ihre Anfrage wurde abgebrochen; keine neue Schlüsselkarte wurde freigegeben.', checkin: 'Ihr Demo-Check-in ist abgeschlossen und Ihre Schlüsselkarte ist bereit; willkommen im Hotel Auri Basel!', checkout: 'Ihre Identität wurde verifiziert und der Demo-Check-out ist abgeschlossen.', key: 'Ihre Identität wurde verifiziert; Ihre Demo-Schlüsselkarte ist authentifiziert und bereit zur Abholung.', expired: 'Die Verifizierung ist abgelaufen; bitte beginnen Sie erneut oder wenden Sie sich an die Rezeption.' },
  fr: { room: 'Quel est votre numéro de chambre ?', lastName: 'Quel est votre nom de famille ?', firstName: 'Quel est votre prénom ?', passport: 'Quel est votre numéro de passeport ?', card: 'Quels sont les quatre derniers chiffres de votre carte de réservation ?', consent: 'Puis-je enregistrer localement trois courts échantillons vocaux pour vos prochaines vérifications de démonstration ? Dites oui ou non.', denied: 'Je ne peux pas autoriser cette demande ; veuillez contacter la réception.', cancelled: 'Votre demande est annulée ; aucune nouvelle carte n’a été autorisée.', checkin: 'Votre arrivée de démonstration est terminée et votre carte est prête ; bienvenue à Hotel Auri Basel !', checkout: 'Votre identité est vérifiée et votre départ de démonstration est terminé.', key: 'Votre identité est vérifiée ; votre carte de démonstration est authentifiée et prête à être récupérée.', expired: 'Cette vérification a expiré ; recommencez ou contactez la réception.' },
  it: { room: 'Qual è il numero della sua camera?', lastName: 'Qual è il suo cognome?', firstName: 'Qual è il suo nome?', passport: 'Qual è il numero del suo passaporto?', card: 'Quali sono le ultime quattro cifre della carta della prenotazione?', consent: 'Posso registrare localmente tre brevi campioni vocali per le future verifiche dimostrative? Dica sì o no.', denied: 'Non posso autorizzare questa richiesta; si rivolga alla reception.', cancelled: 'La richiesta è annullata; nessuna nuova tessera è stata autorizzata.', checkin: 'Il check-in dimostrativo è completato e la tessera è pronta; benvenuti all’Hotel Auri Basel!', checkout: 'La sua identità è verificata e il check-out dimostrativo è completato.', key: 'La sua identità è verificata; la tessera dimostrativa è autenticata e pronta per il ritiro.', expired: 'Questa verifica è scaduta; ricominci o contatti la reception.' },
};
const PHRASES = {
  en: ['The river flows gently through the city in the morning.', 'I enjoy a quiet walk and a warm welcome at the hotel.', 'Today I am looking forward to discovering the old town.'],
  de: ['Der Fluss fliesst am Morgen ruhig durch die Stadt.', 'Ich freue mich über einen Spaziergang und einen herzlichen Empfang.', 'Heute möchte ich die schöne Altstadt in Ruhe entdecken.'],
  fr: ['La rivière traverse doucement la ville au petit matin.', 'Je profite d’une promenade et d’un accueil chaleureux à l’hôtel.', 'Aujourd’hui je souhaite découvrir tranquillement la vieille ville.'],
  it: ['Il fiume attraversa tranquillamente la città al mattino.', 'Mi piace una passeggiata e un caloroso benvenuto in albergo.', 'Oggi vorrei scoprire con calma il centro storico.'],
};
function languageOf(language, text) {
  if (['de', 'gsw', 'rm'].includes(language) || /grüezi|zimmer|schlüssel|ich möchte/i.test(text)) return 'de';
  if (language === 'fr' || /bonjour|chambre|clé/i.test(text)) return 'fr';
  if (language === 'it' || /buongiorno|chiave|cognome/i.test(text)) return 'it';
  return 'en';
}
export function createReceptionWorkflow(frontDesk, voice, store, now = Date.now) {
  const sessions = new Map();
  const formProofs = new Map();
  const attempts = new Map();
  function startAllowed(client) {
    for (const [key, value] of attempts) if (value.expires <= now()) attempts.delete(key);
    const value = attempts.get(client) || { count: 0, expires: now() + 60000 };
    attempts.set(client, value); return ++value.count <= 10;
  }
  function prune() {
    for (const [key, s] of sessions) if (s.expires <= now()) { s.samples = []; if (s.registration) frontDesk.cancelCheckIn(s.registration.token); sessions.delete(key); }
    for (const [key, s] of formProofs) if (!sessions.has(s.token) || s.finished) formProofs.delete(key);
    while (sessions.size >= 64) { const key = sessions.keys().next().value; const s = sessions.get(key); s.samples = []; if (s.registration) frontDesk.cancelCheckIn(s.registration.token); sessions.delete(key); }
  }
  const sessionId = () => randomBytes(32).toString('hex');
  const event = (s, more = {}) => ({ token: s.token, handled: true, privateHistory: true, replyLanguage: s.lang, receiptToken: s.receiptToken || '', ...more });
  const ask = (s, field) => { s.stage = field; return event(s, { question: WORDS[s.lang][field], stage: field, verifying: !s.finished }); };
  function deny(s, reason) {
    s.finished = true; s.denied = true; s.capture = null; s.samples = []; s.checkpoint = ''; s.fields = {};
    if (s.registration) frontDesk.cancelCheckIn(s.registration.token);
    store?.log('authorization.denied', { session: store.sessionId(s.token), action: s.action, reason });
    return event(s, { reply: WORDS[s.lang].denied });
  }
  async function completed(s, result) {
    if (!result.body?.completed) return deny(s, 'completion_rejected');
    s.finished = true; s.capture = null; s.samples = []; s.fields = {}; s.receiptToken = result.body.receiptToken; s.expires = now() + 86400000;
    if (s.action === 'check_out') {
      const guest = frontDesk.guestSession(s.receiptToken);
      const deleted = await voice.delete(guest.guestId);
      store?.log('voice.enrollment_delete', { guestId: guest.guestId, deleted });
    }
    return event(s, { reply: WORDS[s.lang][s.action === 'check_in' ? 'checkin' : s.action === 'check_out' ? 'checkout' : 'key'], completed: result.body });
  }
  const capture = (s, purpose, index = 0) => {
    const requestId = sessionId(); s.capture = { requestId, purpose, index }; s.stage = 'capture'; s.form = false;
    const phrase = PHRASES[s.lang][purpose === 'enroll' ? index : Math.floor(Math.random() * 3)];
    return event(s, { reply: s.lang === 'de' ? `Bitte sprechen Sie nach mir: ${phrase}` : s.lang === 'fr' ? `Veuillez répéter après moi : ${phrase}` : s.lang === 'it' ? `Ripeta dopo di me: ${phrase}` : `Please repeat after me: ${phrase}`, capture: { requestId, purpose, sampleIndex: index, total: purpose === 'enroll' ? 3 : 1, prompt: phrase, minSeconds: 2.5, targetSeconds: 6, maxSeconds: 12 } });
  };
  async function authorize(s, proof) {
    if (!proof.body?.verified) return deny(s, 'authorization_rejected');
    if (s.form) {
      s.stage = 'authorized'; s.proof = proof.body.verificationToken;
      formProofs.set(s.proof, s);
      return event(s, { verified: true, verificationToken: s.proof });
    }
    return completed(s, frontDesk.complete({ action: s.action, verificationToken: proof.body.verificationToken }));
  }
  const active = s => sessions.get(s.token) === s && !s.finished && s.expires > now();
  async function fallback(s) {
    s.fallback = true;
    store?.log('authorization.details_fallback', { session: store.sessionId(s.token), action: s.action });
    return progress(s);
  }
  async function progress(s) {
    if (s.action === 'check_in') {
      for (const field of ['firstName', 'lastName']) if (!s.fields[field]) return ask(s, field);
      const candidate = frontDesk.checkInCandidate(s.fields.firstName, s.fields.lastName, s.fields.roomNumber);
      if (candidate.needRoom) return ask(s, 'room');
      if (candidate.error) return deny(s, 'reservation_identity_mismatch');
      if (!s.fields.passportNumber) return ask(s, 'passport');
      if (candidate.guest && candidate.guest.passport_number.toUpperCase() !== s.fields.passportNumber.toUpperCase()) return deny(s, 'reservation_passport_mismatch');
      if (!s.fields.cardLast4) return ask(s, 'card');
      const pending = frontDesk.prepareCheckIn(s.fields);
      if (pending.needRoom) return ask(s, 'room');
      if (pending.error) return deny(s, 'checkin_details_invalid_or_no_room');
      s.registration = pending; s.form = false;
      if (!voice.enabled) return completed(s, frontDesk.finishCheckIn(pending.token));
      return ask(s, 'consent');
    }
    if (!s.fields.roomNumber) return ask(s, 'room');
    if (!s.claim) {
      s.claim = frontDesk.claim(s.fields.roomNumber, s.action);
      if (!s.claim) return deny(s, 'inactive_or_unknown_stay');
    }
    if (!s.fallback && !s.voiceTried) {
      if (voice.enabled && s.claim.voiceEnrolledUntil && Date.parse(s.claim.voiceEnrolledUntil) > now()) return capture(s, 'verify');
      s.voiceTried = true; s.fallback = true;
    }
    if (!s.fields.lastName) return ask(s, 'lastName');
    if (!s.checkpoint) {
      const result = frontDesk.identify({ action: s.action, roomNumber: s.fields.roomNumber, lastName: s.fields.lastName }, s.client);
      if (result.status !== 200) return deny(s, 'identity_mismatch');
      s.checkpoint = result.body.checkpointToken; s.checkpointStage = 'passport';
    }
    if (s.checkpointStage === 'passport') {
      if (!s.fields.passportNumber) return ask(s, 'passport');
      const result = frontDesk.passport({ checkpointToken: s.checkpoint, passportNumber: s.fields.passportNumber });
      delete s.fields.passportNumber;
      if (result.status !== 200) return deny(s, 'passport_mismatch');
      s.checkpoint = result.body.checkpointToken; s.checkpointStage = 'card';
    }
    if (!s.fields.cardLast4) return ask(s, 'card');
    const result = frontDesk.card({ checkpointToken: s.checkpoint, cardLast4: s.fields.cardLast4 });
    if (!result.body.verified) return deny(s, 'card_mismatch');
    return authorize(s, result);
  }
  return {
    async form(input, client) {
      prune();
      let s = sessions.get(input.conversationToken);
      if (!input.conversationToken) {
        if (!startAllowed(client)) return { error: 'Too many reception attempts; please wait a minute or contact staff.', status: 429 };
        if (!['check_in', 'check_out', 'lockout'].includes(input.action)) return { error: 'Invalid reception action.', status: 400 };
        s = { token: sessionId(), action: input.action, client, lang: 'en', fields: {}, stage: 'identity', form: true, expires: now() + 600000 };
        sessions.set(s.token, s);
      } else if (!s || !active(s) || !s.form || s.client !== client) return { error: 'This form verification has expired.', status: 403 };
      const permitted = s.stage === 'firstName' ? ['firstName'] : s.stage === 'identity' ? ['firstName', 'lastName', 'roomNumber'] : s.stage === 'passport' ? ['passportNumber'] : s.stage === 'card' ? ['cardLast4'] : [];
      for (const field of permitted) if (typeof input[field] === 'string' && input[field].length <= 100) s.fields[field] = input[field].trim();
      return progress(s);
    },
    async completeForm(input) {
      const s = formProofs.get(input.verificationToken);
      if (!s || !active(s) || input.action !== s.action) return { error: 'Verify this request again.', status: 403 };
      formProofs.delete(input.verificationToken);
      return completed(s, frontDesk.complete(input));
    },
    cancel(token) {
      const s = sessions.get(token);
      if (s && !s.finished) { s.samples = []; s.capture = null; s.finished = true; if (s.registration) frontDesk.cancelCheckIn(s.registration.token); sessions.delete(token); }
    },
    async advance(token, text, language, client) {
      prune();
      let s = sessions.get(token); let action = intentOf(text); const lang = languageOf(language, text);
      if (s?.finished) {
        const guest = frontDesk.guestSession(s.receiptToken);
        const offered = extractFields(text);
        const changed = guest && ((offered.lastName && offered.lastName.toUpperCase() !== guest.lastName.toUpperCase()) || (offered.firstName && offered.firstName.toUpperCase() !== guest.firstName.toUpperCase()) || (offered.roomNumber && offered.roomNumber !== guest.roomNumber));
        if (changed) { sessions.delete(token); s = null; action ||= 'lockout'; }
        else if (s.denied && (action || /key|card|passport|verify/i.test(text))) return event(s, { reply: WORDS[s.lang].denied });
        else if (guest && guest.status === 'checked_out' && action === 'lockout') return event(s, { reply: s.lang === 'de' ? 'Sie haben bereits ausgecheckt; bitte wenden Sie sich an die Rezeption.' : `You have already checked out, ${guest.firstName}; please contact reception staff.` });
        else if (guest && s.awaitingReason && /lost|forgot|stolen|broken|not working|doesn.t work|verloren|vergessen|kaputt|perdu|perso/i.test(text)) { s = null; action = 'lockout'; }
        else if (guest && s.awaitingReason && /spare|extra|friend|someone else/i.test(text)) { s.awaitingReason = false; return event(s, { reply: WORDS[s.lang].denied }); }
        else if (guest && action === 'lockout') {
          s.awaitingReason = true;
          const recent = guest.lastKeycardIssuedAt && now() - Date.parse(guest.lastKeycardIssuedAt) < 120000;
          store?.log('keycard.repeat_requested', { guestId: guest.guestId, recent: !!recent, lastIssuedAt: guest.lastKeycardIssuedAt });
          return event(s, { reply: s.lang === 'de' ? 'Was ist mit Ihrer letzten Schlüsselkarte passiert?' : `I issued your demo keycard ${recent ? 'just now' : 'previously'}, ${guest.firstName}; what happened to that card?` });
        } else if (!action) { s.expires = now() + 86400000; return { ...event(s), handled: false }; }
        else s = null;
        if (!s && guest && !changed) {
          const newToken = sessionId(); s = { token: newToken, action, client, lang, fields: { roomNumber: guest.roomNumber }, stage: 'room', expires: now() + 600000 };
          sessions.set(newToken, s);
        }
      }
      if (!s) {
        if (!action) return token ? { token: '', handled: true, privateHistory: true, replyLanguage: lang, reply: WORDS[lang].expired } : null;
        if (!startAllowed(client)) return { token: '', handled: true, privateHistory: true, replyLanguage: lang, reply: 'Too many reception attempts; please wait a minute or contact staff.' };
        const newToken = sessionId(); s = { token: newToken, action, client, lang, fields: {}, stage: action === 'check_in' ? 'firstName' : 'room', expires: now() + 600000 };
        sessions.set(newToken, s);
      }
      if (/\b(cancel|stop|abbrechen|annuler|annulla)\b/i.test(text)) {
        if (s.registration) frontDesk.cancelCheckIn(s.registration.token);
        s.samples = []; s.capture = null; s.finished = true; sessions.delete(s.token); return { ...event(s, { reply: WORDS[s.lang].cancelled }), token: '' };
      }
      if (language && language !== 'auto') s.lang = lang;
      if (s.stage === 'capture' && !s.capture) return event(s, { reply: 'I am checking your voice sample; please wait.' });
      if (s.stage === 'capture') return event(s, { reply: 'Please finish the voice sample or stop the request first.', capture: { ...s.capture, sampleIndex: s.capture.index, total: s.capture.purpose === 'enroll' ? 3 : 1, prompt: PHRASES[s.lang][s.capture.index], minSeconds: 2.5, targetSeconds: 6, maxSeconds: 12 } });
      if (s.stage === 'consent') {
        if (/\b(yes|ja|oui|sì|si|agree|consent)\b/i.test(text) && !/\b(no|not|nein|non)\b/i.test(text)) { s.samples = []; s.retries = 0; store?.log('voice.consent_granted', { guestId: s.registration.guestId }); return capture(s, 'enroll'); }
        if (/\b(no|nein|non|decline|skip)\b/i.test(text)) { store?.log('voice.consent_declined', { guestId: s.registration.guestId }); return completed(s, frontDesk.finishCheckIn(s.registration.token)); }
        return ask(s, 'consent');
      }
      if (/\b(already verified|already authenticated)\b/i.test(text)) return ask(s, s.stage);
      const offeredFields = extractFields(text, s.stage);
      if (s.checkpoint && ['roomNumber', 'lastName', 'firstName'].some(key => offeredFields[key] && s.fields[key] && offeredFields[key].toUpperCase() !== s.fields[key].toUpperCase())) return deny(s, 'identity_changed_during_verification');
      Object.assign(s.fields, offeredFields);
      // Invalid passport/card answers terminate a fallback instead of collecting more fields.
      if ((s.stage === 'passport' && !s.fields.passportNumber) || (s.stage === 'card' && !s.fields.cardLast4)) return deny(s, 'invalid_detail_answer');
      return progress(s);
    },
    async samples(token, requestId, files, captureError = false) {
      const s = sessions.get(token);
      if (!s || s.finished || s.expires <= now() || !s.capture || s.capture.requestId !== requestId) return { error: 'Voice capture expired or was already used.', status: 403 };
      const purpose = s.capture.purpose, index = s.capture.index; s.capture = null; // Consume before any await: no concurrent replay.
      if (purpose === 'enroll') {
        if (captureError || files.length !== 1) { s.samples = []; return completed(s, frontDesk.finishCheckIn(s.registration.token)); }
        s.samples.push(files[0]);
        if (s.samples.length < 3) return capture(s, 'enroll', index + 1);
        try {
          const result = await voice.enroll(s.registration.guestId, s.samples); s.samples = [];
          if (!active(s)) { await voice.delete(s.registration.guestId); return { error: 'This request was cancelled or expired.', status: 403 }; }
          if (result.guest_id !== s.registration.guestId || result.status !== 'enrolled' || !(Date.parse(result.expires_at_utc) > now())) throw new Error('Invalid enrollment evidence');
          const final = await completed(s, frontDesk.finishCheckIn(s.registration.token, result.expires_at_utc));
          if (!final.completed) await voice.delete(s.registration.guestId);
          return final;
        } catch {
          s.samples = []; if (!active(s)) return { error: 'This request expired.', status: 403 }; s.retries++;
          if (s.retries <= 2) return capture(s, 'enroll', 0);
          store?.log('voice.enrollment_unavailable', { guestId: s.registration.guestId });
          return completed(s, frontDesk.finishCheckIn(s.registration.token));
        }
      }
      s.voiceTried = true;
      const result = captureError || files.length !== 1 ? { decision: 'fallback', reason: 'voice_capture_unavailable' } : await voice.verify(s.claim.guest_id, files);
      if (!active(s)) return { error: 'This request was cancelled or expired.', status: 403 };
      store?.log('voice.verification', { guestId: s.claim.guest_id, decision: result.decision, reason: result.reason, scores: result.evidence?.scores || [], policyVersion: result.evidence?.policy_version });
      if (result.decision === 'deny') return deny(s, 'voice_mismatch');
      if (result.decision === 'authorize') {
        const proof = frontDesk.authorizeVoice(s.claim.guest_id, s.action);
        return proof.body?.verified ? authorize(s, proof) : deny(s, 'stay_changed');
      }
      return fallback(s);
    },
  };
}

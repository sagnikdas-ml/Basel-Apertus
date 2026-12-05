import { isCancel } from './interaction-policy.js';
import { flowAside } from '../shared/dialogue.ts';
import { bookingReference } from './booking-reference.js';
import { receptionIntent } from './reception-prompts.js';
import { randomBytes } from 'node:crypto';

const words = { zero: '0', oh: '0', null: '0', one: '1', eins: '1', ein: '1', two: '2', zwei: '2', three: '3', drei: '3', four: '4', vier: '4', five: '5', fünf: '5', six: '6', sechs: '6', seven: '7', sieben: '7', eight: '8', acht: '8', nine: '9', neun: '9', zéro: '0', un: '1', deux: '2', trois: '3', quatre: '4', cinq: '5', sept: '7', huit: '8', neuf: '9', uno: '1', due: '2', tre: '3', quattro: '4', cinque: '5', sei: '6', sette: '7', otto: '8', nove: '9' };
function spokenDigits(text) { return text.toLowerCase().replace(/\b(zero|oh|null|one|eins|ein|two|zwei|three|drei|four|vier|five|fünf|six|sechs|seven|sieben|eight|acht|nine|neun|zéro|un|deux|trois|quatre|cinq|sept|huit|neuf|uno|due|tre|quattro|cinque|sei|sette|otto|nove)\b/giu, value => words[value.toLowerCase()]); }
function answerValue(field, text) {
  if (/\b(maybe|perhaps|guess|unsure|not|don.t|cannot|can.t|vielleicht|nicht|unsicher)\b/i.test(text)) return '';
  let value = text.trim().replace(/[.!?]+$/, '').trim();
  if (field === 'fullName') return value.replace(/^(?:my (?:full )?name is|i am|i'm|mein name ist|ich heiße|ich heisse|ich bin)\s+/i, '').trim();
  if (field === 'roomNumber' || field === 'cardLast4') {
    value = spokenDigits(value);
    const sequences = value.match(/\d(?:[\s-]*\d)*/g) || [];
    // Ambiguous answers (two different candidate numbers) must never match.
    return sequences.length === 1 ? sequences[0].replace(/\D/g, '') : '';
  }
  value = spokenDigits(value.replace(/^(?:(?:my )?(?:demo )?passport(?: number)?(?: is)?\s*|(?:meine? )?(?:demo[- ]?)?passnummer(?: ist)?\s*|(?:mon )?(?:numéro de )?passeport(?: est)?\s*|(?:il )?(?:numero (?:del |di )?)?(?:mio )?passaporto(?: è)?\s*)/i, '')).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{5,20}$/.test(value) ? value : '';
}
const questions = {
  fr: { identity: 'Quels sont votre numéro de chambre et votre nom de famille ?', room: 'Quel est votre numéro de chambre ?', name: 'Quel est votre nom de famille ?', passport: 'Quel est votre numéro de passeport ? Vous pouvez épeler les lettres et les chiffres.', card: 'Quels sont les quatre derniers chiffres de la carte utilisée pour votre réservation ?' },
  it: { identity: 'Quali sono il numero della sua camera e il suo cognome?', room: 'Qual è il numero della sua camera?', name: 'Qual è il suo cognome?', passport: 'Qual è il numero del suo passaporto? Può scandire lettere e cifre.', card: 'Quali sono le ultime quattro cifre della carta usata per la prenotazione?' },
  en: { identity: 'What is your room number and last name? You can use a booking reference instead of the room number.', room: 'What is your room number or booking reference?', name: 'What is your last name?', passport: 'What is your passport number? You can spell the letters and digits.', card: 'What are the last four digits of the card used for your reservation?' },
  de: { identity: 'Wie lauten Ihre Zimmernummer und Ihr Nachname?', room: 'Wie lautet Ihre Zimmernummer?', name: 'Wie lautet Ihr Nachname?', passport: 'Wie lautet Ihre Passnummer? Sie können die Buchstaben und Ziffern einzeln nennen.', card: 'Wie lauten die letzten vier Ziffern der Karte Ihrer Reservierung?' },
};
function surname(text, introductory = false) {
  const explicit = text.match(/(?:last name|surname|nachname|nom de famille|cognome)(?: is| ist| est| è)?\s+([\p{L}][\p{L}'’-]*)/iu);
  if (explicit) return explicit[1];
  const intro = text.match(/\b(?:my name is|i am|i'm|mein name ist|ich heiße|ich heisse|ich bin)\s+([\p{L}]+(?:\s+[\p{L}]+)?)(?=[,.!?]|\s+(?:and|und|i|ich)\b|$)/iu);
  if (intro) return intro[1].trim().split(/\s+/).at(-1);
  if (introductory || /\b(maybe|perhaps|not|don.t|unsure|vielleicht|nicht|unsicher|verified|authenticated)\b/i.test(text)) return '';
  const rest = spokenDigits(text).replace(/\b(?:my|the|room|number|is|and|last|name|surname|mein|meine|zimmer|zimmernummer|nachname|ist|und|chambre|numéro|mon|ma|nom|de|famille|est|et|camera|numero|il|la|mio|mia|cognome|è|e)\b/gi, '').replace(/[\d,.;!?-]/g, ' ').trim();
  return /^[\p{L}'’]+$/u.test(rest) ? rest : '';
}
export function createReceptionDialogue(frontDesk, now = Date.now, store) {
  const sessions = new Map();
  // Remember recently expired verification tokens so a late answer still gets the expiry notice.
  const expired = new Map();
  return {
    async advance(token, text, language, client, clear = false, voiceAuthenticated = false, authMode = '') {
      for (const [key, session] of sessions) if (session.expires <= now()) { sessions.delete(key); expired.set(key, now()); }
      for (const [key, at] of expired) if (now() - at > 3600000) expired.delete(key);
      if (clear && typeof token === 'string') { const old = sessions.get(token); frontDesk.revoke(old?.checkpointToken); frontDesk.revoke(old?.pendingVerificationToken); sessions.delete(token); return null; }
      const german = ['de', 'gsw', 'rm'].includes(language) || /\b(ich|mein|meine|zimmer|schlüssel|schluessel|ausgesperrt|einchecken|auschecken)\b/i.test(text);
      const preferred = german ? 'de' : language === 'fr' || /bonjour|chambre|clé|nom de famille/i.test(text) ? 'fr' : language === 'it' || /buongiorno|chiave|cognome|tessera/i.test(text) ? 'it' : 'en';
      let session = typeof token === 'string' ? sessions.get(token) : null;
      let intent = receptionIntent(text);
      if (session && !session.finished && bookingReference(text) && !/check[ -]?in|book (?:a |my )?room/i.test(text)) intent = '';
      let restartAction = '';
      if (session && !session.finished && intent && intent !== session.action) { frontDesk.revoke(session.checkpointToken); frontDesk.revoke(session.pendingVerificationToken); sessions.delete(token); session = null; }
      if (session?.finished) {
        const guest = frontDesk.guestSession(session.receiptToken);
        const explicitName = /last name|surname|my name is|nachname|mein name ist|nom de famille|cognome/i.test(text);
        const offeredName = voiceAuthenticated && !explicitName ? '' : surname(text, true);
        const offeredRoom = /\b(room|zimmer|chambre|camera)\b/i.test(text) ? answerValue('roomNumber', text) : '';
        const identityChanged = guest && ((offeredName && ![guest.lastName, guest.firstName].some(name => name.toUpperCase() === offeredName.toUpperCase())) || (offeredRoom && offeredRoom !== guest.roomNumber) || /\b(new guest|different guest|someone else|anderer gast)\b/i.test(text));
        if (identityChanged) {
          store?.log('session.identity_changed', { session: store.sessionId(token) });
          sessions.delete(token); session = null; restartAction = 'lockout';
        } else if (guest && voiceAuthenticated && intent) {
          if (/spare|extra|friend|someone|ersatz.*freund/i.test(text)) return { token, handled: true, receiptToken: session.receiptToken, privateHistory: true, reply: 'Please ask reception staff for an additional card for another person.' };
          const completed = await frontDesk.voiceAction(session.receiptToken, intent);
          if (completed.body.secondFactorRequired) { session.pendingVerificationToken = completed.body.verificationToken; return { token, handled: true, receiptToken: session.receiptToken, privateHistory: true, secondFactor: completed.body, reply: 'Your voice is recognized. Please verify your email code.' }; }
          if (!completed.body.completed) return { token, handled: true, receiptToken: session.receiptToken, privateHistory: true, reply: 'Please contact reception staff for this request.' };
          session.receiptToken = completed.body.receiptToken;
          session.awaitingCardReason = false;
          session.expires = now() + 86400000;
          return { token, handled: true, replyLanguage: session.lang, privateHistory: true, receiptToken: session.receiptToken, completed: completed.body,
            reply: intent === 'check_out' ? 'Your voice is recognized and your check-out is complete.' : 'Your voice is recognized and your keycard is ready.' };
        } else if (intent === 'lockout' && guest?.status === 'checked_out') {
          return { token, replyLanguage: session?.lang || preferred, receiptToken: session.receiptToken, handled: true, privateHistory: true, reply: session.lang === 'de' ? 'Sie haben bereits ausgecheckt; eine weitere Schlüsselkarte muss die Rezeption prüfen.' : `You have already checked out, ${guest.firstName}; reception staff must review any further keycard request.` };
        } else if (guest && (intent === 'lockout' || session.awaitingCardReason)) {
          const validReason = /lost|forgot|stolen|broken|not working|doesn.t work|verloren|vergessen|gestohlen|kaputt|defekt|perdu|volé|perso|rubat/i.test(text);
          if (session.awaitingCardReason && validReason) {
            store?.log('keycard.reauthentication_required', { session: store.sessionId(token), lastIssuedAt: guest.lastKeycardIssuedAt, reason: store.redact(text) });
            sessions.delete(token); session = null; restartAction = 'lockout';
          } else if (session.awaitingCardReason && /spare|extra|friend|someone|ersatz.*freund/i.test(text)) {
            session.awaitingCardReason = false;
            return { token, replyLanguage: session?.lang || preferred, receiptToken: session.receiptToken, handled: true, privateHistory: true, reply: 'I cannot authorize an extra keycard for another person; please speak with reception staff.' };
          } else if (intent === 'lockout') {
            session.awaitingCardReason = true; session.expires = now() + 86400000;
            const recent = guest.lastKeycardIssuedAt && now() - Date.parse(guest.lastKeycardIssuedAt) < 120000;
            store?.log('keycard.repeat_requested', { session: store.sessionId(token), lastIssuedAt: guest.lastKeycardIssuedAt, recent: !!recent });
            return { token, replyLanguage: session?.lang || preferred, receiptToken: session.receiptToken, handled: true, privateHistory: true, reply: session.lang === 'de' ? 'Sie haben bereits eine Schlüsselkarte erhalten; was ist mit dieser Karte passiert?' : recent ? `I issued your keycard just now, ${guest.firstName}; what happened to that card?` : `You already received a keycard, ${guest.firstName}; what happened to that card?` };
          } else return { token, replyLanguage: session?.lang || preferred, handled: false, receiptToken: session.receiptToken, privateHistory: true };
        } else if (!intent) {
          session.expires = now() + 86400000;
          return { token, replyLanguage: session?.lang || preferred, handled: false, receiptToken: session.receiptToken || '', privateHistory: true };
        } else { sessions.delete(token); session = null; }
      }
      if (session && language && language !== 'auto') session.lang = preferred;
      const fresh = !session;
      const nextAction = intent || restartAction;
      if (fresh) {
        // No task and no live verification: ordinary conversation goes to the receptionist model.
        // A late verification answer (digits or credential words) on an expired token still gets the notice.
        if (!nextAction) {
          const lateAnswer = typeof token === 'string' && expired.has(token) && /\d|passport|pass|name|surname|room|zimmer|chambre|camera|card|key|karte|schl/i.test(text);
          if (!lateAnswer) return null;
          expired.delete(token);
          return { token: '', handled: true, privateHistory: true, reply: german ? 'Die Überprüfung ist abgelaufen; bitte beginnen Sie erneut, es wurde keine Schlüsselkarte freigegeben.' : 'Verification expired; please start again, as no keycard has been authorized.' };
        }
        token = randomBytes(32).toString('hex');
        session = { action: nextAction, mode: authMode, stage: authMode === 'passport' ? 'passport_only' : 'identity', roomNumber: '', lastName: '', expires: now() + 600000, lang: preferred, finished: false };
        sessions.set(token, session);
      }
      const q = questions[session.lang];
      const ask = () => ({ token, stage: session.stage, replyLanguage: session.lang, handled: true, question: q[session.stage === 'identity' ? session.roomNumber || session.bookingReference ? 'name' : session.lastName ? 'room' : 'identity' : session.stage === 'passport_only' ? 'passport' : session.stage], action: session.action, privateHistory: true });
      const deny = () => {
        frontDesk.revoke(session.checkpointToken); frontDesk.revoke(session.pendingVerificationToken);
        Object.assign(session, { finished: false, stage: session.mode === 'passport' ? 'passport_only' : 'identity', roomNumber: '', lastName: '', bookingReference: '', checkpointToken: '', pendingVerificationToken: '' });
        return { token, replyLanguage: session.lang, handled: true, privateHistory: true, retry: true, retryPrompt: session.mode === 'passport' ? q.passport : q.identity, action: session.action, stage: session.stage,
          reply: session.lang === 'fr' ? 'La vérification a échoué ; réessayez avec votre chambre ou référence et votre nom, ou annulez.' : session.lang === 'it' ? 'La verifica non è riuscita; riprovi con camera o riferimento e cognome, oppure annulli.' : session.lang === 'de' ? 'Die Überprüfung ist fehlgeschlagen. Bitte nennen Sie Zimmer oder Buchungsnummer und Nachnamen erneut, oder brechen Sie ab.' : 'Verification failed; this request is not authorized yet. Please try your room or booking reference and surname again, choose another service, or cancel.' };
      };
      if (isCancel(text)) {
        frontDesk.revoke(session.checkpointToken); frontDesk.revoke(session.pendingVerificationToken);
        sessions.delete(token); return { token: '', handled: true, reply: session.lang === 'de' ? 'Die Überprüfung wurde abgebrochen; es wurde keine Schlüsselkarte freigegeben.' : 'Verification is cancelled; no keycard has been authorized.', privateHistory: true };
      }
      if (!fresh && (flowAside(text) || intent === session.action)) return ask();
      if (/\b(already verified|already authenticated|bereits verifiziert)\b/i.test(text)) return ask();
      let result;
      // The first turn of a passport-only session asks for the passport; the request text is not an answer.
      if (fresh && session.stage === 'passport_only') return ask();
      if (session.stage === 'passport_only') {
        const number = answerValue('passportNumber', text);
        if (!number) return ask();
        result = frontDesk.passportOnly({ action: session.action, passportNumber: number }, client);
        if (result.status !== 200) return deny();
        const completed = await frontDesk.complete({ action: session.action, verificationToken: result.body.verificationToken });
        if (completed.body.secondFactorRequired) { session.pendingVerificationToken = completed.body.verificationToken; return { token, handled: true, privateHistory: true, secondFactor: completed.body, reply: 'Your passport matches. Please verify the code sent to your registered email.' }; }
        if (!completed.body.completed) return deny();
        session.finished = true; session.receiptToken = completed.body.receiptToken; session.expires = now() + 86400000;
        return { token, handled: true, privateHistory: true, receiptToken: session.receiptToken, completed: completed.body, reply: session.action === 'check_out' ? 'Your passport matches. You are checked out and your room is free.' : 'Your passport matches. Your replacement keycard is ready.' };
      }
      if (session.stage === 'identity') {
        const reference = bookingReference(text);
        const roomNumber = reference ? '' : answerValue('roomNumber', text), lastName = surname(text, fresh);
        if (reference) session.bookingReference = reference;
        if (roomNumber) session.roomNumber = roomNumber;
        if (lastName) session.lastName = lastName;
        if ((!session.roomNumber && !session.bookingReference) || !session.lastName) return ask();
        result = frontDesk.identify({ action: session.action, mode: session.mode === 'card' ? 'card' : 'combo', roomNumber: session.roomNumber, bookingReference: session.bookingReference, lastName: session.lastName }, client);
        session.roomNumber = ''; session.lastName = '';
        if (result.status !== 200) return deny();
        session.stage = result.body.next === 'card' ? 'card' : 'passport'; session.checkpointToken = result.body.checkpointToken; return ask();
      }
      if (session.stage === 'passport') {
        const number = answerValue('passportNumber', text);
        if (!number) return ask();
        result = frontDesk.passport({ checkpointToken: session.checkpointToken, passportNumber: number });
        if (result.status !== 200) return deny();
        if (result.body.verified) {
          const completed = await frontDesk.complete({ action: session.action, verificationToken: result.body.verificationToken });
          if (completed.body.secondFactorRequired) { session.pendingVerificationToken = completed.body.verificationToken; return { token, handled: true, privateHistory: true, secondFactor: completed.body, reply: 'Your details match. Please verify the code sent to your registered email.' }; }
          if (!completed.body.completed) return deny();
          session.finished = true; session.receiptToken = completed.body.receiptToken; session.expires = now() + 86400000;
          return { token, handled: true, privateHistory: true, receiptToken: session.receiptToken, completed: completed.body, reply: session.action === 'check_out' ? 'Your backup details match. You are checked out and your room is free.' : 'Your backup details match. Your replacement keycard is ready.' };
        }
        session.stage = 'card'; session.checkpointToken = result.body.checkpointToken; return ask();
      }
      const suffix = answerValue('cardLast4', text);
      if (!/^\d{4}$/.test(suffix)) return ask();
      result = frontDesk.card({ checkpointToken: session.checkpointToken, cardLast4: suffix });
      session.finished = true; session.checkpointToken = '';
      if (!result.body.verified) return deny();
      const completed = await frontDesk.complete({ action: session.action, verificationToken: result.body.verificationToken });
      if (completed.body.secondFactorRequired) { session.pendingVerificationToken = completed.body.verificationToken; return { token, handled: true, privateHistory: true, secondFactor: completed.body, reply: 'Your details match. Please verify the code sent to your registered email.' }; }
      if (!completed.body.completed) return deny();
      session.receiptToken = completed.body.receiptToken; session.expires = now() + 86400000;
      const reply = session.lang === 'fr' ? session.action === 'check_out' ? 'Votre identité est vérifiée et votre départ est terminé.' : 'Votre identité est vérifiée ; votre carte est authentifiée et prête à être récupérée.' : session.lang === 'it' ? session.action === 'check_out' ? 'La sua identità è verificata e il check-out è completato.' : 'La sua identità è verificata; la tessera è autenticata e pronta per il ritiro.' : session.action === 'check_out' ? session.lang === 'de' ? 'Ihre Identität wurde verifiziert und der Check-out ist abgeschlossen.' : 'Your identity is verified and your check-out is complete.' : session.lang === 'de' ? 'Ihre Identität wurde verifiziert; Ihre Schlüsselkarte ist authentifiziert und kann abgeholt werden.' : 'Your identity is verified; your keycard is now authenticated and ready for you to collect.';
      return { token, replyLanguage: session?.lang || preferred, handled: true, reply, completed: completed.body, receiptToken: completed.body.receiptToken, privateHistory: true };
    },
  };
}

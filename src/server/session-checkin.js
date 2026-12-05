import { parseGuestName } from './guest-name.js';
import { flowAside, switchConsent, preferredName } from '../shared/dialogue.ts';
import { validEmail } from './email-otp.js';
import { bookingReference } from './booking-reference.js';
import { interactionGuard, isRepeat, isCancel, looksLikeQuestion } from './interaction-policy.js';
import { receptionIntent } from './reception-prompts.js';
const clean = value => String(value || '').normalize('NFKC').trim();
export function advanceSessionCheckin(context, text, document, desk, options = {}) {
  const wants = receptionIntent(text) === 'check_in';
  if (!context.checkin && !wants) return null;
  if (context.checkin && receptionIntent(text) && !wants) return null;
  if (!context.checkin) context.checkin = { stage: 'passport' };
  const flow = context.checkin;
  const reference = bookingReference(text);
  if (reference) flow.bookingReference = reference;
  const ask = question => ({ token: '', handled: true, privateHistory: true, stage: flow.stage, action: 'check_in', question });
  if (isCancel(text)) { context.checkin = null; return { token: '', handled: true, privateHistory: true, reply: 'Check-in cancelled.' }; }
  if (flow.confirmIdName && flow.stage === 'full_name' && switchConsent(text)) {
    if (switchConsent(text) === 'yes') return acceptName(flow.idName);
    flow.confirmIdName = false; return ask('What full name would you like me to use?');
  }
  if (interactionGuard(text) || flowAside(text) || isRepeat(text) || (!wants && !document && looksLikeQuestion(text))) return ask(flow.stage === 'passport' ? 'Please scan your passport or Swiss ID to check in.' : flow.stage === 'full_name' ? flow.confirmIdName ? `The ID reads ${flow.idName}. May I use that name?` : 'What is your full name?' : flow.stage === 'email' ? 'Please type your email address in the panel.' : 'Please spell your first name and last name separately.');
  if (document?.name && interactionGuard(String(document.name))) document = { ...document, name: '' };
  if (flow.stage === 'passport') {
    if ((wants || reference) && !document) return ask('Please scan your passport or Swiss ID to check in.');
    const number = clean(document?.number || text).toUpperCase();
    if (!/^[A-Z0-9]{5,20}$/.test(number)) return ask('Please scan your passport or Swiss ID, then review the document number.');
    flow.document = number;
    const idName = parseGuestName(clean(document?.name));
    flow.idName = idName && idName.name.includes(' ') ? idName.name : '';
    flow.confirmIdName = !!flow.idName;
    flow.stage = 'full_name';
    return ask(flow.idName ? `The ID reads ${flow.idName}. May I use that name?` : 'What is your full name?');
  }
  if (flow.stage === 'email') {
    const email = text.trim().toLowerCase();
    if (!validEmail(email)) return ask('Please type a valid email address in the panel.');
    return finish(flow.name, email);
  }
  const corrected = text.replace(/^(?:yes|no)[,.]?\s+/i, '').replace(/^(?:the correct name is|it is|it's|that is|that's)\s+/i, '');
  const parsed = parseGuestName(preferredName(text) || corrected);
  if (!parsed) return ask('Please spell your first name and last name separately, saying only the name or letters.');
  let name = parsed.name;
  const partial = parsed.labelled && (!parsed.firstName || !parsed.lastName) || !parsed.labelled && !name.includes(' ');
  if (partial) {
    flow.confirmIdName = false;
    if (parsed.labelled) {
      if (parsed.firstName) flow.spelledFirst = parsed.firstName;
      if (parsed.lastName) flow.spelledLast = parsed.lastName;
    } else if (flow.spelledFirst) flow.spelledLast = name;
    else flow.spelledFirst = name;
    flow.stage = 'spelling';
    if (!flow.spelledFirst) return ask('Thank you. What is your first name? You can spell it one letter at a time.');
    if (!flow.spelledLast) return ask(`Thank you, ${flow.spelledFirst}. What is your last name? You can spell it one letter at a time.`);
    name = `${flow.spelledFirst} ${flow.spelledLast}`;
  }
  return acceptName(name);
  function acceptName(name) {
    flow.confirmIdName = false;
    if (options.requireEmail) { flow.name = name; flow.stage = 'email'; return ask('What email address should receive your verification codes? Please type it in the panel.'); }
    return finish(name, '');
  }
  function finish(name, email) {
    const completed = desk.demoCheckin(flow.document, name, flow.bookingReference, email);
    context.checkin = null;
    if (!completed.body.completed) return { token: '', handled: true, privateHistory: true, reply: completed.body.error };
    context.conversationToken = '';
    return { token: '', handled: true, privateHistory: true, receiptToken: completed.body.receiptToken, completed: completed.body,
      reply: `Welcome, ${name}. You are checked in to room ${completed.body.keycard.roomNumber}; your demo keycard is ready. Your booking reference is ${completed.body.bookingReference}.` };
  }
}

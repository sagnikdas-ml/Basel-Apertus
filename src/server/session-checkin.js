import { requestedRoomClass } from './room-layout.js';
import { parseGuestName } from './guest-name.js';
import { flowAside, switchConsent, preferredName } from '../shared/dialogue.ts';
import { bookingReference } from './booking-reference.js';
import { interactionGuard, isRepeat, isCancel, looksLikeQuestion } from './interaction-policy.js';
import { receptionIntent } from './reception-prompts.js';
import { spokenEmail, spokenForm, validEmail } from './spoken-email.js';
import { spokenOtp } from '../shared/dialogue.ts';
const clean = value => String(value || '').normalize('NFKC').trim();
export async function advanceSessionCheckin(context, text, document, desk) {
  const wants = receptionIntent(text) === 'check_in';
  if (!context.checkin && !wants) return null;
  if (context.checkin && receptionIntent(text) && !wants) return null;
  if (!context.checkin) context.checkin = { stage: 'passport' };
  const flow = context.checkin;
  const roomClass = (wants || flow.stage === 'room_class' || /\b(?:prefer|class|upgrade|room)\b/i.test(text)) && requestedRoomClass(text);
  if (roomClass) flow.roomClass = roomClass;
  if (flow.stage === 'room_class') {
    if (isCancel(text)) { context.checkin = null; return { token: '', handled: true, privateHistory: true, reply: 'Check-in cancelled.' }; }
    if (roomClass) return finish(flow.name, flow.email);
    return { token: '', handled: true, privateHistory: true, stage: 'room_class', action: 'check_in', question: 'Would you prefer Standard, Deluxe or Suite?' };
  }
  const reference = bookingReference(text);
  if (reference) flow.bookingReference = reference;
  // The address or name being confirmed is sent back so the typed box can be prefilled with it.
  const prefill = () => flow.stage === 'email' ? (flow.pendingEmail || flow.emailOnFile || '') : flow.stage === 'full_name' && flow.confirmIdName ? (flow.idName || '') : '';
  const ask = question => ({ token: '', handled: true, privateHistory: true, stage: flow.stage, action: 'check_in', question, prefill: prefill() });
  if (isCancel(text)) { context.checkin = null; return { token: '', handled: true, privateHistory: true, reply: 'Check-in cancelled.' }; }
  // Email is required before check-in completes. It is captured by voice, read back and confirmed.
  // A new email must be proven by reading back the code sent to it. The code step comes before room choice.
  if (flow.stage === 'email_code') {
    if (interactionGuard(text)) return ask(codeQuestion());
    if (/\b(?:new code|resend|send (?:it |the code )?again)\b/i.test(text)) return afterEmailConfirmed();
    try { desk.codes.verify(flow.codeId, spokenOtp(text)); }
    catch (error) {
      if (/expired|Too many/i.test(error.message)) { flow.codeId = ''; flow.email = ''; flow.pendingEmail = ''; return askEmail(); }
      return ask(`${error.message} ${codeQuestion()}`);
    }
    flow.codeId = '';
    return afterEmail();
  }
  if (flow.stage === 'email') {
    if (interactionGuard(text)) return ask(emailQuestion());
    if (flow.pendingEmail) {
      if (switchConsent(text) === 'yes') { flow.email = flow.pendingEmail; flow.pendingEmail = ''; return afterEmailConfirmed(); }
      if (switchConsent(text) === 'no') { flow.pendingEmail = ''; flow.emailOnFile = ''; return askEmail(); }
      const corrected = spokenEmail(text);
      if (corrected) { flow.pendingEmail = corrected; return ask(`I have ${spokenForm(corrected)}. Is that correct?`); }
      return ask(`Please say yes or no, or type the correct address. Is ${spokenForm(flow.pendingEmail)} correct?`);
    }
    if (flow.emailOnFile && switchConsent(text) === 'yes') { flow.email = flow.emailOnFile; return afterEmailConfirmed(); }
    if (flow.emailOnFile && switchConsent(text) === 'no') { flow.emailOnFile = ''; return askEmail(); }
    const email = spokenEmail(text);
    if (!email) return ask(/\?|\b(?:why|what|how|which)\b/i.test(text) ? `Your email receives your check-in details and any verification codes for checkout or a replacement keycard. ${emailQuestion()}` : `I did not catch a valid email address. ${emailQuestion()}`);
    flow.pendingEmail = email;
    return ask(`I have ${spokenForm(email)}. Is that correct?`);
  }
  if (flow.confirmIdName && flow.stage === 'full_name' && switchConsent(text)) {
    if (switchConsent(text) === 'yes') return acceptName(flow.idName);
    flow.confirmIdName = false; return ask('What full name would you like me to use?');
  }
  if (interactionGuard(text) || flowAside(text) || isRepeat(text) || (!wants && !document && looksLikeQuestion(text))) return ask(flow.stage === 'passport' ? 'Please scan your passport or Swiss ID to check in.' : flow.stage === 'full_name' ? flow.confirmIdName ? `The ID reads ${flow.idName}. May I use that name?` : 'What is your full name?' : 'Please spell your first name and last name separately.');
  if (document?.name && interactionGuard(String(document.name))) document = { ...document, name: '' };
  if (flow.stage === 'passport') {
    if ((wants || reference) && !document) return ask('Please scan your passport or Swiss ID to check in.');
    const number = clean(document?.number || text).toUpperCase();
    if (!/^[A-Z0-9]{5,20}$/.test(number)) return ask('Please scan your passport or Swiss ID, then review the document number.');
    flow.document = number;
    const knownCustomer = desk.customerForDocument(number, flow.bookingReference);
    if (knownCustomer) {
      if (knownCustomer.bookingReference) flow.bookingReference = knownCustomer.bookingReference;
      flow.emailOnFile = validEmail(knownCustomer.email) ? knownCustomer.email : '';
      return acceptName(knownCustomer.name);
    }
    const idName = parseGuestName(clean(document?.name));
    flow.idName = idName && idName.name.includes(' ') ? idName.name : '';
    flow.confirmIdName = !!flow.idName;
    flow.stage = 'full_name';
    return ask(flow.idName ? `The ID reads ${flow.idName}. May I use that name?` : 'What is your full name?');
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
  async function acceptName(name) {
    flow.confirmIdName = false; flow.name = name;
    if (flow.email) return afterEmail();
    return askEmail();
  }
  function emailQuestion() {
    return flow.emailOnFile ? `I have ${spokenForm(flow.emailOnFile)} on file. Is that still correct?` : 'What email address should I use for your stay? Please say it slowly, saying "at" for the @ sign and "dot" for the full stop.';
  }
  function askEmail() {
    flow.stage = 'email'; flow.pendingEmail = '';
    return ask(emailQuestion());
  }
  // Only a new or changed address needs the code; an unchanged address on file was verified before.
  async function afterEmailConfirmed() {
    if (flow.email === flow.emailOnFile) return afterEmail();
    if (!desk.codes) return ask('Email verification is not available right now, so check-in cannot continue. Please ask reception staff for help.');
    try {
      const sent = await desk.codes.send(flow.email);
      flow.codeId = sent.id; flow.maskedEmail = sent.maskedEmail; flow.stage = 'email_code';
      return ask(codeQuestion());
    } catch (error) {
      flow.email = ''; flow.pendingEmail = '';
      return ask(`${error.message} ${emailQuestion()}`);
    }
  }
  function codeQuestion() {
    return `I have sent a four-digit code to ${flow.maskedEmail}. Please say the code one digit at a time.`;
  }
  function afterEmail() {
    if (flow.roomClass) return finish(flow.name, flow.email);
    flow.stage = 'room_class';
    return ask(`Thank you, ${flow.name}. Which room would you prefer: Standard, Deluxe, or a Suite?`);
  }
  async function finish(name, email) {
    if (!validEmail(email)) return askEmail();
    const completed = await desk.demoCheckin(flow.document, name, flow.bookingReference, email, flow.roomClass);
    if (!completed.body.completed && /rooms available/.test(completed.body.error || '')) {
      flow.name = name; flow.stage = 'room_class';
      return { token: '', handled: true, privateHistory: true, stage: 'room_class', action: 'check_in', question: completed.body.error };
    }
    context.checkin = null;
    if (!completed.body.completed) return { token: '', handled: true, privateHistory: true, reply: completed.body.error };
    context.conversationToken = '';
    return { token: '', handled: true, privateHistory: true, receiptToken: completed.body.receiptToken, completed: completed.body,
      reply: `Welcome, ${name}. You are checked in to room ${completed.body.keycard.roomNumber}; your ${completed.body.keycard.roomClass} room is ready. ${completed.body.keycard.directions} Enjoy your stay!` };
  }
}

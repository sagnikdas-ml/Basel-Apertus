import { bookingReference } from './booking-reference.js';
import { interactionGuard, isRepeat, isCancel, looksLikeQuestion } from './interaction-policy.js';
import { receptionIntent } from './reception-prompts.js';
const clean = value => String(value || '').normalize('NFKC').trim();
const comparable = value => clean(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const offeredName = text => clean(text).replace(/^(?:my (?:full )?name is|i am|i'm|mein name ist|ich bin)\s+/i, '').replace(/[.!?]+$/, '');
export const missingIdentityDocument = text =>
  /\b(?:lost|misplaced|forgot|missing|stolen|can't find|cannot find|don't have|do not have)\b.{0,60}\b(?:passport|swiss id|identity card|id card|document|id)\b|\b(?:no|without)\s+(?:valid\s+)?(?:passport|identity card|id card|document|id)\b/i.test(String(text));

export function advanceSessionCheckin(context, text, document, desk) {
  const wants = receptionIntent(text) === 'check_in';
  if (!context.checkin && !wants) return null;
  if (!context.checkin) context.checkin = { stage: 'passport' };
  const flow = context.checkin;
  const reference = bookingReference(text);
  if (reference) flow.bookingReference = reference;
  const ask = question => ({ token: '', handled: true, privateHistory: true, stage: flow.stage, action: 'check_in', question });
  if (isCancel(text)) { context.checkin = null; return { token: '', handled: true, privateHistory: true, reply: 'Check-in cancelled.' }; }
  if (flow.stage === 'passport' && !document && missingIdentityDocument(text)) {
    context.checkin = null;
    return {
      token: '',
      handled: true,
      privateHistory: true,
      reply: 'I understand. Without your passport or Swiss ID, I cannot complete automated check-in. Reception staff can help you review alternative verification options. You can still ask me other questions.'
    };
  }
  if (interactionGuard(text) || isRepeat(text) || (!wants && !document && looksLikeQuestion(text))) return ask(flow.stage === 'passport' ? 'Please scan your passport or Swiss ID to check in.' : flow.stage === 'full_name' ? 'What is your full name?' : 'Please spell your first name and last name separately.');
  if (document?.name && interactionGuard(String(document.name))) document = { ...document, name: '' };
  if (flow.stage === 'passport') {
    if ((wants || reference) && !document) return ask('Please scan your passport or Swiss ID to check in.');
    const number = clean(document?.number || text).toUpperCase();
    if (!/^[A-Z0-9]{5,20}$/.test(number)) return ask('Please scan your passport or Swiss ID, then review the document number.');
    flow.document = number;
    flow.idName = clean(document?.name).slice(0, 120);
    flow.stage = 'full_name';
    return ask(flow.idName ? `The ID reads ${flow.idName}. What is your full name?` : 'What is your full name?');
  }
  let name = offeredName(text);
  if (!/^[\p{L}\p{M} '’,.\-]{2,120}$/u.test(name)) return ask('Please spell your full name, saying first name and last name separately.');
  if (flow.stage === 'full_name' && (!flow.idName || comparable(name) !== comparable(flow.idName))) {
    flow.stage = 'spelling'; return ask('Please spell your full name, saying first name and last name separately.');
  }
  if (flow.stage === 'spelling') name = name.split(/[,;]+/).map(part => {
    const words = part.trim().split(/\s+/); return words.every(word => word.length === 1) ? words.join('') : part.trim();
  }).join(' ');
  const completed = desk.demoCheckin(flow.document, name, flow.bookingReference);
  context.checkin = null;
  if (!completed.body.completed) return { token: '', handled: true, privateHistory: true, reply: completed.body.error };
  context.conversationToken = '';
  return { token: '', handled: true, privateHistory: true, receiptToken: completed.body.receiptToken, completed: completed.body,
    reply: `Welcome, ${name}. You are checked in to room ${completed.body.keycard.roomNumber}; your demo keycard is ready. Your booking reference is ${completed.body.bookingReference}.` };
}

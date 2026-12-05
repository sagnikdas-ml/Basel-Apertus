import { cancelRequest, flowAside, preferredName, mentionedTask, switchConsent } from '../shared/dialogue.ts';
export const taskLabel = action => ({ check_in: 'check-in', check_out: 'checkout', lockout: 'replacement keycard', cancel_booking: 'booking cancellation' })[action] || 'reception';
export function activeFlow(context) {
  if (context?.otp?.status === 'pending') return { action: context.otp.action, stage: 'otp' };
  if (context?.checkin) return { action: 'check_in', stage: context.checkin.stage };
  if (context?.verifying && context.activeAction) return { action: context.activeAction, stage: context.stage };
  if (context?.pendingTask) return { action: context.pendingTask, stage: 'introduction' };
  return null;
}
export function flowControl(context, text, requestedAction) {
  const active = activeFlow(context);
  if (cancelRequest(text)) return { kind: 'cancel', active };
  if (context?.checkin?.confirmIdName && (switchConsent(text) || preferredName(text))) return null;
  const name = preferredName(text);
  if (name) return { kind: 'name', name, active };
  if (!active) return null;
  if (requestedAction && requestedAction !== active.action) return { kind: 'switch', active, action: requestedAction };
  if (context.switchOffer && switchConsent(text) === 'yes') return { kind: 'switch', active, action: context.switchOffer.action, fromOffer: true };
  if (context.switchOffer && switchConsent(text) === 'no') return { kind: 'decline-switch', active };
  if (active.stage === 'otp_wait' && (requestedAction === active.action || /^(?:please )?(?:continue|try again|send (?:the )?code|resend)(?: please)?[.!\s]*$/i.test(text.trim()))) return { kind: 'resume', action: active.action };
  if (requestedAction === active.action) return { kind: 'repeat', active };
  const kind = flowAside(text);
  const topic = mentionedTask(text);
  if (kind === 'question' && topic && topic !== active.action) return { kind: 'offer-switch', active, action: topic };
  return kind ? { kind, active } : null;
}
export function flowPrompt(context) {
  return context.pendingPrompt?.question || ({
    passport: 'Please scan your passport or Swiss ID, or type the document number.',
    full_name: 'What is your full name?', spelling: 'Please spell your first and last name separately.',
    email: 'Please type your email address in the panel.', identity: 'What is your room number or booking reference and last name?',
    card: 'What are the last four digits of the card used for your booking?',
    otp_wait: 'Say try again when you are ready to request a new code, or choose another service.',
    otp: 'Please say the six-digit code from your email, one digit at a time.',
    introduction: 'What is the full name on your booking?',
  })[activeFlow(context)?.stage] || 'Would you like to check in, check out, or replace a lost card?';
}
export function flowExplanation(context, missing = false) {
  const stage = activeFlow(context)?.stage;
  const explanations = {
    passport: missing ? 'You can use a Swiss ID instead, or type the document number if you have it. I cannot skip the document check.' : 'The document helps match this request to your booking. You can scan it or type its number.',
    full_name: 'I can use the name read from your ID. Please confirm it or tell me a correction.',
    spelling: 'The ID and spoken name differed. Spelling your name lets me use your preferred spelling.',
    email: 'Your email receives the verification codes for checkout and replacement keys. Please use an address you can access.',
    identity: 'Your room or booking reference and surname help me locate the right stay without sharing other guests’ details.',
    card: 'Only the last four digits are needed as a backup check. Please never give a full card number or PIN.',
    otp_wait: 'A short email cooldown prevents duplicate codes. Say try again when it has elapsed, or cancel or choose another service.',
    otp: 'The email code approves only this request. Check your inbox or spam folder; you can ask to resend the code after 60 seconds.',
    introduction: 'Your name helps me address you naturally; it does not replace identity verification.',
  };
  return `${explanations[stage] || 'I will guide you one step at a time.'} Your request is still open; you can cancel or choose another service.`;
}

// Public UI state: expose the current service, never private verification data.
export function currentTask(context, reception) {
  const active = activeFlow(context);
  if (active) return active.action;
  if (context?.service?.type === 'cancel') return 'cancel_booking';
  if (['offer-ticket', 'details', 'confirm-ticket'].includes(context?.service?.stage)) return 'support';
  if (!context && reception?.question) return reception.action || null;
  return null;
}

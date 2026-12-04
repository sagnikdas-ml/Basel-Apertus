import { introducedName, interactionGuard, looksLikeQuestion } from './interaction-policy.js';
const tasks = { check_in: 'I would like to check in', lockout: 'I lost my keycard', check_out: 'I would like to check out', cancel_booking: 'I would like to cancel my booking' };
export function establishName(context, text, action) {
  if (!context || context.channel < 0 || context.claimedName || context.voiceAuthenticated || context.verifying && context.stage !== 'introduction') return null;
  let name = introducedName(text);
  if (!name && context.awaitingName && !action && !looksLikeQuestion(text) && !interactionGuard(text) && /^[\p{L}\p{M} '’\-]{2,100}$/u.test(text.trim())) name = text.trim();
  if (!context.awaitingName && !action && !introducedName(text) && !/^(hi|hello|hey)[.!\s]*$/i.test(text.trim())) context.pendingNeed = text;
  if (action) { context.pendingTask = action; context.pendingTaskText = text; }
  if (!name) {
    context.awaitingName = true;
    if (context.pendingNeed) { const need = context.pendingNeed; context.pendingNeed = ''; return { taskText: need }; }
  return { reception: { token: '', handled: true, privateHistory: true, action, stage: 'introduction', question: 'I do not recognize your voice as an authenticated guest yet. What is your name?' } };
  }
  context.claimedName = name; context.awaitingName = false;
  const task = context.pendingTask; context.pendingTask = null;
  if (task) { const original = context.pendingTaskText; context.pendingTaskText = ''; return { taskText: /AURI[\s-]?[A-Z0-9]{4,12}/i.test(original || '') ? original : tasks[task] }; }
  if (context.pendingNeed) { const need = context.pendingNeed; context.pendingNeed = ''; return { taskText: need }; }
  return { reception: { token: '', handled: true, privateHistory: true, reply: `Hello, ${name}. How can I help you?` } };
}

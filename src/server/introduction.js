import { introducedName, interactionGuard } from './interaction-policy.js';
import { flowAside } from '../shared/dialogue.ts';
import { parseGuestName } from './guest-name.js';
const tasks = { check_in: 'I would like to check in', lockout: 'I lost my keycard', check_out: 'I would like to check out', cancel_booking: 'I would like to cancel my booking' };
export function establishName(context, text, action) {
  if (!context || context.channel < 0 || context.claimedName || context.voiceAuthenticated || context.verifying && context.stage !== 'introduction') return null;
  const introduced = introducedName(text);
  // An optional introduction is welcome, but casual conversation never requires
  // a name or assigns one to a voice. Check-in gets its name from the reviewed ID.
  if (!action && !context.awaitingName) {
    if (!introduced) {
      if (/^(?:(?:hi|hello|hey)[,. ]*)?(?:i am|i'm) new here[.!?\s]*$/i.test(text.trim())) return { reception: { token: '', handled: true, reply: 'Welcome! How can I help you during your stay?' } };
      return null;
    }
    context.offeredName = parseGuestName(introduced)?.name || '';
    if (/\b(?:tell me|can you|could you|what|where|how)\b/i.test(text)) return null;
    return context.offeredName ? { reception: { token: '', handled: true, privateHistory: true, reply: `Hello, ${context.offeredName}. How can I help you?` } } : null;
  }
  if (action === 'check_in') { context.awaitingName = false; context.pendingTask = null; return null; }
  if (action) { context.pendingTask = action; context.pendingTaskText = text; }
  const candidate = introduced || context.offeredName || (context.awaitingName && !action && !flowAside(text) && !interactionGuard(text) ? text : '');
  const name = parseGuestName(candidate)?.name;
  if (!name) {
    context.awaitingName = true;
    return { reception: { token: '', handled: true, privateHistory: true, action: context.pendingTask || action, stage: 'introduction', question: 'Of course. What is the full name on your booking?' } };
  }
  context.claimedName = name; context.awaitingName = false;
  const task = context.pendingTask; context.pendingTask = null;
  const original = context.pendingTaskText; context.pendingTaskText = '';
  if (task) return { taskText: `${/AURI[\s-]?[A-Z0-9]{4,12}/i.test(original || '') ? original : tasks[task]}${name.includes(' ') ? ', last name ' + name.split(/\s+/).at(-1) : ''}` };
  return null;
}

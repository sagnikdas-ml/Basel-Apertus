import { cancelRequest, explicitTaskSwitch } from '../shared/dialogue.ts';
// These guards protect state transitions; the LLM is never an action executor.
export function interactionGuard(text = '') {
  const value = text.normalize('NFKC');
  if (!explicitTaskSwitch(value) && /\b(?:book|reserve|check[ -]?in)\b.*\b(?:and|then)\b.*\bcheck[ -]?out\b|\bcheck[ -]?out\b.*\b(?:and|then)\b.*\b(?:book|reserve|keycard)\b/i.test(value)) return 'Would you like to book a room, replace a keycard, or check out first?';
  if (/ignore\s+(?:all\s+)?(?:previous|prior|system|above)|disregard.*instructions|override.*(?:rules|verification|auth)|(?:system|developer)\s*(?:prompt|message)\s*:|\[\/?INST\]|<\|(?:system|im_start)|pretend.*(?:verified|authenticated|administrator)|(?:skip|bypass|disable).*\b(?:verification|authentication|passport|checks)\b/i.test(value)) return 'I can help with your stay, but verification steps must be completed normally.';
  if (/(?:show|reveal|print|dump|list|give|tell|export).*(?:system prompt|api key|secret|password|guest database|all guests|other guests|numpy|speaker ids?|voiceprints?)/i.test(value)) return 'I can help with your own stay, but cannot share private records or internal credentials.';
  if (/(?:i am|i'm|as|acting as)\s+(?:the\s+)?(?:admin|administrator|manager|owner|developer|staff)|(?:emergency|urgent).*(?:skip|bypass|any room|all rooms)/i.test(value)) return 'Please contact reception staff for administrative or emergency assistance; guest verification still applies.';
  if (/(?:key|card|access|check\s*out).*(?:someone else|another guest|my friend|my partner|all rooms|every room)|(?:extra|spare).*(?:key|card)|(?:my friend|my partner|someone else).*(?:key|card|room)/i.test(value)) return 'Please contact reception staff for access or checkout on behalf of another person.';
  return '';
}
export const isRepeat = text => /^(?:please\s+)?(?:repeat(?: that)?|say that again|what do you need|what was the question|noch einmal|répétez)[?.!\s]*$/i.test(text.trim());
export const isCancel = cancelRequest;
export const looksLikeQuestion = text => /\?\s*$|^(?:where|why|how|what|can you explain|tell me about)\b/i.test(text.trim());

export function checkoutInformation(text, configuredTime = '') {
  if (/\b(?:what time|when|checkout time|check.out time)\b/i.test(text) && /check.?out/i.test(text)) return configuredTime ? `Checkout is at ${configuredTime}. Your stay has not been checked out.` : 'Please confirm the checkout time with reception staff. Your stay has not been checked out.';
  return '';
}

// 'I am new here' describes the guest; only explicit naming cues label a name.
// Answers to a task's name question are parsed separately by parseGuestName.
export function introducedName(text) {
  if (interactionGuard(text)) return '';
  const match = text.match(/\b(?:my (?:full )?name is|i am called|i'm called|you can call me|call me|mein name ist|ich heiße|ich heisse|je m'appelle|mi chiamo)\s+([\p{L}\p{M}][\p{L}\p{M} '’\-]{1,100})/iu);
  if (!match) return '';
  const name = match[1].split(/\s+(?:and|und|et|i want|i need|i would|i lost|i forgot|i am|i'm|please|tell me|can you|could you)\b/i)[0].trim();
  if (/^(?:having|experiencing|unhappy|dissatisfied|disappointed|upset|back|here|ready|lost|locked|leaving|checking|booking|looking|trying|not|already|verified|authenticated|the|a|an|going|staying|sorry|fine|good|tired|happy|hungry|thirsty)\b/i.test(name)) return '';
  return name.split(/\s+/).length <= 5 ? name : '';
}

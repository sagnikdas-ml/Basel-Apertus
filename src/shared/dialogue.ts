// Conversation controls are shared by voice OTP entry and the backend router.
// They select requests; they never authorize a room or keycard action.
export type ReceptionTask = 'check_in' | 'check_out' | 'lockout';
const clean = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[’']/g, "'").replace(/\bcheck[- ]?in\b/g, 'check in').replace(/\bcheck[- ]?out\b/g, 'check out').replace(/[,.!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
const filler = (text: string) => text.replace(/^(?:(?:actually|okay|ok|well|please|instead|yes|no|sorry)\s+)+/, '').replace(/(?:\s+(?:please|thanks|thank you|instead|now))+$/, '');
function task(text: string): ReceptionTask | '' {
  const value = filler(text).replace(/^(?:i (?:want|would like|need|prefer) to|i'd like to|can we|could we|can i|could i|let's|help me)\s+/, '');
  if (/^(?:check (?:me )?out|leave (?:the hotel|now))$/.test(value)) return 'check_out';
  if (/^(?:check (?:me )?in|book (?:me )?(?:a )?room|reserve (?:a )?room)$/.test(value)) return 'check_in';
  if (/^(?:(?:i (?:have |had )?|i've )?(?:lost|misplaced) my (?:room |hotel |access )?(?:card|keycard|key card|key)|my (?:room |hotel |access )?(?:card|keycard|key card|key) (?:is|was|got|gets|has gotten|has been) (?:lost|stolen|broken)|(?:i need|i want|i would like|i'd like) a (?:replacement|new) (?:room |hotel |access )?(?:card|keycard|key))$/.test(value)) return 'lockout';
  if (/^(?:(?:replace|replacing) (?:my |the )?(?:lost )?(?:room )?(?:card|key|keycard|key card)|lost (?:room )?(?:card|key|keycard|key card)|(?:get )?a replacement (?:card|key|keycard))$/.test(value)) return 'lockout';
  return '';
}
// A correction names an old task and a desired task; only the desired clause
// is routed. Negating check-in must not negate a following request for a lost card.
function correctionContext(value: string): string {
  return value.replace(/^i (?:(?:accidentally|mistakenly) )?(?:said|selected|chose|entered|clicked|asked for) (?:check in|check out)(?: by mistake)? (?:(?:but|and) )?/, '')
    .replace(/^i (?:don't|do not) want (?:to |this |the )?(?:check in|check out)(?: anymore)? (?:(?:but|and|then) )?/, '')
    .replace(/^cancel (?:my |the )?(?:check in|check out|lost card|request) (?:(?:but|and|then) )?/, '');
}
export function explicitTaskSwitch(text: string): ReceptionTask | '' {
  let value = filler(clean(text));
  const before = value;
  value = correctionContext(value);
  value = filler(value).replace(/^(?:i )?(?:actually )?(?:meant|mean|wanted) (?:to )?/, '');
  value = value.replace(/ (?:instead of|rather than|not) (?:checking in|checking out|check in|check out|replacing (?:my )?(?:lost )?(?:card|keycard|key))$/, '');
  value = value.replace(/^(?:(?:i (?:want|would like|need) to|i'd like to|can we|could we|let's) )?(?:switch|change)(?: (?:my |the )?(?:task|request|service|workflow))? to /, '');
  return value !== before || /\binstead\b/i.test(text) ? task(value) : '';
}
export function cancelRequest(text: string): boolean {
  const original = filler(clean(text));
  const value = filler(correctionContext(original)).replace(/^(?:can we|could we|can you|could you) /, '');
  if (/\b(?:accidentally|mistakenly|by mistake)\b/.test(original) && /^i (?:(?:accidentally|mistakenly) )?(?:said|selected|chose|entered|clicked) (?:check in|check out)(?: by mistake)?$/.test(original)) return true;
  const cancellation = /^(?:cancel(?: (?:that|it|this|my request|request|my check in|my check out|check in|check out|the check in|the check out|the current request))?|stop(?: (?:the |my )?(?:check in|check out)(?: process)?)?|never ?mind|forget it|abbrechen|annuler|i (?:want|would like) to cancel(?: (?:that|it|my request))?|i(?:'ll| will) (?:check in|check out) later|i (?:don't|do not) want to (?:check in|check out)(?: anymore)?)$/;
  return cancellation.test(value) || cancellation.test(original);
}
export function mentionedTask(text: string): ReceptionTask | '' {
  if (/\b(?:lost|misplaced|replacement).{0,30}(?:card|key)|(?:card|key).{0,20}(?:lost|stolen|broken|not working)\b/i.test(text)) return 'lockout';
  if (/\bcheck[ -]?out\b/i.test(text) && !/what time|when|checkout time|check.out time/i.test(text)) return 'check_out';
  return '';
}
export function switchConsent(text: string): 'yes' | 'no' | '' {
  const value = clean(text).replace(/(?: (?:please|thanks|thank you))+$/, '');
  if (/^(?:yes|yes please|sure|okay|ok|go ahead|yes go ahead|yes switch|yes switch please|yes it is|yes (?:that.s|that is) (?:correct|right|me)|correct|that.s correct)$/.test(value)) return 'yes';
  if (/^(?:no|nope|no thanks|no thank you|keep (?:the )?(?:check in|check out)|continue (?:the )?(?:check in|check out))$/.test(value)) return 'no';
  return '';
}
export function preferredName(text: string): string {
  const match = text.trim().match(/^(?:(?:actually|please|okay)[, ]+)*(?:call me|you can call me|i prefer to be called|i(?: would|'d) like to be called|(?:change|update|correct) my (?:preferred )?name to)\s+([\p{L}\p{M}][\p{L}\p{M} '’\-]{0,59}?)(?:,? please)?[.!?]*$/iu);
  return match && match[1].trim().split(/\s+/).length <= 4 ? match[1].trim() : '';
}
export function flowAside(text: string): 'repeat' | 'explain' | 'missing' | 'social' | 'question' | 'choose' | '' {
  const value = clean(text);
  if (/^(?:actually )?(?:i (?:have |'ve )?changed my mind|i'd like to do something else|something else|a different service|what else can you do)$/.test(value)) return 'choose';
  if (/^i (?:need|want|would like)\b/.test(value)) return 'choose';
  if (/^(?:please )?(?:repeat(?: that)?|say that again|what do you need|what was the question|noch einmal|répétez)$/.test(value)) return 'repeat';
  if (/^(?:why|what is|what's|where (?:can|do) i find).*(?:need|ask|confirm|verification|passport|document|id|code|email|that|this)|^why$/.test(value)) return 'explain';
  if (/^(?:i (?:don't|do not) (?:have|know) it|i (?:can't|cannot) (?:find|remember) it|it(?:'s| is) not with me)$/.test(value)) return 'missing';
  if (/\b(?:don't have|do not have|can't find|cannot find|forgot|forgotten|lost|not with me|don't know|do not know)\b/.test(value) && /\b(?:passport|id|document|code|email|reference|room|number)\b/.test(value)) return 'missing';
  if (/^(?:(?:hello|hi|hey|thanks|thank you|okay|ok|yes|no|sure|good morning|good evening|how are you|hold on|one moment|just a moment|give me a moment)(?: very much| so much| please| thanks| thank you)?)$/.test(value)) return 'social';
  if (/^(?:where|why|how|what|when|is there|do you|can i ask|could i ask|can you (?:tell|explain)|could you (?:tell|explain)|tell me about)\b/.test(value) || /\?\s*$/.test(text)) return 'question';
  return '';
}
export function isOtpConversationControl(text: string): boolean {
  if (spokenOtp(text)) return false;
  return !!(explicitTaskSwitch(text) || cancelRequest(text) || flowAside(text) || preferredName(text) || /\b(?:check[ -]?in|check[ -]?out|book (?:a )?room|lost.*(?:key|card)|replace.*(?:key|card))\b/i.test(text));
}

// Scribe may return digits, spaced digits, or individual spoken digit words.
// Email codes are four characters (letters and digits). Spoken digits, letter words such as
// 'bravo' or 'kay', and single letters are accepted; anything else is rejected before verification.
const SPOKEN_CODE_WORDS: Record<string, string> = { zero:'0', one:'1', two:'2', three:'3', four:'4', five:'5', six:'6', seven:'7', eight:'8', nine:'9', eins:'1', zwei:'2', drei:'3', vier:'4', fünf:'5', sechs:'6', sieben:'7', acht:'8', neun:'9', alpha:'A', alfa:'A', bravo:'B', bee:'B', be:'B', charlie:'C', see:'C', sea:'C', delta:'D', dee:'D', echo:'E', foxtrot:'F', golf:'G', gee:'G', hotel:'H', juliet:'J', jay:'J', kilo:'K', kay:'K', lima:'L', el:'L', mike:'M', em:'M', november:'N', en:'N', papa:'P', pee:'P', quebec:'Q', cue:'Q', romeo:'R', are:'R', sierra:'S', ess:'S', tango:'T', tee:'T', uniform:'U', you:'U', victor:'V', vee:'V', whiskey:'W', xray:'X', ex:'X', yankee:'Y', why:'Y', zulu:'Z', zee:'Z' };
export function spokenOtp(text: string = '') {
  const answer = text.toLowerCase().trim().replace(/^(?:(?:my |the )?(?:verification |one[- ]time )?(?:code|otp)(?: is)?|it is|it's)\s*[:,-]?\s*/i, '').replace(/[.,;!?:-]/g, ' ');
  const code = answer.split(/\s+/).filter(Boolean).map(word => SPOKEN_CODE_WORDS[word] ?? word).join('').toUpperCase();
  return /^[A-Z0-9]{4}$/.test(code) ? code : '';
}

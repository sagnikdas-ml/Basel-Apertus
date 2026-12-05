import { validEmail } from './email-otp.js';

// Turns a spoken or transcribed address into an email string.
// "s a g n i k at gmail dot com" -> "sagnik@gmail.com". Returns '' when the result is not a valid address.
// Hyphens and commas in the transcript are separators between spelled letters; only a spoken
// "dash" or "hyphen" becomes a real hyphen.
const SYMBOLS = [
  [/\b(?:at sign|at the rate of|at the rate|at)\b/g, '@'],
  [/\b(?:dot|point|period|full stop)\b/g, '.'],
  [/\b(?:underscore)\b/g, '_'],
  [/\b(?:dash|hyphen|minus)\b/g, '-'],
];
const FILLERS = /\b(?:um+|uh+|so|altogether|okay|ok|the|and|it'?s|it is|is|my|email|e-?mail|address|please|that'?s|thats)\b/g;

export function spokenEmail(text = '') {
  let value = String(text).normalize('NFKC').toLowerCase().trim();
  value = value.replace(/^(?:(?:my |the )?(?:e-?mail(?: address)?)(?: is| would be)?|it'?s|it is)\s*[:,]?\s*/, '');
  value = value.replace(/[-,;:!?]/g, ' ');
  value = value.replace(FILLERS, ' ');
  for (const [pattern, symbol] of SYMBOLS) value = value.replace(pattern, ` ${symbol} `);
  value = value.replace(/\s+/g, '').replace(/\.$/, '');
  // Guests often say a name and then spell it ("Sharma, S-H-A-R-M-A"); keep one copy.
  const at = value.indexOf('@');
  if (at > 0) { let local = value.slice(0, at); let previous; do { previous = local; local = local.replace(/([a-z]{3,})\1/, '$1'); } while (local !== previous); value = local + value.slice(at); }
  return validEmail(value) ? value : '';
}

// Read-back form for the guest, for example "sagnik at gmail dot com".
export function spokenForm(email = '') {
  return String(email).replace(/@/g, ' at ').replace(/\./g, ' dot ').replace(/_/g, ' underscore ').replace(/-/g, ' dash ').replace(/\s+/g, ' ').trim();
}

export { validEmail };

// Guest's choice of verification method for checkout and replacement keys.
// Every method is followed by the email code; the choice only selects the first factor.
// Order matters: "room number, surname and passport" is the combo, not passport-only.
export const AUTH_MODES = ['voice', 'passport', 'card', 'combo'];
export function authModeChoice(text = '') {
  const value = String(text).normalize('NFKC').toLowerCase();
  // The alternate (passport, room number and surname) is only for a guest without their phone for the email code.
  if (/\b(?:phone|mobile|cell|forgot(?:ten)? (?:my |the )?(?:phone|mobile)|can(?:'|no)t (?:get|receive|access) (?:the |my )?(?:code|email))\b/.test(value)) return 'combo';
  if (/\b(?:voice|retry|try again)\b/.test(value)) return 'voice';
  if (/\b(?:card|digits|credit)\b/.test(value)) return 'card';
  if (/\b(?:room|combo|combination|surname|last name|booking|backup)\b|(?<!swiss )\bid\b/.test(value)) return 'combo';
  if (/\b(?:passport|swiss id|identity card)\b/.test(value)) return 'passport';
  return '';
}
// Voice is the default. Every other method is still offered and is chosen only when the guest asks for it.
export const AUTH_MODE_QUESTION = 'I will verify you by voice first, so please say a full sentence. The email code is sent to your phone; if you have forgotten your phone, tell me and I can verify you with your room number, surname and passport number instead. You can also cancel.';

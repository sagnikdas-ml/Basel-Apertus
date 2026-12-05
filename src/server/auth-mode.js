// Guest's choice of verification method for checkout and replacement keys.
// Every method is followed by the email code; the choice only selects the first factor.
// Order matters: "room number, surname and passport" is the combo, not passport-only.
export const AUTH_MODES = ['voice', 'passport', 'card', 'combo'];
export function authModeChoice(text = '') {
  const value = String(text).normalize('NFKC').toLowerCase();
  if (/\b(?:voice|retry|try again)\b/.test(value)) return 'voice';
  if (/\b(?:card|digits|credit)\b/.test(value)) return 'card';
  if (/\b(?:room|combo|combination|surname|last name|booking|backup)\b|(?<!swiss )\bid\b/.test(value)) return 'combo';
  if (/\b(?:passport|swiss id|identity card)\b/.test(value)) return 'passport';
  return '';
}
export const AUTH_MODE_QUESTION = 'How would you like to verify? You can say: your voice with an email code, your passport or Swiss ID number, your card’s last four digits with your room or booking and surname, or your room number, surname and passport number. You can also cancel.';

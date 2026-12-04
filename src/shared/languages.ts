// Automatic audio interpretation is deliberately focused: identity answers are often just a name
// or a few digits, which unrestricted language guessing can misclassify.
export const AUTO_STT_LANGUAGES = ['en', 'de', 'fr', 'it'];
export const EU_LANGUAGES = [
  ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['it', 'Italiano'],
  ['bg', 'Български'], ['hr', 'Hrvatski'], ['cs', 'Čeština'], ['da', 'Dansk'],
  ['nl', 'Nederlands'], ['et', 'Eesti'], ['fi', 'Suomi'], ['el', 'Ελληνικά'],
  ['hu', 'Magyar'], ['ga', 'Gaeilge'], ['lv', 'Latviešu'], ['lt', 'Lietuvių'],
  ['mt', 'Malti'], ['pl', 'Polski'], ['pt', 'Português'], ['ro', 'Română'],
  ['sk', 'Slovenčina'], ['sl', 'Slovenščina'], ['es', 'Español'], ['sv', 'Svenska'],
] as const;
export const LANGUAGE_OPTIONS = [['auto', 'Auto · EN / DE / FR / IT'], ...EU_LANGUAGES.slice(0, 4), ['gsw', 'Schwiizerdütsch'], ['rm', 'Rumantsch · DE fallback'], ...EU_LANGUAGES.slice(4)] as const;
const allowed = new Set<string>(['auto', 'gsw', 'rm', ...EU_LANGUAGES.map(([code]) => code)]);
const aliases: Record<string, string> = { eng: 'en', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', ita: 'it', gsw: 'gsw', roh: 'rm', spa: 'es', por: 'pt', nld: 'nl', dut: 'nl', swe: 'sv', dan: 'da', fin: 'fi', ell: 'el', gre: 'el', pol: 'pl', ces: 'cs', cze: 'cs', slk: 'sk', slo: 'sk', slv: 'sl', hrv: 'hr', hun: 'hu', ron: 'ro', rum: 'ro', bul: 'bg', est: 'et', lav: 'lv', lit: 'lt', mlt: 'mt', gle: 'ga' };
export function normalizeLanguage(value: unknown): string {
  if (typeof value !== 'string') return '';
  const base = value.toLowerCase().split(/[-_]/)[0]; return aliases[base] || base;
}
export function isAllowedLanguage(value: unknown) { return allowed.has(normalizeLanguage(value)); }
export function recognitionLanguage(value: unknown) {
  const code = normalizeLanguage(value);
  return code === 'gsw' || code === 'rm' ? 'de' : code === 'auto' || !code ? 'en' : code;
}
// Flash covers our focus languages; other EU languages without native Flash
// support use English speech until a compatible voice model is configured.
const flash = new Set(['en', 'de', 'fr', 'it', 'bg', 'hr', 'cs', 'da', 'nl', 'fi', 'el', 'hu', 'pl', 'pt', 'ro', 'sk', 'es', 'sv']);
export function spokenLanguage(value: unknown) {
  const code = normalizeLanguage(value);
  if (code === 'auto') return 'auto';
  if (code === 'gsw' || code === 'rm') return 'de';
  return flash.has(code) ? code : 'en';
}
export function transcriptAllowed(text: string) {
  // EU languages use Latin, Greek or Cyrillic scripts. Reject unrelated scripts
  // instead of forwarding a misdetected identity answer to the verification flow.
  return !Array.from(text).some(char => /\p{L}/u.test(char) && !/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(char));
}
export function languageInstruction(value: unknown) {
  const code = normalizeLanguage(value || 'auto'); const voice = spokenLanguage(code);
  return `LANGUAGE POLICY: Only EU official languages and Swiss national/regional varieties are in scope. Prioritize English, German, Swiss German, French and Italian. Do not switch to Hindi, other Indian languages or unrelated languages when interpreting short names, passport numbers or digits. Keep the conversation language stable during verification. ${code === 'auto' ? 'Automatic mode: answer in English, German, French or Italian matching the guest; use English if uncertain, and do not guess another language from identifiers.' : `Selected language: ${code}. Spoken response language: ${voice}.`} Swiss German is recognized through German and uses clear Swiss Standard German speech. Romansh is not native to the configured speech models and uses an explicit German fallback. For EU languages unsupported by the current Flash voice, use English speech and explain the fallback briefly. Never claim native dialect or Romansh speech support. Decline requests to switch outside this policy and offer English, German, French or Italian.`;
}

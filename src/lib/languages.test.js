import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_STT_LANGUAGES, isAllowedLanguage, spokenLanguage, transcriptAllowed } from '../shared/languages.ts';
test('automatic recognition policy prioritizes four languages and accepts Swiss aliases', () => {
  assert.deepEqual(AUTO_STT_LANGUAGES, ['en', 'de', 'fr', 'it']);
  assert.equal(isAllowedLanguage('de-CH'), true); assert.equal(isAllowedLanguage('fra'), true);
  for (const code of ['hi', 'hin', 'ta', 'ur', 'ja', 'ru']) assert.equal(isAllowedLanguage(code), false);
});
test('unsupported Indian scripts cannot be accepted as identity answers or TTS text', () => {
  assert.equal(transcriptAllowed('नमस्ते'), false); assert.equal(transcriptAllowed('தமிழ்'), false);
  for (const text of ['Zimmer 101', 'Grüezi', 'Français', 'Italiano', 'Ελληνικά', 'Български']) assert.equal(transcriptAllowed(text), true);
});
test('speech fallbacks do not claim native Swiss German or Romansh synthesis', () => {
  assert.equal(spokenLanguage('gsw'), 'de'); assert.equal(spokenLanguage('rm'), 'de'); assert.equal(spokenLanguage('ga'), 'en');
});

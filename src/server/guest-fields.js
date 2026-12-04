import { answerValue, surname } from './reception-dialogue.js';
export function intentOf(text) {
  if (/check[ -]?out|auschecken|départ.*hôtel|partenza.*hotel/i.test(text)) return 'check_out';
  if (/check[ -]?in|einchecken|would like (?:a|to book a) room|book a room|need a room|want to stay|enregistrer.*hôtel|arrivée.*hôtel/i.test(text)) return 'check_in';
  if (/(?:new|another|replacement|extra|spare) (?:room )?(?:key|card)|key[ -]?card|locked out|lockout|forgot.*key|lost.*key|carte.*chambre|clé|chiave|tessera|schlüssel|schluessel|ausgesperrt/i.test(text)) return 'lockout';
  return '';
}
export function extractFields(text, expected = '') {
  const result = {};
  const name = text.match(/\b(?:my name is|i am|i'm|mein name ist|ich heiße|ich heisse|je m'appelle|mi chiamo)\s+([\p{L}'’-]+)(?:\s+((?!(?:and|und|checking|check|want|would|here|et|e)\b)[\p{L}'’-]+))?/iu);
  if (name) { result.firstName = name[1]; if (name[2]) result.lastName = name[2]; }
  const explicitLast = text.match(/(?:last name|surname|nachname|nom de famille|cognome)(?: is| ist| est| è)?\s+([\p{L}'’-]+)/iu);
  if (explicitLast) result.lastName = explicitLast[1];
  const room = text.match(/(?:room(?: number)?|zimmer(?:nummer)?|chambre|camera)(?: is| ist| est| è)?\s*([\d\s-]{1,12})/i);
  if (room) result.roomNumber = room[1].replace(/\D/g, '');
  const passport = text.match(/\b[A-Z]{2}\d{7}\b/i); if (passport) result.passportNumber = passport[0].toUpperCase();
  const suffix = text.match(/(?:last four(?: digits)?|card (?:ends|ending)(?: in)?|card suffix|kartenziffern)\D{0,15}((?:\d[ -]*){4})(?!\d)/i);
  if (suffix) result.cardLast4 = suffix[1].replace(/\D/g, '');
  if (['room', 'identity'].includes(expected) && !result.roomNumber) {
    const roomValue = answerValue('roomNumber', text);
    if (/^\d{1,4}$/.test(roomValue)) result.roomNumber = roomValue;
  }
  if (['lastName', 'identity'].includes(expected) && !result.lastName) {
    const value = surname(text); if (value) result.lastName = value;
  }
  if (expected === 'firstName' && !result.firstName && /^[\p{L}'’-]{1,60}[.!?]?$/u.test(text.trim())) result.firstName = text.trim().replace(/[.!?]$/, '');
  if (expected === 'passport' && !result.passportNumber) result.passportNumber = answerValue('passportNumber', text);
  if (expected === 'card' && !result.cardLast4) result.cardLast4 = answerValue('cardLast4', text);
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value));
}

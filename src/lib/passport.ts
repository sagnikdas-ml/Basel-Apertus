export type IdentityReading = {
  number: string;
  source: 'mrz' | 'swiss-id' | 'label' | 'demo';
  documentType: string;
  numberChecksum: boolean | null;
};

export function mrzCheckDigit(value: string): string {
  const weights = [7, 3, 1];
  return String([...value].reduce((sum, char, i) => sum + (char === '<' ? 0 : /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 55) * weights[i % 3], 0) % 10);
}

// A reading is a proposed field, never evidence of document authenticity.
export function readIdentity(text: string): IdentityReading | null {
  const upper = text.toUpperCase();
  const lines = upper.split(/\r?\n/).map(line => line.replace(/\s/g, ''));
  const mrz: IdentityReading[] = [];
  const addMrz = (field: string, check: string, documentType: string) => {
    const number = field.replace(/<+$/, '');
    if (number && /^[A-Z0-9]+$/.test(number)) mrz.push({ number, source: 'mrz', documentType, numberChecksum: mrzCheckDigit(field) === check });
  };
  for (const raw of lines) {
    // OCR commonly reads the letter O in the three-letter nationality as zero.
    // Correct only that structural field, never characters in the ID number.
    const line = raw.length === 44 || raw.length === 36
      ? raw.slice(0, 10) + raw.slice(10, 13).replace(/0/g, 'O') + raw.slice(13)
      : raw;
    // TD3 passport (44 columns) / TD2 identity card (36 columns), second line.
    if ((line.length === 44 || line.length === 36) && /^[A-Z0-9<]{9}\d[A-Z<]{3}\d{6}\d[FM<]\d{6}\d/.test(line)) {
      addMrz(line.slice(0, 9), line[9], line.length === 44 ? 'Passport · TD3 MRZ' : 'Identity card · TD2 MRZ');
    }
    // TD1 identity card, first of three 30-column lines.
    if (line.length === 30 && /^[IAC][A-Z<][A-Z<]{3}[A-Z0-9<]{9}\d/.test(line)) {
      // Extended document numbers place their continuation in the optional area;
      // a filler check digit is deliberately not treated as a complete number.
      addMrz(line.slice(5, 14), line[14], 'Identity card · TD1 MRZ');
    }
  }
  const uniqueMrz = [...new Map(mrz.map(reading => [reading.number, reading])).values()];
  if (uniqueMrz.length > 1) return null;
  if (uniqueMrz.length === 1) return uniqueMrz[0];

  const unique = (values: string[]) => [...new Set(values)];
  const valid = (value: string) => /^[A-Z0-9]{5,20}$/.test(value) && /[0-9]/.test(value) && !/^\d{4}$/.test(value);
  // Swiss ID fronts have no MRZ. Look for a mixed letter/digit document token,
  // only after a Swiss heading has been detected; never interpret a date as ID.
  if (/SCHWEIZ|SWITZERLAND|SVIZZERA|SUISSE|SVIZRA/.test(upper)) {
    const tokens = unique((upper.match(/\b[A-Z0-9]{6,12}\b/g) || []).filter(value => /[A-Z]/.test(value) && /\d/.test(value)));
    if (tokens.length > 1) return null;
    if (tokens.length === 1) return { number: tokens[0], source: 'swiss-id', documentType: 'Swiss identity document · front', numberChecksum: null };
  }
  const labelled: string[] = [];
  const label = /(?:PASSPORT\s*(?:NO\.?|NUMBER|#)|DOCUMENT\s*(?:NO\.?|NUMBER|#)|IDENTITY\s*(?:CARD)?\s*(?:NO\.?|NUMBER|#)|ID\s*(?:NO\.?|NUMBER|#)|PASSNUMMER|AUSWEISNUMMER|NUM[ÉE]RO\s*(?:DU\s*)?(?:PASSEPORT|DOCUMENT))\s*[:.\-]?\s*([A-Z0-9]{5,20})\b/g;
  for (const match of upper.matchAll(label)) if (valid(match[1])) labelled.push(match[1]);
  const labels = unique(labelled);
  if (labels.length > 1) return null;
  if (labels.length === 1) return { number: labels[0], source: 'label', documentType: 'Printed document number', numberChecksum: null };
  const demo = unique(upper.match(/\b[A-Z]{2}\d{7}\b/g) || []);
  return demo.length === 1 ? { number: demo[0], source: 'demo', documentType: 'Demo document number', numberChecksum: null } : null;
}

export function passportCandidate(text: string): string { return readIdentity(text)?.number || ''; }

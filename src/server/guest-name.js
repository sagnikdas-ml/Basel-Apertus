const comparable = value => value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{M}]/gu, '');
const title = value => value[0].toLocaleUpperCase() + value.slice(1).toLocaleLowerCase();

// Parse only names and explicit spelling, locally. Never store the STT sentence
// (labels, fillers, and repeated pronunciation) as the guest's display name.
export function parseGuestName(text) {
  if (/\b(?:i am|i'm)\s+(?:new\b|here\b|visiting\b|interested\b|from\b|looking\b|having\b|not\b|ready\b|happy\b|hungry\b|thirsty\b|tired\b|fine\b|good\b|confused\b|upset\b|staying\b|back\b)/i.test(text)) return null;
  if (typeof text !== 'string' || text.length > 1000) return null;
  let hasSpelling = /\bspell(?:ed|ing)?\b/i.test(text);
  const collapse = value => {
    const join = run => { hasSpelling = true; return title(run.replace(/[^\p{L}\p{M}]/gu, '')); };
    // Join each hyphenated/dotted word before considering spaced letters, so
    // “S-A-G-N-I-K D-A-S” keeps the boundary between first and last name.
    return value.replace(/(?<![\p{L}\p{M}])(\p{L}(?:(?:\s*[-‐‑–]\s*|\.(?=\p{L}))\p{L})+)(?![\p{L}\p{M}])/gu, join)
      .replace(/(?<![\p{L}\p{M}])(\p{L}(?:\s+\p{L})+)(?![\p{L}\p{M}])/gu, join);
  };
  const part = raw => {
    let value = raw.trim().replace(/(?:[,. ]+\b(?:and|my|the)\b)+[,.!?;\s]*$/i, '').replace(/^(?:(?:um|uh|well|okay|so)[,. ]+)+/i, '');
    const spelled = value.match(/\b(?:is\s+)?spell(?:ed)?\s+(?:it\s+)?(?:out\b\s*)?(?:as\b\s*)?/i);
    if (spelled) value = value.slice(spelled.index + spelled[0].length);
    value = value.replace(/^(?:my (?:full )?name (?:is|is spelled as)|i am|i'm|mein name ist|ich bin|it is|it's|is)\b\s*|^[:=]\s*/i, '');
    value = value.replace(/(?:[,. ]+(?:and\s+)?(?:my|the))?[,.!?;\s]+$/i, '').trim();
    value = collapse(value).replace(/[,.;!?]/g, ' ').replace(/\s+/g, ' ').trim();
    if (hasSpelling) value = value.replace(/\s+and\s+/gi, ' ');
    const words = value.split(' ').filter(Boolean);
    const result = [];
    for (const word of words) {
      if (hasSpelling && result.length && comparable(result.at(-1)) === comparable(word)) continue;
      result.push(word);
    }
    value = result.join(' ');
    if (!/^[\p{L}\p{M}][\p{L}\p{M} '’\-]{0,119}$/u.test(value) || /\b(?:um|uh|first|last|second|spelled|spelling|is|my|the|and|please|said|meant|check|card|key|cancel|instead|want)\b/i.test(value)) return '';
    return value;
  };
  const labels = [...text.matchAll(/\b(?:(?:my|the)\s+)?(?:(first|given|last|second|family)\s+name|(?:sur)name)\b/gi)];
  let firstName = '', lastName = '';
  if (labels.length) {
    const prefix = text.slice(0, labels[0].index).replace(/\s+and\s*$/i, '').trim();
    if (/^(?:last|second|family)$/i.test(labels[0][1] || '') && prefix) firstName = part(prefix);
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i], raw = text.slice(label.index + label[0].length, labels[i + 1]?.index ?? text.length);
      const value = part(raw);
      if (!value) return null;
      if (/^(first|given)$/i.test(label[1] || '')) firstName = value;
      else lastName = value;
    }
    if (!firstName && !lastName) return null;
    return { name: [firstName, lastName].filter(Boolean).join(' '), firstName, lastName, labelled: true, hasSpelling };
  }
  const name = part(text);
  return name ? { name, firstName: '', lastName: '', labelled: false, hasSpelling } : null;
}

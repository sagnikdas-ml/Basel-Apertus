export function bookingReference(text = '') {
  return text.toUpperCase().match(/\bAURI[\s-]?([A-Z0-9]{4,12})\b/)?.[0].replace(/\s/g, '').replace(/^AURI-?/, 'AURI-') || '';
}

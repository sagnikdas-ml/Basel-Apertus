// Public-transport directions from the guest's fixed current location (Dreispitz, Basel).
// Times and lines come from the Swiss open transport API; nothing here is invented.
// The guest's location is a public stop, so no guest data is ever sent.
const API = 'https://transport.opendata.ch/v1';
const CURRENT = { id: '8500096', name: 'Dreispitz, Basel' };
const CACHE_MS = 60000;
const cache = new Map();

const SBB = { key: 'sbb', label: 'Basel SBB', query: '8500010' };
const BAD = { key: 'bad', label: 'Basel Bad Bf', query: '8500090' };
const AIRPORT = { key: 'airport', label: 'EuroAirport Basel', query: 'Basel EuroAirport' };
const DIRECTION_CUE = /\b(?:where|how|way|directions?|get to|go to|route|reach|find|walk|travel|take|getting)\b|wie komme|comment (?:aller|arriver)|chemin|come arrivo/i;
const ROOM_WORDS = /\b(?:room|zimmer|chambre|camera|floor|etage|étage|stock|piano)\b|\b\d{3}\b/i;

// Returns the destination the guest asked for, or null. A hotel named other than ours is reported as unknown.
export function destinationFor(text = '', env = {}) {
  const value = String(text).normalize('NFKC');
  if (!DIRECTION_CUE.test(value) || ROOM_WORDS.test(value)) return null;
  if (/\bfrom (?!here\b|dreispitz\b|my (?:location|current)\b|where i am\b)/i.test(value)) return { key: 'other-origin', label: 'that start' };
  // Swiss shorthand: HBf, Hbf, Bhf, Bf and Hauptbahnhof all mean SBB; Bad Bf is the Basel Badischer Bahnhof.
  if (/\b(?:bad(?:ischer)?\s*(?:bf|bhf|hbf|bahnhof)|basel bad)\b/i.test(value)) return BAD;
  if (/\b(?:euro ?airport|eap|airport|aeroport|aéroport|aeroporto|flughafen|flugplatz|mulhouse|flight)\b/i.test(value)) return AIRPORT;
  if (/\b(?:sbb|hbf|bhf|bf|hauptbahnhof|bahnhof|train station|railway station|main station|station|gare|stazione)\b/i.test(value)) return SBB;
  if (/\bhotel\b/i.test(value)) {
    const ours = /\b(?:auri|my hotel|our hotel|the hotel|this hotel)\b/i.test(value) || !/\bhotel\s+(?!auri)[a-z]/i.test(value);
    if (!ours) return { key: 'other-hotel', label: 'that hotel' };
    const lat = Number(env.HOTEL_LATITUDE), lon = Number(env.HOTEL_LONGITUDE);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !lat || !lon) return { key: 'hotel', label: 'Hotel Auri Basel', unconfigured: true };
    return { key: 'hotel', label: 'Hotel Auri Basel', query: `${lat},${lon}`, coordinate: { lat, lon } };
  }
  return null;
}

const minutes = iso => Math.round((Date.parse(iso.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) || 0) / 60000);
const clock = iso => new Date(iso.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
const duration = text => { const m = /^(\d+)d(\d{2}):(\d{2}):(\d{2})$/.exec(text || ''); return m ? Number(m[1]) * 1440 + Number(m[2]) * 60 + Number(m[3]) : 0; };
const lineName = journey => journey.category === 'T' ? `tram ${journey.number}` : journey.category === 'B' ? `bus ${journey.number}` : `train ${journey.name || journey.number || ''}`.trim();

export async function planRoute(destination, { fetchImpl = fetch, now = Date.now } = {}) {
  const hit = cache.get(destination.query);
  if (hit && hit.expires > now()) return hit.route;
  const url = `${API}/connections?from=${encodeURIComponent(CURRENT.id)}&to=${encodeURIComponent(destination.query)}&limit=1`;
  let data;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    data = await response.json();
  } catch { return null; }
  const connection = data?.connections?.[0];
  if (!connection || !connection.sections?.length) return null;
  const legs = connection.sections.map(section => section.journey
    ? { mode: section.journey.category === 'T' ? 'tram' : section.journey.category === 'B' ? 'bus' : 'train', line: lineName(section.journey), from: section.departure.station.name, to: section.arrival.station.name, departure: clock(section.departure.departure), arrival: clock(section.arrival.arrival) }
    : { mode: 'walk', from: section.departure?.station?.name || '', to: section.arrival?.station?.name || '', minutes: minutes(section.arrival?.arrival || '') - minutes(section.departure?.departure || '') });
  const first = connection.from.station.coordinate, last = connection.to.station.coordinate;
  const route = {
    minutes: duration(connection.duration), changes: connection.transfers || 0, departure: clock(connection.from.departure), arrival: clock(connection.to.arrival), legs,
    from: { name: CURRENT.name, lat: first.x, lon: first.y }, to: { name: destination.label, lat: destination.coordinate?.lat ?? last.x, lon: destination.coordinate?.lon ?? last.y },
  };
  cache.set(destination.query, { route, expires: now() + CACHE_MS });
  return route;
}

// Plain, short directions for the guest. Times are the live departure and arrival times.
export function directionSentences(route) {
  const rides = route.legs.filter(leg => leg.mode !== 'walk');
  const steps = rides.map((leg, i) => i === 0 ? `take the ${leg.line} at ${leg.departure} to ${leg.to}` : `change to the ${leg.line} at ${leg.from} and ride to ${leg.to}`);
  const way = steps.length ? `Start at Dreispitz and ${steps.join(', then ')}.` : `Walk from Dreispitz to ${route.to.name}.`;
  const changes = steps.length > 1 ? ` You change ${steps.length - 1 === 1 ? 'once' : (steps.length - 1) + ' times'}.` : '';
  return `${way}${changes} The trip takes about ${route.minutes} minutes and arrives at ${route.arrival}.`;
}

// Returns { reply, map } for a directions question, or null when the question is not about directions.
export async function directionsAnswer(text, { env = {}, fetchImpl, now } = {}) {
  const destination = destinationFor(text, env);
  if (!destination) return null;
  if (destination.key === 'other-origin') return { reply: 'I can plan routes from Dreispitz, where you are now. For another starting point, please use the SBB app or ask at reception.', map: null };
  if (destination.key === 'other-hotel') return { reply: 'I do not have the address of other hotels. Ask at reception or on the hotel’s website. From Dreispitz, I can give you the way to Basel SBB or to EuroAirport, and from there you can continue by tram or bus.', map: null };
  if (destination.unconfigured) return { reply: 'I do not have the exact location of our hotel configured yet, so I cannot give you a route to it right now. Please ask at reception.', map: null };
  const route = await planRoute(destination, { fetchImpl, now });
  if (!route) return { reply: `I could not get live public transport times to ${destination.label} just now. You can check the SBB app or timetable, or ask reception.`, map: null };
  const map = { title: `From Dreispitz to ${destination.label}`, from: route.from, to: route.to };
  return { reply: directionSentences(route), map };
}

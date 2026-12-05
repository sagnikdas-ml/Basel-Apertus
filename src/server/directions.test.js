import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionsAnswer, destinationFor } from './directions.js';

// Recorded response shape from the public transport API (Dreispitz to Basel SBB).
const recorded = {"connections":[{"from":{"station":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null},"arrival":null,"arrivalTimestamp":null,"departure":"2026-12-05T13:10:00+0100","departureTimestamp":1796472600,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":null,"departure":"2026-12-05T13:10:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null}},"to":{"station":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null},"arrival":"2026-12-05T13:17:00+0100","arrivalTimestamp":1796473020,"departure":null,"departureTimestamp":null,"delay":0,"platform":"H","prognosis":{"platform":null,"arrival":"2026-12-05T13:17:00+0100","departure":null,"capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null}},"duration":"00d00:07:00","transfers":0,"sections":[{"journey":{"name":"038252","category":"T","subcategory":null,"categoryCode":9,"number":"11","operator":"BLT","to":"Basel, St-Louis Grenze","passList":[{"station":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null},"arrival":null,"arrivalTimestamp":null,"departure":"2026-12-05T13:10:00+0100","departureTimestamp":1796472600,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":null,"departure":"2026-12-05T13:10:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null}},{"station":{"id":"8588776","name":"Basel, MParc","score":null,"coordinate":{"type":"WGS84","x":47.53879,"y":7.606583},"distance":null},"arrival":"2026-12-05T13:12:00+0100","arrivalTimestamp":1796472720,"departure":"2026-12-05T13:12:00+0100","departureTimestamp":1796472720,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":"2026-12-05T13:12:00+0100","departure":"2026-12-05T13:12:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8588776","name":"Basel, MParc","score":null,"coordinate":{"type":"WGS84","x":47.53879,"y":7.606583},"distance":null}},{"station":{"id":"8588778","name":"Basel, Münchensteinerstrasse","score":null,"coordinate":{"type":"WGS84","x":47.543107,"y":7.599505},"distance":null},"arrival":"2026-12-05T13:13:00+0100","arrivalTimestamp":1796472780,"departure":"2026-12-05T13:13:00+0100","departureTimestamp":1796472780,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":"2026-12-05T13:13:00+0100","departure":"2026-12-05T13:13:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8588778","name":"Basel, Münchensteinerstrasse","score":null,"coordinate":{"type":"WGS84","x":47.543107,"y":7.599505},"distance":null}},{"station":{"id":"8588071","name":"Basel, Peter-Merian","score":null,"coordinate":{"type":"WGS84","x":47.545327,"y":7.596163},"distance":null},"arrival":"2026-12-05T13:15:00+0100","arrivalTimestamp":1796472900,"departure":"2026-12-05T13:15:00+0100","departureTimestamp":1796472900,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":"2026-12-05T13:15:00+0100","departure":"2026-12-05T13:15:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8588071","name":"Basel, Peter-Merian","score":null,"coordinate":{"type":"WGS84","x":47.545327,"y":7.596163},"distance":null}},{"station":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null},"arrival":"2026-12-05T13:17:00+0100","arrivalTimestamp":1796473020,"departure":null,"departureTimestamp":null,"delay":0,"platform":"H","prognosis":{"platform":null,"arrival":"2026-12-05T13:17:00+0100","departure":null,"capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null}}],"capacity1st":null,"capacity2nd":null,"trip":{"id":".ojp-91-11.1.TA.9054.j26","date":"2026-12-05"}},"walk":null,"departure":{"station":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null},"arrival":null,"arrivalTimestamp":null,"departure":"2026-12-05T13:10:00+0100","departureTimestamp":1796472600,"delay":0,"platform":null,"prognosis":{"platform":null,"arrival":null,"departure":"2026-12-05T13:10:00+0100","capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8500096","name":"Basel, Dreispitz","score":null,"coordinate":{"type":"WGS84","x":47.53717,"y":7.60882},"distance":null}},"arrival":{"station":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null},"arrival":"2026-12-05T13:17:00+0100","arrivalTimestamp":1796473020,"departure":null,"departureTimestamp":null,"delay":0,"platform":"H","prognosis":{"platform":null,"arrival":"2026-12-05T13:17:00+0100","departure":null,"capacity1st":null,"capacity2nd":null},"realtimeAvailability":null,"location":{"id":"8578143","name":"Basel, Bahnhof SBB","score":null,"coordinate":{"type":"WGS84","x":47.548286,"y":7.590297},"distance":null}}}]}]};
const fakeFetch = async () => ({ ok: true, json: async () => recorded });
const failingFetch = async () => { throw new Error('offline'); };
const env = { HOTEL_LATITUDE: '47.5596', HOTEL_LONGITUDE: '7.5886' };

test('the destination is recognised from the guest wording', () => {
  assert.equal(destinationFor('where is the SBB station')?.key, 'sbb');
  assert.equal(destinationFor('how do I get to the airport from here')?.key, 'airport');
  assert.equal(destinationFor('directions to Hotel Auri', env)?.key, 'hotel');
  assert.equal(destinationFor('how do I get to hotel Euler', env)?.key, 'other-hotel');
  assert.equal(destinationFor('how do I get from the SBB to the hotel', env)?.key, 'other-origin');
  assert.equal(destinationFor('what time does the SBB open'), null);
  assert.equal(destinationFor('where is room 305'), null);
});

test('Swiss shorthand maps to the right station or airport', () => {
  for (const text of ['where is HBf', 'how do I get to the Hbf', 'way to Hauptbahnhof', 'where is the Bahnhof', 'how do I get to the gare', 'how do I get to Basel SBB']) assert.equal(destinationFor(text)?.key, 'sbb', text);
  for (const text of ['how do I get to Euro Airport', 'way to aeroporto', 'way to the Flughafen', 'where is the aéroport', 'how do I get to EAP', 'way to Basel-Mulhouse']) assert.equal(destinationFor(text)?.key, 'airport', text);
  for (const text of ['where is Bad Bf', 'how do I get to Bad Bhf', 'way to Badischer Bahnhof', 'where is Basel Bad']) assert.equal(destinationFor(text)?.key, 'bad', text);
});

test('a route from Dreispitz gives a short public transport answer and a map', async () => {
  const answer = await directionsAnswer('where is the SBB station', { env, fetchImpl: fakeFetch, now: () => 0 });
  assert.match(answer.reply, /Start at Dreispitz and take the tram 11 at 13:10 to Basel, Bahnhof SBB/);
  assert.match(answer.reply, /about 7 minutes/);
  assert.equal(answer.map.from.name, 'Dreispitz, Basel');
  assert.equal(answer.map.to.name, 'Basel SBB');
  assert.ok(answer.map.to.lat > 47.5 && answer.map.to.lon > 7.5);
});

test('missing live times are said plainly, without a map or invented route', async () => {
  const answer = await directionsAnswer('how do I get to the airport', { env, fetchImpl: failingFetch, now: () => 0 });
  assert.match(answer.reply, /could not get live public transport times/);
  assert.equal(answer.map, null);
});

test('other hotels and other starting points are not routed', async () => {
  assert.match((await directionsAnswer('how do I get to hotel Euler', { env, fetchImpl: fakeFetch })).reply, /do not have the address of other hotels/);
  assert.match((await directionsAnswer('how do I get from the airport to the hotel', { env, fetchImpl: fakeFetch })).reply, /plan routes from Dreispitz/);
});

test('our hotel is not routed until its location is configured', async () => {
  assert.match((await directionsAnswer('how do I get to Hotel Auri', { env: {}, fetchImpl: fakeFetch })).reply, /exact location of our hotel/);
});

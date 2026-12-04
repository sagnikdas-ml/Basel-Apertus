import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const ACTIONS = new Set(['check_in', 'check_out', 'lockout']);
const normalize = value => String(value).normalize('NFKC').trim().toUpperCase();
export function readDemoGuests() {
  const lines = readFileSync(new URL('./data/demo-guests.csv', import.meta.url), 'utf8').trim().split(/\r?\n/);
  const header = lines.shift().split(',');
  return lines.map(line => {
    const cells = line.split(',');
    if (cells.length !== header.length) throw new Error('Invalid demo fixture.');
    const row = Object.fromEntries(header.map((name, i) => [name, cells[i]]));
    // Passport-like values are generated test data; every row must stay marked synthetic.
    if (row.synthetic !== 'true' || !/^[A-Z]{2}\d{7}$/.test(row.passport_number) || !/^\d{4}$/.test(row.credit_card_last4)) throw new Error('Only clearly fictional demo records are supported.');
    return row;
  });
}
export function createFrontDesk(guests = readDemoGuests(), now = Date.now, store) {
  const records = guests.map(guest => ({ ...guest }));
  store?.hydrate(records);
  store?.save(records);
  const registrations = new Map();
  const rooms = [...new Set(records.map(guest => guest.room_number))].sort((a, b) => Number(a) - Number(b));
  const checkpoints = new Map();
  const proofs = new Map(), receipts = new Map(), attempts = new Map();
  const prune = () => { for (const map of [proofs, receipts, attempts, checkpoints, registrations]) for (const [key, value] of map) if (value.expires <= now()) map.delete(key); };
  const invalid = { status: 401, body: { error: 'We could not verify those details for this request. Please try again or ask reception staff.' } };
  const eligible = (guest, action) => action === 'check_in' ? guest.status === 'reserved' : guest.status === 'checked_in';
  const checkpoint = (guest, action, stage) => {
    const token = randomBytes(32).toString('hex');
    checkpoints.set(token, { guest, action, stage, expires: now() + 120000 });
    return token;
  };
  const proofFor = (guest, action) => {
    const token = randomBytes(32).toString('hex'); proofs.set(token, { guest, action, expires: now() + 120000 });
    return { status: 200, body: { verified: true, verificationToken: token, expiresInSeconds: 120 } };
  };
  return {
    claim(roomNumber, action) {
      prune(); const found = records.filter(guest => normalize(guest.room_number) === normalize(roomNumber) && eligible(guest, action));
      return found.length === 1 ? { ...found[0] } : null;
    },
    reservation(firstName, lastName, roomNumber = '') {
      prune(); const found = records.filter(guest => guest.status === 'reserved' && normalize(guest.first_name) === normalize(firstName) && normalize(guest.last_name) === normalize(lastName) && (!roomNumber || normalize(guest.room_number) === normalize(roomNumber)));
      return found.length === 1 ? { ...found[0] } : null;
    },
    checkInCandidate(firstName, lastName, roomNumber = '') {
      prune();
      const found = records.filter(guest => guest.status === 'reserved' && normalize(guest.first_name) === normalize(firstName) && normalize(guest.last_name) === normalize(lastName));
      if (found.length > 1 && !roomNumber) return { needRoom: true };
      const guest = found.find(row => !roomNumber || normalize(row.room_number) === normalize(roomNumber));
      if ((found.length || roomNumber) && !guest) return { error: true };
      return { guest: guest ? { ...guest } : null };
    },
    authorizeVoice(guestId, action) {
      prune(); const guest = records.find(row => row.guest_id === guestId);
      return guest && eligible(guest, action) ? proofFor(guest, action) : invalid;
    },
    markEnrollment(guestId, expiresAt) {
      const guest = records.find(row => row.guest_id === guestId);
      if (guest) { guest.voiceEnrolledUntil = expiresAt || null; store?.save(records); }
    },
    prepareCheckIn(input) {
      prune();
      if (!['firstName', 'lastName', 'passportNumber', 'cardLast4'].every(key => typeof input[key] === 'string' && input[key].trim()) || !/^[A-Z]{2}\d{7}$/.test(input.passportNumber) || !/^\d{4}$/.test(input.cardLast4) || ![input.firstName, input.lastName].every(name => /^[\p{L}][\p{L}'’ -]{0,59}$/u.test(name))) return { error: 'Please complete the required demo guest details.' };
      const candidates = records.filter(guest => guest.status === 'reserved' && normalize(guest.first_name) === normalize(input.firstName) && normalize(guest.last_name) === normalize(input.lastName));
      const existing = candidates.find(guest => !input.roomNumber || guest.room_number === input.roomNumber);
      if (candidates.length > 1 && !input.roomNumber) return { needRoom: true };
      if (input.roomNumber && !existing) return { error: 'We could not verify the reservation.' };
      if (candidates.length && (!existing || normalize(existing.passport_number) !== normalize(input.passportNumber) || existing.credit_card_last4 !== input.cardLast4)) return { error: 'We could not verify the reservation. Please contact reception staff.' };
      if (!existing && records.some(guest => normalize(guest.passport_number) === normalize(input.passportNumber))) return { error: 'We cannot complete this registration. Please contact reception staff.' };
      const occupied = new Set(records.filter(guest => guest.status !== 'checked_out').map(guest => guest.room_number));
      for (const pending of registrations.values()) occupied.add(pending.guest.room_number);
      const room = existing?.room_number || rooms.find(number => !occupied.has(number));
      if (!room || [...registrations.values()].some(pending => pending.guest.room_number === room)) return { error: 'No demo room is available for this check-in. Please contact reception staff.' };
      const guest = existing || { synthetic: 'true', guest_id: `DEMO-GUEST-${randomBytes(8).toString('hex')}`, first_name: input.firstName.trim(), last_name: input.lastName.trim(), room_number: room, passport_number: input.passportNumber, credit_card_last4: input.cardLast4, check_in: null, check_out: null, status: 'reserved' };
      const token = randomBytes(32).toString('hex'); registrations.set(token, { guest, isNew: !existing, expires: now() + 600000 });
      store?.log('checkin.pending', { guestId: guest.guest_id, roomNumber: room, walkIn: !existing });
      return { token, guestId: guest.guest_id, firstName: guest.first_name, roomNumber: room };
    },
    finishCheckIn(token, enrollmentExpiry = null) {
      prune(); const pending = registrations.get(token);
      if (!pending) return { status: 403, body: { error: 'The pending check-in expired. Please start again.' } };
      registrations.delete(token);
      if (pending.isNew) records.push(pending.guest);
      pending.guest.voiceEnrolledUntil = enrollmentExpiry;
      const proof = proofFor(pending.guest, 'check_in');
      return this.complete({ action: 'check_in', verificationToken: proof.body.verificationToken });
    },
    cancelCheckIn(token) { registrations.delete(token); },
    identify(input, client) {
      prune();
      if (!input || !ACTIONS.has(input.action) || !['roomNumber', 'lastName'].every(key => typeof input[key] === 'string' && input[key].trim() && input[key].length <= 100)) return { status: 400, body: { error: 'Please provide your room number and last name.' } };
      const limit = attempts.get(client) || { count: 0, expires: now() + 60000 };
      if (limit.count >= 6) return { status: 429, body: { error: 'Too many attempts. Please wait a minute or contact reception staff.' } };
      limit.count++; attempts.set(client, limit);
      const matches = records.filter(guest => normalize(guest.room_number) === normalize(input.roomNumber) && normalize(guest.last_name) === normalize(input.lastName) && eligible(guest, input.action));
      if (matches.length !== 1) { store?.log('verification.identity_failed', { action: input.action }); return invalid; }
      store?.log('verification.identity_matched', { guestId: matches[0].guest_id, action: input.action });
      return { status: 200, body: { next: 'passport', checkpointToken: checkpoint(matches[0], input.action, 'passport') } };
    },
    passport(input) {
      prune(); const pending = checkpoints.get(input?.checkpointToken);
      if (!pending || pending.stage !== 'passport') return { status: 403, body: { error: 'Verification is no longer valid. Start again with your room number and last name.' } };
      checkpoints.delete(input.checkpointToken);
      if (typeof input.passportNumber !== 'string' || normalize(input.passportNumber) !== normalize(pending.guest.passport_number) || !eligible(pending.guest, pending.action)) { store?.log('verification.passport_failed', { guestId: pending.guest.guest_id }); return invalid; }
      store?.log('verification.passport_matched', { guestId: pending.guest.guest_id });
      return { status: 200, body: { next: 'card', checkpointToken: checkpoint(pending.guest, pending.action, 'card') } };
    },
    card(input) {
      prune(); const pending = checkpoints.get(input?.checkpointToken);
      if (!pending || pending.stage !== 'card') return { status: 403, body: { error: 'Verification is no longer valid. Start again with your room number and last name.' } };
      checkpoints.delete(input.checkpointToken);
      if (typeof input.cardLast4 !== 'string' || !/^\d{4}$/.test(input.cardLast4) || input.cardLast4 !== pending.guest.credit_card_last4 || !eligible(pending.guest, pending.action)) { store?.log('verification.card_failed', { guestId: pending.guest.guest_id }); return invalid; }
      store?.log('verification.authenticated', { guestId: pending.guest.guest_id });
      return proofFor(pending.guest, pending.action);
    },
    verify(input, client) {
      prune();
      if (!input || !ACTIONS.has(input.action) || !['roomNumber', 'passportNumber', 'cardLast4'].every(key => typeof input[key] === 'string' && input[key].trim() && input[key].length <= 100) || !['lastName', 'fullName'].some(key => typeof input[key] === 'string' && input[key].trim() && input[key].length <= 100) || !/^\d{4}$/.test(input.cardLast4)) return { status: 400, body: { error: 'Complete all four verification fields; card suffix must contain exactly four digits.' } };
      const limit = attempts.get(client) || { count: 0, expires: now() + 60000 };
      if (limit.count >= 6) return { status: 429, body: { error: 'Too many verification attempts. Please wait a minute or contact reception staff.' } };
      limit.count++; attempts.set(client, limit);
      const match = records.filter(guest => (input.fullName ? normalize(guest.first_name + ' ' + guest.last_name) === normalize(input.fullName) : normalize(guest.last_name) === normalize(input.lastName)) && normalize(guest.room_number) === normalize(input.roomNumber) && normalize(guest.passport_number) === normalize(input.passportNumber) && guest.credit_card_last4 === input.cardLast4 && eligible(guest, input.action));
      if (match.length !== 1) return invalid;
      const token = randomBytes(32).toString('hex');
      proofs.set(token, { guest: match[0], action: input.action, expires: now() + 120000 });
      return { status: 200, body: { verified: true, verificationToken: token, expiresInSeconds: 120 } };
    },
    complete(input) {
      prune();
      const proof = proofs.get(input?.verificationToken);
      if (!proof || input.action !== proof.action) return { status: 403, body: { error: 'Verify your details again before completing this request.' } };
      proofs.delete(input.verificationToken); // Every authorization is single-use.
      if (!eligible(proof.guest, proof.action)) return { status: 409, body: { error: 'This request can no longer be completed. Please contact reception staff.' } };
      const timestamp = new Date(now()).toISOString();
      const stayDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now()));
      if (proof.action === 'check_in') { proof.guest.status = 'checked_in'; proof.guest.checkedInAt = timestamp; proof.guest.check_in = stayDate; proof.guest.checkedOutAt = null; }
      if (proof.action === 'check_out') { proof.guest.status = 'checked_out'; proof.guest.checkedOutAt = timestamp; proof.guest.check_out = stayDate; proof.guest.voiceEnrolledUntil = null; }
      const keycard = proof.action === 'check_out' ? null : { id: `DEMO-KEY-${randomBytes(5).toString('hex').toUpperCase()}`, roomNumber: proof.guest.room_number, label: 'DEMO ONLY — does not open a door' };
      if (keycard) { proof.guest.lastKeycardIssuedAt = timestamp; proof.guest.keycardIssueCount = (proof.guest.keycardIssueCount || 0) + 1; }
      store?.save(records);
      store?.log(`reception.${proof.action}`, { guestId: proof.guest.guest_id, roomNumber: proof.guest.room_number, keycardId: keycard?.id || null, keycardIssueCount: proof.guest.keycardIssueCount || 0 });
      const result = proof.action === 'check_in' ? 'The verified guest completed a simulated check-in; a demo keycard receipt was created.' : proof.action === 'check_out' ? 'The verified guest completed a simulated check-out; no payment was processed.' : 'The verified guest completed a room-lockout request; a replacement demo keycard receipt was created.';
      const receiptToken = randomBytes(32).toString('hex');
      receipts.set(receiptToken, { context: result, guest: proof.guest, expires: now() + 86400000 });
      return { status: 200, body: { completed: true, demo: true, action: proof.action, keycard, receiptToken } };
    },
    guestSession(receiptToken) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt) return null;
      const guest = receipt.guest;
      return { guestId: guest.guest_id, firstName: guest.first_name, lastName: guest.last_name, roomNumber: guest.room_number, status: guest.status, lastKeycardIssuedAt: guest.lastKeycardIssuedAt || null, keycardIssueCount: guest.keycardIssueCount || 0 };
    },
    context(receiptToken) {
      prune(); const receipt = typeof receiptToken === 'string' ? receipts.get(receiptToken) : null;
      if (!receipt) return '';
      const guest = receipt.guest;
      return `${receipt.context} CURRENT VERIFIED GUEST: first name ${guest.first_name}. Address this guest warmly by first name when natural, without repeating it in every reply. Current stay status: ${guest.status}. Observed check-in time: ${guest.checkedInAt || 'exact time not recorded; CSV date ' + guest.check_in}. Observed check-out time: ${guest.checkedOutAt || 'not recorded'}. Most recent demo keycard issued: ${guest.lastKeycardIssuedAt || 'none recorded'}; count: ${guest.keycardIssueCount || 0}. This memory is not authorization to issue another card. If checked_out, deny room access and direct to reception. Ask what happened to the previous card; any replacement requires fresh staged verification. Do not disclose passport, card digits, surname or room assignment.`;
    },
  };
}

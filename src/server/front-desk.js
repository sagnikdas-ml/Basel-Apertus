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
export function createFrontDesk(guests = readDemoGuests(), now = Date.now, store, options = {}) {
  const records = guests.map(guest => ({ ...guest }));
  store?.hydrate(records);
  store?.save(records);
  const secondFactorApproved = new Set();
  const checkpoints = new Map();
  const proofs = new Map(), receipts = new Map(), attempts = new Map();
  const prune = () => { for (const map of [proofs, receipts, attempts, checkpoints]) for (const [key, value] of map) if (value.expires <= now()) map.delete(key); };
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
    revoke(token) { checkpoints.delete(token); proofs.delete(token); },
    identify(input, client) {
      prune();
      if (!input || !ACTIONS.has(input.action) || !['lastName'].every(key => typeof input[key] === 'string' && input[key].trim() && input[key].length <= 100) || !['roomNumber', 'bookingReference'].some(key => typeof input?.[key] === 'string' && input[key].trim() && input[key].length <= 100)) return { status: 400, body: { error: 'Please provide your room number or booking reference and last name.' } };
      const limit = attempts.get(client) || { count: 0, expires: now() + 60000 };
      if (limit.count >= 6) return { status: 429, body: { error: 'Too many attempts. Please wait a minute or contact reception staff.' } };
      limit.count++; attempts.set(client, limit);
      const matches = records.filter(guest => (input.bookingReference ? normalize(guest.booking_reference || '') === normalize(input.bookingReference) : normalize(guest.room_number) === normalize(input.roomNumber)) && normalize(guest.last_name) === normalize(input.lastName) && eligible(guest, input.action));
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
      if (!pending.guest.credit_card_last4) return proofFor(pending.guest, pending.action);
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
      if (options.requireOtp && ['lockout', 'check_out'].includes(proof.action) && !secondFactorApproved.has(input.verificationToken)) { proof.expires = now() + 300000; return { status: 200, body: { secondFactorRequired: true, verificationToken: input.verificationToken, action: proof.action } }; }
      secondFactorApproved.delete(input.verificationToken);
      proofs.delete(input.verificationToken); // Every authorization is single-use.
      if (!eligible(proof.guest, proof.action)) return { status: 409, body: { error: 'This request can no longer be completed. Please contact reception staff.' } };
      const timestamp = new Date(now()).toISOString();
      if (proof.action === 'check_in') { proof.guest.status = 'checked_in'; proof.guest.checkedInAt = timestamp; proof.guest.checkedOutAt = null; }
      if (proof.action === 'check_out') { proof.guest.status = 'checked_out'; proof.guest.checkedOutAt = timestamp; }
      const keycard = proof.action === 'check_out' ? null : { id: `DEMO-KEY-${randomBytes(5).toString('hex').toUpperCase()}`, roomNumber: proof.guest.room_number, label: 'DEMO ONLY — does not open a door' };
      if (keycard) { proof.guest.lastKeycardIssuedAt = timestamp; proof.guest.keycardIssueCount = (proof.guest.keycardIssueCount || 0) + 1; }
      store?.save(records);
      store?.log(`reception.${proof.action}`, { guestId: proof.guest.guest_id, roomNumber: proof.guest.room_number, keycardId: keycard?.id || null, keycardIssueCount: proof.guest.keycardIssueCount || 0 });
      const result = proof.action === 'check_in' ? 'The verified guest completed a simulated check-in; a demo keycard receipt was created.' : proof.action === 'check_out' ? 'The verified guest completed a simulated check-out; no payment was processed.' : 'The verified guest completed a room-lockout request; a replacement demo keycard receipt was created.';
      const receiptToken = randomBytes(32).toString('hex');
      receipts.set(receiptToken, { context: result, guest: proof.guest, expires: now() + 86400000 });
      return { status: 200, body: { completed: true, demo: true, action: proof.action, bookingReference: proof.guest.booking_reference || '', keycard, receiptToken } };
    },
    cancelReservation(reference, name, document) {
      const guest = records.find(g => g.status === 'reserved' && normalize(g.booking_reference || '') === normalize(reference) && (normalize(`${g.first_name} ${g.last_name}`) === normalize(name) || normalize(g.last_name) === normalize(name)) && normalize(g.passport_number) === normalize(document));
      if (!guest) return false;
      guest.status = 'cancelled'; store?.save(records); store?.log('reception.booking_cancelled', { guestId: guest.guest_id }); return true;
    },
    demoCheckin(documentNumber, fullName, reference = '', email = '') {
      if (records.some(guest => guest.status === 'checked_in' && normalize(guest.passport_number) === normalize(documentNumber))) return { status: 409, body: { error: 'This document is already checked in. Please ask for a replacement keycard instead.' } };
      if (reference) {
        const reserved = records.find(guest => normalize(guest.booking_reference || '') === normalize(reference) && guest.status === 'reserved');
        if (!reserved || normalize(reserved.passport_number) !== normalize(documentNumber)) return invalid;
        if (email) reserved.email = email;
        const parts = fullName.trim().split(/\s+/); reserved.first_name = parts.slice(0, -1).join(' ') || parts[0]; reserved.last_name = parts.at(-1);
        if (records.some(guest => guest.status === 'checked_in' && guest.room_number === reserved.room_number)) return { status: 409, body: { error: 'Please contact reception for a new room assignment.' } };
        return this.complete({ action: 'check_in', verificationToken: proofFor(reserved, 'check_in').body.verificationToken });
      }
      const occupied = new Set(records.filter(guest => guest.status === 'checked_in').map(guest => guest.room_number));
      const room = Array.from({ length: 60 }, (_, i) => String(101 + i)).find(room => !occupied.has(room));
      if (!room) return { status: 409, body: { error: 'No demo rooms are available. Please contact reception.' } };
      const parts = fullName.trim().split(/\s+/);
      const guest = { guest_id: `session-${randomBytes(8).toString('hex')}`, email, booking_reference: `AURI-${randomBytes(4).toString('hex').toUpperCase()}`, first_name: parts.slice(0, -1).join(' ') || parts[0], last_name: parts.at(-1), room_number: room, passport_number: documentNumber, credit_card_last4: '', status: 'reserved', synthetic: 'true' };
      records.push(guest);
      return this.complete({ action: 'check_in', verificationToken: proofFor(guest, 'check_in').body.verificationToken });
    },
    guestForProof(verificationToken) {
      prune(); const proof = proofs.get(verificationToken); if (!proof) return null;
      const guest = proof.guest;
      return { guestId: guest.guest_id, firstName: guest.first_name, lastName: guest.last_name, email: guest.email || '', status: guest.status };
    },
    completeAfterOtp(verificationToken, action, guestId) {
      prune(); const proof = proofs.get(verificationToken);
      if (!proof || proof.guest.guest_id !== guestId || proof.action !== action) return { status: 403, body: { error: 'Verification expired. Please start again.' } };
      secondFactorApproved.add(verificationToken);
      try { return this.complete({ verificationToken, action }); } finally { secondFactorApproved.delete(verificationToken); }
    },
    voiceActionAfterOtp(receiptToken, action, guestId) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt || receipt.guest.guest_id !== guestId || !ACTIONS.has(action) || !eligible(receipt.guest, action)) return { status: 403, body: { error: 'The stay is no longer eligible for this request.' } };
      return this.completeAfterOtp(proofFor(receipt.guest, action).body.verificationToken, action, guestId);
    },
    voiceAction(receiptToken, action) {
      prune();
      const receipt = receipts.get(receiptToken);
      if (!receipt || !ACTIONS.has(action) || !eligible(receipt.guest, action)) return { status: 403, body: { error: 'Please contact reception staff for this request.' } };
      const proof = proofFor(receipt.guest, action);
      return this.complete({ action, verificationToken: proof.body.verificationToken });
    },
    guestSession(receiptToken) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt) return null;
      const guest = receipt.guest;
      return { guestId: guest.guest_id, bookingReference: guest.booking_reference || '', email: guest.email || '', firstName: guest.first_name, lastName: guest.last_name, roomNumber: guest.room_number, status: guest.status, lastKeycardIssuedAt: guest.lastKeycardIssuedAt || null, keycardIssueCount: guest.keycardIssueCount || 0 };
    },
    context(receiptToken) {
      prune(); const receipt = typeof receiptToken === 'string' ? receipts.get(receiptToken) : null;
      if (!receipt) return '';
      const guest = receipt.guest;
      return `${receipt.context} CURRENT VERIFIED GUEST: first name ${guest.first_name}. Address this guest warmly by first name when natural, without repeating it in every reply. Current stay status: ${guest.status}. Observed check-in time: ${guest.checkedInAt || 'exact time not recorded; CSV date ' + guest.check_in}. Observed check-out time: ${guest.checkedOutAt || 'not recorded'}. Most recent demo keycard issued: ${guest.lastKeycardIssuedAt || 'none recorded'}; count: ${guest.keycardIssueCount || 0}. This memory is not authorization to issue another card. If checked_out, deny room access and direct to reception. Ask what happened to the previous card; any replacement requires fresh staged verification. Do not disclose passport, card digits, surname or room assignment.`;
    },
  };
}

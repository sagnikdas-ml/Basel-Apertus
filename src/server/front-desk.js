import { createHotelStore } from './hotel-store.js';
import { demoCustomers } from './seed-customers.js';
import { roomDirections } from './room-layout.js';
import { randomBytes } from 'node:crypto';
import { validEmail } from './email-otp.js';

const ACTIONS = new Set(['check_in', 'check_out', 'lockout']);
const normalize = value => String(value).normalize('NFKC').trim().toUpperCase();
export const readDemoGuests = demoCustomers;
export async function createFrontDesk(guests, now = Date.now, store, options = {}) {
  const ownsStore = !store;
  store ||= await createHotelStore(undefined, now);
  const records = await store.initialize(guests);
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
    // Email code service for check-in verification; null when not configured (check-in then cannot complete).
    codes: options.codes || null,
    close() { if (ownsStore) store.close(); },
    rooms(filter) { return store.rooms(filter); },
    revoke(token) { checkpoints.delete(token); proofs.delete(token); },
    identify(input, client) {
      prune();
      if (!input || !ACTIONS.has(input.action) || !['lastName'].every(key => typeof input[key] === 'string' && input[key].trim() && input[key].length <= 100) || !['roomNumber', 'bookingReference'].some(key => typeof input?.[key] === 'string' && input[key].trim() && input[key].length <= 100)) return { status: 400, body: { error: 'Please provide your room number or booking reference and last name.' } };
      const limit = attempts.get(client) || { count: 0, expires: now() + 60000 };
      if (limit.count >= 6) return { status: 429, body: { error: 'Too many attempts. Please wait a minute or contact reception staff.' } };
      limit.count++; attempts.set(client, limit);
      const matches = records.filter(guest => (input.bookingReference ? normalize(guest.booking_reference || '') === normalize(input.bookingReference) : normalize(guest.room_number) === normalize(input.roomNumber)) && normalize(guest.last_name) === normalize(input.lastName) && eligible(guest, input.action) && (input.mode !== 'card' || !!guest.credit_card_last4));
      if (matches.length !== 1) { store?.log('verification.identity_failed', { action: input.action }); return invalid; }
      store?.log('verification.identity_matched', { guestId: matches[0].guest_id, action: input.action });
      const next = input.mode === 'card' ? 'card' : 'passport'; return { status: 200, body: { next, checkpointToken: checkpoint(matches[0], input.action, next) } };
    },
    passportOnly(input, client) {
      prune();
      if (!input || !ACTIONS.has(input.action) || typeof input.passportNumber !== 'string' || !input.passportNumber.trim() || input.passportNumber.length > 100) return { status: 400, body: { error: 'Passport number is required.' } };
      const limit = attempts.get(client) || { count: 0, expires: now() + 60000 };
      if (limit.count >= 6) return { status: 429, body: { error: 'Too many attempts. Please wait a minute or contact reception staff.' } };
      limit.count++; attempts.set(client, limit);
      const matches = records.filter(guest => guest.passport_number && normalize(guest.passport_number) === normalize(input.passportNumber) && eligible(guest, input.action));
      if (matches.length !== 1) { store?.log('verification.passport_failed', { action: input.action }); return invalid; }
      store?.log('verification.passport_matched', { guestId: matches[0].guest_id });
      return proofFor(matches[0], input.action);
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
    async complete(input) {
      prune();
      const proof = proofs.get(input?.verificationToken);
      if (!proof || input.action !== proof.action) return { status: 403, body: { error: 'Verify your details again before completing this request.' } };
      if (options.requireOtp && ['lockout', 'check_out'].includes(proof.action) && !secondFactorApproved.has(input.verificationToken)) { proof.expires = now() + 300000; return { status: 200, body: { secondFactorRequired: true, verificationToken: input.verificationToken, action: proof.action } }; }
      secondFactorApproved.delete(input.verificationToken);
      proofs.delete(input.verificationToken); // Every authorization is single-use.
      if (!eligible(proof.guest, proof.action)) return { status: 409, body: { error: 'This request can no longer be completed. Please contact reception staff.' } };
      const previousRoom = proof.guest.room_number;
      let updated;
      try { updated = await store.apply(proof.guest, proof.action); }
      catch (error) { if (error.status === 409) return { status: 409, body: { error: error.message } }; throw error; }
      let saved = records.find(g => g.booking_reference === updated.booking_reference);
      if (!saved) { saved = updated; records.push(saved); } else Object.assign(saved, updated);
      proof.guest = saved;
      const keycard = proof.action === 'check_out' ? null : { id: `KEY-${randomBytes(5).toString('hex').toUpperCase()}`, roomNumber: saved.room_number, floor: saved.floor, roomClass: saved.room_class, elevatorSide: saved.elevatorSide, directions: roomDirections({roomNumber:saved.room_number,floor:saved.floor,elevatorSide:saved.elevatorSide}), label: 'Hotel Auri Basel keycard' };
      store?.log(`reception.${proof.action}`, { guestId: proof.guest.guest_id, roomNumber: proof.guest.room_number || previousRoom, keycardId: keycard?.id || null, keycardIssueCount: proof.guest.keycardIssueCount || 0 });
      const result = proof.action === 'check_in' ? 'The verified guest completed a check-in; a keycard receipt was created.' : proof.action === 'check_out' ? 'The verified guest completed a check-out; no payment was processed.' : 'The verified guest completed a room-lockout request; a replacement keycard receipt was created.';
      const receiptToken = randomBytes(32).toString('hex');
      receipts.set(receiptToken, { context: result, guest: proof.guest, expires: now() + 86400000 });
      return { status: 200, body: { completed: true, demo: true, action: proof.action, bookingReference: proof.guest.booking_reference || '', keycard, receiptToken } };
    },
    async cancelReservation(reference, name, document) {
      const guest = await store.cancelReservation(reference, name, document);
      if (!guest) return false;
      const saved = records.find(g => g.booking_reference === guest.booking_reference); if (saved) Object.assign(saved, guest);
      store.log('reception.booking_cancelled', { guestId: guest.guest_id }); return true;
    },
    customerForDocument(documentNumber, reference = '') {
      const matches = records.filter(g => g.passport_number && normalize(g.passport_number) === normalize(documentNumber) && (!reference || normalize(g.booking_reference) === normalize(reference)));
      if (new Set(matches.map(g => g.guest_id)).size !== 1) return null;
      const guest = matches.find(g => g.status === 'reserved') || matches[0];
      return { name: `${guest.first_name} ${guest.last_name}`, bookingReference: guest.status === 'reserved' ? guest.booking_reference : '', roomClass: guest.room_class, email: guest.email || '' };
    },
    async demoCheckin(documentNumber, fullName, reference = '', email = '', roomClass = '') {
      if (records.some(guest => guest.status === 'checked_in' && normalize(guest.passport_number) === normalize(documentNumber))) return { status: 409, body: { error: 'This document is already checked in. Please ask for a replacement keycard instead.' } };
      const candidates = records.filter(guest => guest.status === 'reserved' && (reference ? normalize(guest.booking_reference || '') === normalize(reference) : guest.passport_number ? normalize(guest.passport_number) === normalize(documentNumber) : normalize(guest.first_name+' '+guest.last_name) === normalize(fullName)));
      if (candidates.length > 1) return { status: 409, body: { error: 'More than one booking matches. Please provide your booking reference.' } };
      const reserved = candidates[0];
      const customer = records.find(guest => normalize(guest.passport_number) === normalize(documentNumber));
      if (reference && (!reserved || reserved.passport_number && normalize(reserved.passport_number) !== normalize(documentNumber))) return invalid;
      const parts = fullName.trim().split(/\s+/);
      const guest = { ...(reserved || {}), guest_id: reserved?.guest_id || `session-${randomBytes(8).toString('hex')}`, email: email || reserved?.email || customer?.email || '',
        booking_reference: reserved?.booking_reference || `AURI-${randomBytes(4).toString('hex').toUpperCase()}`,
        first_name: parts.slice(0,-1).join(' ') || parts[0], last_name: parts.at(-1), passport_number: documentNumber,
        room_class: roomClass || reserved?.room_class || 'standard', credit_card_last4: reserved?.credit_card_last4 || '', status: 'reserved', synthetic: 'true' };
      return this.complete({ action: 'check_in', verificationToken: proofFor(guest, 'check_in').body.verificationToken });
    },
    // A guest whose voice was bound earlier in this server session; the receipt only lets the OTP step run.
    receiptForGuest(guestId) {
      prune(); if (!guestId) return '';
      const guest = records.find(g => g.guest_id === guestId && g.status === 'checked_in') || records.find(g => g.guest_id === guestId);
      if (!guest) return '';
      const token = randomBytes(32).toString('hex');
      receipts.set(token, { context: '', guest, expires: now() + 86400000 });
      return token;
    },
    guestForProof(verificationToken) {
      prune(); const proof = proofs.get(verificationToken); if (!proof) return null;
      const guest = proof.guest;
      return { guestId: guest.guest_id, firstName: guest.first_name, lastName: guest.last_name, email: guest.email || '', status: guest.status };
    },
    async completeAfterOtp(verificationToken, action, guestId) {
      prune(); const proof = proofs.get(verificationToken);
      if (!proof || proof.guest.guest_id !== guestId || proof.action !== action) return { status: 403, body: { error: 'Verification expired. Please start again.' } };
      secondFactorApproved.add(verificationToken);
      try { return await this.complete({ verificationToken, action }); } finally { secondFactorApproved.delete(verificationToken); }
    },
    async voiceActionAfterOtp(receiptToken, action, guestId) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt || receipt.guest.guest_id !== guestId || !ACTIONS.has(action) || !eligible(receipt.guest, action)) return { status: 403, body: { error: 'The stay is no longer eligible for this request.' } };
      return this.completeAfterOtp(proofFor(receipt.guest, action).body.verificationToken, action, guestId);
    },
    async voiceAction(receiptToken, action) {
      prune();
      const receipt = receipts.get(receiptToken);
      if (!receipt || !ACTIONS.has(action) || !eligible(receipt.guest, action)) return { status: 403, body: { error: 'Please contact reception staff for this request.' } };
      const proof = proofFor(receipt.guest, action);
      return this.complete({ action, verificationToken: proof.body.verificationToken });
    },
    // Saves an email spoken at checkout for a booking that has none, so its code can be sent.
    async saveGuestEmail(receiptToken, email) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt || !validEmail(email) || !receipt.guest.booking_reference) return false;
      try { await store.setBookingEmail(receipt.guest.booking_reference, email); } catch { return false; }
      receipt.guest.email = email;
      const saved = records.find(g => g.booking_reference === receipt.guest.booking_reference); if (saved) saved.email = email;
      return true;
    },
    guestSession(receiptToken) {
      prune(); const receipt = receipts.get(receiptToken);
      if (!receipt) return null;
      const guest = receipt.guest;
      return { guestId: guest.guest_id, bookingReference: guest.booking_reference || '', email: guest.email || '', firstName: guest.first_name, lastName: guest.last_name, roomNumber: guest.room_number, floor: guest.floor, roomClass: guest.room_class, elevatorSide: guest.elevatorSide, status: guest.status, lastKeycardIssuedAt: guest.lastKeycardIssuedAt || null, keycardIssueCount: guest.keycardIssueCount || 0 };
    },
    context(receiptToken) {
      prune(); const receipt = typeof receiptToken === 'string' ? receipts.get(receiptToken) : null;
      if (!receipt) return '';
      const guest = receipt.guest;
      return `${receipt.context} CURRENT VERIFIED GUEST: first name ${guest.first_name}. Address this guest warmly by first name when natural, without repeating it in every reply. Current stay status: ${guest.status}. Own room: ${guest.room_number}; class: ${guest.room_class}; floor: ${guest.floor}; turn ${guest.elevatorSide} after leaving the elevator. Share these directions only with this guest during an active stay. Observed check-in time: ${guest.checkedInAt || 'exact time not recorded'}. Observed check-out time: ${guest.checkedOutAt || 'not recorded'}. Most recent keycard issued: ${guest.lastKeycardIssuedAt || 'none recorded'}; count: ${guest.keycardIssueCount || 0}. This memory is not authorization to issue another card. If checked_out, deny room access and direct to reception. Ask what happened to the previous card; any replacement requires fresh staged verification. Do not disclose passport or card digits. You may guide this authenticated guest to their own room.`;
    },
  };
}

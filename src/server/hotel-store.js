import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { HOTEL_ROOMS, ROOM_CLASSES } from './room-layout.js';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { DuckDBInstance } from '@duckdb/node-api';
import { demoCustomers } from './seed-customers.js';
const pools = new Map();
const selectCustomer = `SELECT c.customer_id AS guest_id, c.first_name, c.last_name, b.room_number,
 c.document_number AS passport_number, c.email, b.booking_reference, c.credit_card_last4, b.status,
 b.room_class, r.floor, r.elevator_side AS "elevatorSide", r.room_type AS "roomType", b.check_in_date AS check_in, b.check_out_date AS check_out,
 b.checked_in_at AS "checkedInAt", b.checked_out_at AS "checkedOutAt", b.last_keycard_issued_at AS "lastKeycardIssuedAt",
 b.keycard_issue_count AS "keycardIssueCount", CASE WHEN c.synthetic THEN 'true' ELSE 'false' END AS synthetic
 FROM bookings b JOIN customers c ON c.customer_id=b.customer_id JOIN rooms r ON r.room_number=b.room_number`;
const conflict = message => Object.assign(new Error(message), { status: 409 });
// Passport numbers are stored as "idx:<index>:<iv>:<tag>:<ciphertext>" (hex). The index is a keyed hash, so
// equality lookups still work; the ciphertext is AES-256-GCM and is opened only in memory.
const normalizeDocument = value => String(value).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hmacHex = (key, value) => createHmac('sha256', key).update(value).digest('hex');
// The data key is 32 bytes: AURI_DATA_KEY (hex or base64), or a private key file created in the data folder.
function dataKeys(folder, option) {
  let raw = option || process.env.AURI_DATA_KEY || '';
  if (!raw && folder) {
    const keyPath = join(folder, 'data.key');
    if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
    raw = readFileSync(keyPath, 'utf8').trim();
  }
  if (!raw) raw = randomBytes(32).toString('hex'); // in-memory databases only
  const master = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (master.length !== 32) throw new Error('AURI_DATA_KEY must be 32 bytes (64 hex characters).');
  return { enc: Buffer.from(hmacHex(master, 'document-encryption'), 'hex'), index: hmacHex(master, 'document-index') };
}
const documentIndex = (keys, value) => value ? hmacHex(keys.index, normalizeDocument(value)) : null;
function sealDocument(keys, value) {
  if (!value) return null;
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keys.enc, iv);
  const body = Buffer.concat([cipher.update(normalizeDocument(value), 'utf8'), cipher.final()]);
  return ['idx', documentIndex(keys, value), iv.toString('hex'), cipher.getAuthTag().toString('hex'), body.toString('hex')].join(':');
}
function openDocument(keys, stored) {
  if (!stored || !String(stored).startsWith('idx:')) return stored || '';
  const [, , iv, tag, body] = stored.split(':');
  const decipher = createDecipheriv('aes-256-gcm', keys.enc, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(body, 'hex')), decipher.final()]).toString('utf8');
}
// SQL expression that yields the keyed index stored in customers.document_number.
const DOCUMENT_INDEX_SQL = column => `split_part(${column}, ':', 2)`;
export async function createHotelStore(directory, now = Date.now, options = {}) {
  const folder = directory ? resolve(directory) : null;
  if (folder) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const keys = dataKeys(folder, options.dataKey);
  const databasePath = folder ? join(folder, 'hotel.duckdb') : ':memory:';
  const key = folder || Symbol('memory');
  let pool = pools.get(key);
  if (!pool) {
    const instance = await DuckDBInstance.create(databasePath, { threads: '1', memory_limit: '128MB' });
    pool = { instance, connection: await instance.connect(), tail: Promise.resolve(), refs: 0 }; pools.set(key, pool);
  }
  pool.refs++;
  const db = pool.connection;
  let closed = false;
  const serial = action => { const next = pool.tail.catch(() => {}).then(action); pool.tail = next; return next; };
  const rows = async (sql, params) => (await db.runAndReadAll(sql, params)).getRowObjects();
  const transaction = action => serial(async () => {
    await db.run('BEGIN TRANSACTION');
    try { const result = await action(); await db.run('COMMIT'); return result; }
    catch (error) { await db.run('ROLLBACK'); throw error; }
  });
  const customerValues = g => [g.guest_id,g.first_name,g.last_name,sealDocument(keys,g.passport_number),g.email||'',g.credit_card_last4||'',g.synthetic==='true'];
  // Customer rows are opened here so the rest of the code works with plain passport numbers in memory only.
  const guestRows = async (sql, params) => (await rows(sql, params)).map(row => ({ ...row, passport_number: openDocument(keys, row.passport_number) }));
  const migrateDocuments = () => transaction(async () => {
    for (const row of await rows("SELECT customer_id, document_number FROM customers WHERE document_number IS NOT NULL AND document_number <> '' AND document_number NOT LIKE 'idx:%'"))
      await db.run('UPDATE customers SET document_number=$2 WHERE customer_id=$1', [row.customer_id, sealDocument(keys, row.document_number)]);
  });
  const bookingValues = g => [g.booking_reference,g.guest_id,g.room_number,g.status,g.check_in||null,g.check_out||null,g.checkedInAt||null,g.checkedOutAt||null,g.lastKeycardIssuedAt||null,g.keycardIssueCount||0,g.room_class||HOTEL_ROOMS.find(r=>r.roomNumber===g.room_number)?.roomType||'standard'];
  const snapshots = async () => {
    if (!folder) return;
    // Publish snapshots only after all exports succeed. DuckDB is authoritative.
    const quote = path => "'" + path.replace(/'/g, "''") + "'";
    await db.run('BEGIN TRANSACTION');
    try {
      for (const table of ['customers','rooms','bookings']) await db.run(`COPY (SELECT * FROM ${table} ORDER BY 1) TO ${quote(join(folder,table+'.parquet.tmp'))} (FORMAT PARQUET)`);
      await db.run('COMMIT');
    } catch(error) { await db.run('ROLLBACK'); throw error; }
    for (const table of ['customers','rooms','bookings']) { chmodSync(join(folder,table+'.parquet.tmp'),0o600); renameSync(join(folder,table+'.parquet.tmp'),join(folder,table+'.parquet')); }
  };
  await serial(() => db.run(`CREATE TABLE IF NOT EXISTS rooms (
    room_number VARCHAR PRIMARY KEY, floor INTEGER NOT NULL CHECK (floor >= 0),
    room_type VARCHAR NOT NULL DEFAULT 'standard', capacity INTEGER NOT NULL DEFAULT 2 CHECK (capacity > 0), elevator_side VARCHAR NOT NULL CHECK (elevator_side IN ('left','right')));
    CREATE TABLE IF NOT EXISTS customers (
      customer_id VARCHAR PRIMARY KEY, first_name VARCHAR NOT NULL, last_name VARCHAR NOT NULL,
      document_number VARCHAR, email VARCHAR NOT NULL DEFAULT '',
      credit_card_last4 VARCHAR NOT NULL DEFAULT '', synthetic BOOLEAN NOT NULL DEFAULT true);
    CREATE TABLE IF NOT EXISTS bookings (
      booking_reference VARCHAR PRIMARY KEY, customer_id VARCHAR NOT NULL REFERENCES customers(customer_id),
      room_number VARCHAR NOT NULL REFERENCES rooms(room_number),
      status VARCHAR NOT NULL CHECK (status IN ('reserved','checked_in','checked_out','cancelled')),
      check_in_date VARCHAR, check_out_date VARCHAR, checked_in_at VARCHAR, checked_out_at VARCHAR,
      last_keycard_issued_at VARCHAR, keycard_issue_count INTEGER NOT NULL DEFAULT 0 CHECK (keycard_issue_count >= 0),
      room_class VARCHAR NOT NULL DEFAULT 'standard' CHECK (room_class IN ('standard','deluxe','suite')))`));
  const store = {
    databasePath,
    async initialize(seed) {
      const privatePath = folder && join(folder, 'demo-bookings.json');
      const fullSeed = folder && join(folder, 'hotel-bookings.json');
      seed ??= fullSeed && existsSync(fullSeed) ? JSON.parse(readFileSync(fullSeed, 'utf8')) : [...demoCustomers(), ...(privatePath && existsSync(privatePath) ? JSON.parse(readFileSync(privatePath, 'utf8')) : [])];
      await migrateDocuments();
      let migrated = false;
      await transaction(async () => {
        if ((await rows('SELECT count(*)::INT AS n FROM rooms'))[0].n) return;
        for (const room of HOTEL_ROOMS) await db.run('INSERT INTO rooms VALUES ($1,$2,$3,$4,$5)', [room.roomNumber,room.floor,room.roomType,room.capacity,room.elevatorSide]);
        let legacy = {};
        const oldPath = folder && join(folder,'hotel-state.json');
        if (oldPath && existsSync(oldPath)) { legacy = JSON.parse(readFileSync(oldPath,'utf8')); migrated = true; }
        for (const source of seed) {
          const g={...source};
          for(const field of ['status','checkedInAt','checkedOutAt','lastKeycardIssuedAt','keycardIssueCount']) if(legacy[g.guest_id]?.[field] !== undefined)g[field]=legacy[g.guest_id][field];
          await db.run('INSERT INTO customers VALUES ($1,$2,$3,$4,$5,$6,$7)',customerValues(g));
          await db.run('INSERT INTO bookings VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',bookingValues(g));
        }
      });
      if (migrated) renameSync(join(folder,'hotel-state.json'),join(folder,'hotel-state.json.migrated'));
      if (folder) { chmodSync(databasePath,0o600); await serial(snapshots); }
      return store.loadGuests();
    },
    loadGuests() { return serial(()=>guestRows(selectCustomer+' ORDER BY b.booking_reference')); },
    rooms({ floor, available, roomClass } = {}) { return serial(()=>rows(`SELECT r.room_number AS "roomNumber",r.floor,r.room_type AS "roomType",r.capacity,r.elevator_side AS "elevatorSide",
      CASE WHEN b.booking_reference IS NULL THEN 'available' WHEN b.status='reserved' THEN 'reserved' ELSE 'occupied' END AS status,
      b.booking_reference IS NULL AS available FROM rooms r
      LEFT JOIN bookings b ON b.room_number=r.room_number AND b.status IN ('reserved','checked_in')
      WHERE ($1::INTEGER IS NULL OR r.floor=$1) AND ($2::BOOLEAN IS NULL OR (b.booking_reference IS NULL)=$2)
      AND ($3::VARCHAR IS NULL OR r.room_type=$3) ORDER BY r.floor,r.room_number`,[floor ?? null,available ?? null,roomClass ?? null])); },
    async apply(guest, action) {
      const updated = await transaction(async()=>{
        let current=(await guestRows(selectCustomer+' WHERE b.booking_reference=$1',[guest.booking_reference]))[0];
        let customer=current ? (await rows('SELECT * FROM customers WHERE customer_id=$1',[current.guest_id]))[0] : (await rows(`SELECT * FROM customers WHERE ${DOCUMENT_INDEX_SQL('document_number')}=$1`,[documentIndex(keys,guest.passport_number)]))[0];
        if (action==='check_in' && (await rows(`SELECT b.booking_reference FROM bookings b JOIN customers c USING(customer_id) WHERE ${DOCUMENT_INDEX_SQL('c.document_number')}=$1 AND b.status='checked_in'`,[documentIndex(keys,guest.passport_number)])).length) throw conflict('This document is already checked in. Please ask for a replacement keycard instead.');
        if (action!=='check_in' && current?.status!=='checked_in' || action==='check_in' && current && current.status!=='reserved') throw conflict('This request can no longer be completed.');
        const documentOwner=(await rows(`SELECT customer_id FROM customers WHERE ${DOCUMENT_INDEX_SQL('document_number')}=$1`,[documentIndex(keys,guest.passport_number)]))[0];
        if (customer && documentOwner && customer.customer_id!==documentOwner.customer_id) throw conflict('This document belongs to another customer record.');
        if (current?.passport_number && normalizeDocument(current.passport_number)!==normalizeDocument(guest.passport_number)) throw conflict('The booking and document do not match.');
        let room=current?.room_number;
        const roomClass=guest.room_class||current?.room_class||'standard';
        if(!ROOM_CLASSES.includes(roomClass))throw conflict('Please choose Standard, Deluxe or Suite.');
        if (action==='check_in') {
          room=(await rows(`SELECT r.room_number FROM rooms r WHERE r.room_type=$1 AND NOT EXISTS
            (SELECT 1 FROM bookings b WHERE b.room_number=r.room_number AND b.status IN ('reserved','checked_in') AND b.booking_reference<>$2)
            ORDER BY random() LIMIT 1`,[roomClass,guest.booking_reference]))[0]?.room_number;
          if(!room)throw conflict(`There are no ${roomClass} rooms available. Would you prefer a different room class?`);
        }
        const assigned=(await rows('SELECT * FROM rooms WHERE room_number=$1',[room]))[0];
        const stamp=new Date(now()).toISOString();
        const next={...current,...guest,guest_id:customer?.customer_id||guest.guest_id,email:customer?.email||guest.email||'',room_number:room,room_class:roomClass,roomType:assigned.room_type,floor:assigned.floor,elevatorSide:assigned.elevator_side,
          status:action==='check_out'?'checked_out':'checked_in',checkedInAt:action==='check_in'?stamp:current.checkedInAt,
          checkedOutAt:action==='check_out'?stamp:null,lastKeycardIssuedAt:action==='check_out'?current.lastKeycardIssuedAt:stamp,
          keycardIssueCount:(current?.keycardIssueCount||0)+(action==='check_out'?0:1)};
        if(!customer) await db.run('INSERT INTO customers VALUES ($1,$2,$3,$4,$5,$6,$7)',customerValues(next));
        else await db.run('UPDATE customers SET first_name=$2,last_name=$3,email=$4,document_number=$5 WHERE customer_id=$1',[next.guest_id,next.first_name,next.last_name,next.email,sealDocument(keys,next.passport_number)]);
        if(!current)await db.run('INSERT INTO bookings VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',bookingValues(next));
        else await db.run('UPDATE bookings SET status=$2,checked_in_at=$3,checked_out_at=$4,last_keycard_issued_at=$5,keycard_issue_count=$6,room_number=$7,room_class=$8 WHERE booking_reference=$1',[next.booking_reference,next.status,next.checkedInAt,next.checkedOutAt,next.lastKeycardIssuedAt,next.keycardIssueCount,next.room_number,next.room_class]);
        return next;
      });
      await refreshSnapshots(); return updated;
    },
    async cancelReservation(reference,name,document) {
      const guest=await transaction(async()=>{
        const g=(await guestRows(selectCustomer+` WHERE b.status='reserved' AND upper(b.booking_reference)=upper($1) AND (upper(c.first_name||' '||c.last_name)=upper($2) OR upper(c.last_name)=upper($2)) AND ${DOCUMENT_INDEX_SQL('c.document_number')}=$3`,[reference,name,documentIndex(keys,document)]))[0];
        if(!g)return null;
        await db.run("UPDATE bookings SET status='cancelled' WHERE booking_reference=$1",[g.booking_reference]);return {...g,status:'cancelled'};
      });
      if(guest)await refreshSnapshots(); return guest;
    },
    async setBookingEmail(reference,email) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email is required.');
      const found=await transaction(async()=>{
        const booking=(await rows('SELECT customer_id FROM bookings WHERE booking_reference=$1',[reference]))[0];
        if(!booking)throw new Error('Booking reference not found.');
        await db.run('UPDATE customers SET email=$2 WHERE customer_id=$1',[booking.customer_id,email]);return booking.customer_id;
      });
      await refreshSnapshots();return found;
    },
    exportParquet() { return serial(snapshots); },
    close() { if(closed)return;closed=true;if(--pool.refs===0){db.closeSync();pool.instance.closeSync();pools.delete(key);} },
    log(event, fields = {}) { if (folder) appendFileSync(join(folder, 'events.jsonl'), JSON.stringify({ time: new Date(now()).toISOString(), event, ...fields }) + '\n', { mode: 0o600 }); },
    sessionId(token) { return typeof token === 'string' && token ? createHash('sha256').update(token).digest('hex').slice(0, 12) : null; },
    redact(text) { return String(text).replace(/\bAURI[- ]?[A-Z0-9]{4,12}\b/gi, '[booking reference redacted]').replace(/\b[A-Z]{2}\d{7}\b/gi, '[passport redacted]').replace(/\b\d{4,}\b/g, '[digits redacted]').replace(/(?:keera_sk_|sk_)[\w-]+/g, '[key redacted]').replace(/\b(my name is|i am|i'm|mein name ist|ich bin)\s+[^,.!?]+/gi, '$1 [name redacted]'); },
  };
  // A failed derived export must not report an already committed hotel action as failed.
  async function refreshSnapshots() {
    try { await store.exportParquet(); }
    catch { store.log('hotel.snapshot_failed', { message: 'DuckDB saved; retry exportParquet or restart to refresh snapshots.' }); }
  }
  return store;
}

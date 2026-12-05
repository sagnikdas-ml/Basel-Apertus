import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHotelStore } from './hotel-store.js';
import { createFrontDesk, readDemoGuests } from './front-desk.js';
test('stay status and issue times survive restart; logs omit identity secrets', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-history-')); t.after(() => rmSync(directory, { recursive: true }));
  const guest = readDemoGuests()[0]; const now = () => Date.UTC(2026, 11, 4, 15, 30);
  const store = (await createHotelStore(directory, now)); const desk = (await createFrontDesk(undefined, now, store));
  const proof = desk.verify({ action: 'lockout', lastName: guest.last_name, roomNumber: guest.room_number, passportNumber: guest.passport_number, cardLast4: guest.credit_card_last4 }, 'test').body.verificationToken;
  const issued = (await desk.complete({ action: 'lockout', verificationToken: proof }));
  assert.equal(desk.guestSession(issued.body.receiptToken).keycardIssueCount, 1);
  const restartedStore = await createHotelStore(directory, now);
  t.after(() => { restartedStore.close(); store.close(); });
  const restarted = await createFrontDesk(undefined, now, restartedStore);
  const nextProof = restarted.verify({ action: 'check_out', lastName: guest.last_name, roomNumber: guest.room_number, passportNumber: guest.passport_number, cardLast4: guest.credit_card_last4 }, 'test').body.verificationToken;
  const out = (await restarted.complete({ action: 'check_out', verificationToken: nextProof }));
  assert.equal(restarted.guestSession(out.body.receiptToken).status, 'checked_out');
  const state = (await store.loadGuests()).find(g=>g.guest_id===guest.guest_id);
  assert.equal(state.lastKeycardIssuedAt, new Date(now()).toISOString()); assert.equal(state.checkedOutAt, new Date(now()).toISOString());
  const log = readFileSync(join(directory, 'events.jsonl'), 'utf8'); assert.match(log, /reception.lockout/); assert.match(log, /reception.check_out/);
  assert.ok(!log.includes(guest.passport_number)); assert.ok(!log.includes(guest.credit_card_last4));
  assert.equal(store.redact(`Passport ${guest.passport_number} card ${guest.credit_card_last4}`), 'Passport [passport redacted] card [digits redacted]');
});

test('DuckDB persists new customers and relational bookings; all three Parquet exports are readable', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-duckdb-'));
  let store = await createHotelStore(directory);
  t.after(() => { store?.close(); rmSync(directory, { recursive: true, force: true }); });
  await store.initialize([]);
  const makeGuest = (id, reference) => ({ guest_id: id, first_name: 'Demo', last_name: id,
    passport_number: 'DOC-'+id, email: id+'@example.invalid', booking_reference: reference,
    synthetic: 'true', credit_card_last4: '' });
  const [a,b] = await Promise.all([
    store.apply(makeGuest('ONE','AURI-FIRST'), 'check_in'),
    store.apply(makeGuest('TWO','AURI-SECOND'), 'check_in'),
  ]);
  assert.notEqual(a.room_number,b.room_number);
  assert.equal((await store.rooms({available:true})).length,23);
  assert.equal((await store.rooms({floor:2})).length,5);
  await assert.rejects(store.apply({...a,booking_reference:'AURI-DUPLICATE'},'check_in'),/already checked in/);
  await store.apply(a,'lockout');
  assert.equal((await store.rooms({available:true})).length,23);
  await store.apply(a,'check_out');
  assert.equal((await store.rooms({available:true})).length,24);
  const returning = await store.apply({...a,booking_reference:'AURI-RETURN'},'check_in');
  assert.equal(returning.guest_id,a.guest_id);
  store.close();
  store = await createHotelStore(directory);
  const records = await store.initialize();
  assert.equal(records.length,3);
  assert.equal(records.find(g=>g.booking_reference==='AURI-FIRST').status,'checked_out');
  assert.equal(records.find(g=>g.booking_reference==='AURI-RETURN').email,a.email);
  store.close(); store=null;
  const { DuckDBInstance } = await import('@duckdb/node-api');
  const instance=await DuckDBInstance.create(join(directory,'hotel.duckdb'));
  const db=await instance.connect();
  try {
    const rows=async(sql,params)=>(await db.runAndReadAll(sql,params)).getRowObjects();
    assert.deepEqual((await rows('SHOW TABLES')).map(r=>r.name),['bookings','customers','rooms']);
    assert.equal((await rows('SELECT count(*)::INT AS n FROM bookings JOIN customers USING(customer_id) JOIN rooms USING(room_number)'))[0].n,3);
    for(const [table,count] of [['customers',2],['rooms',25],['bookings',3]]) {
      assert.equal((await rows('SELECT count(*)::INT AS n FROM read_parquet($1)',[join(directory,table+'.parquet')]))[0].n,count);
    }
  } finally { db.closeSync(); instance.closeSync(); }
});

test('prebooked customer email comes from the booking and scanned ID binds once',async t=>{
 const store=await createHotelStore();t.after(()=>store.close());
 const guest={guest_id:'BOOKED',first_name:'Demo',last_name:'Person',email:'registered@example.invalid',passport_number:null,room_number:'401',booking_reference:'AURI-BOOKED',status:'reserved',synthetic:'true'};
 const desk=await createFrontDesk([guest],Date.now,store);
 const result=await desk.demoCheckin('NEWID123','Demo Person','AURI-BOOKED');
 assert.equal(result.status,200);
 const persisted=(await store.loadGuests())[0];
 assert.equal(persisted.email,guest.email);assert.equal(persisted.passport_number,'NEWID123');assert.equal(persisted.room_class,'standard');
});

test('five floors each have five rooms, three classes and authoritative elevator directions',async t=>{
 const store=await createHotelStore();t.after(()=>store.close());await store.initialize([]);
 const rooms=await store.rooms();assert.equal(rooms.length,25);
 for(let floor=1;floor<=5;floor++){
  const group=rooms.filter(r=>r.floor===floor);assert.equal(group.length,5);
  assert.deepEqual(group.map(r=>r.roomType),['standard','standard','deluxe','deluxe','suite']);
  assert.deepEqual(group.map(r=>r.elevatorSide),['left','left','right','right','right']);
 }
 assert.equal((await store.rooms({roomClass:'suite',available:true})).length,5);
});

test('class allocations never overlap, full classes do not silently substitute, checkout frees the class',async t=>{
 const store=await createHotelStore();t.after(()=>store.close());await store.initialize([]);
 const guest=i=>({guest_id:'CLASS-'+i,first_name:'Guest',last_name:String(i),passport_number:'CLASSID'+i,email:'guest@example.invalid',booking_reference:'AURI-CLASS'+i,synthetic:'true',room_class:'suite'});
 const suites=await Promise.all(Array.from({length:5},(_,i)=>store.apply(guest(i),'check_in')));
 assert.equal(new Set(suites.map(g=>g.room_number)).size,5);
 assert.ok(suites.every(g=>g.roomType==='suite'&&g.elevatorSide==='right'&&g.room_number.endsWith('05')));
 await assert.rejects(store.apply(guest(5),'check_in'),/no suite rooms available/);
 assert.equal((await store.loadGuests()).length,5);
 await store.apply(suites[0],'check_out');
 const next=await store.apply(guest(5),'check_in');assert.equal(next.room_number,suites[0].room_number);
});

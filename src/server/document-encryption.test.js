import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { createHotelStore } from './hotel-store.js';

const plainNumber = 'BB5623756';

// Reads a Parquet snapshot in a separate in-memory engine, so the live database is not touched.
async function parquetDocuments(path) {
  const instance = await DuckDBInstance.create(':memory:');
  const connection = await instance.connect();
  const rows = (await connection.runAndReadAll(`SELECT document_number FROM read_parquet('${path}')`)).getRowObjects();
  connection.closeSync(); instance.closeSync();
  return rows.map(row => row.document_number);
}

test('passport numbers are encrypted at rest but still open for lookups', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-doc-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const store = await createHotelStore(directory);
  t.after(() => store.close());
  const guests = await store.initialize();
  assert.ok(guests.some(guest => guest.passport_number === plainNumber));
  await store.exportParquet();
  const stored = await parquetDocuments(join(directory, 'customers.parquet'));
  assert.ok(stored.every(value => !value || value.startsWith('idx:')), 'no plaintext passport numbers in the snapshot');
  assert.ok(!stored.some(value => value.includes(plainNumber)));
});

test('plaintext passport numbers from earlier versions are encrypted on the next start', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'auri-doc-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const first = await createHotelStore(directory);
  await first.initialize();
  first.close();
  const legacy = await DuckDBInstance.create(join(directory, 'hotel.duckdb'));
  const connection = await legacy.connect();
  await connection.run(`UPDATE customers SET document_number='${plainNumber}' WHERE document_number LIKE 'idx:%' AND customer_id IN (SELECT customer_id FROM customers ORDER BY customer_id LIMIT 1)`);
  connection.closeSync(); legacy.closeSync();
  const second = await createHotelStore(directory);
  t.after(() => second.close());
  await second.initialize(); // startup runs the migration
  const guests = await second.loadGuests();
  assert.ok(guests.some(guest => guest.passport_number === plainNumber), 'the migrated number still opens');
  await second.exportParquet();
  assert.ok(!(await parquetDocuments(join(directory, 'customers.parquet'))).some(value => value.includes(plainNumber)));
});

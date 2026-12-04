import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
export function createHotelStore(directory, now = Date.now) {
  const folder = directory ? resolve(directory) : null;
  const statePath = folder ? join(folder, 'hotel-state.json') : null;
  let state = {};
  if (folder) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (existsSync(statePath)) state = JSON.parse(readFileSync(statePath, 'utf8'));
  }
  return {
    hydrate(records) {
      if (state.schemaVersion === 2 && Array.isArray(state.guests)) {
        records.splice(0, records.length, ...state.guests.map(guest => ({ ...guest })));
      } else {
        // Migrate the original operational-only file without changing the seed CSV.
        for (const record of records) {
          const saved = state[record.guest_id];
          if (saved) for (const key of ['status', 'checkedInAt', 'checkedOutAt', 'lastKeycardIssuedAt', 'keycardIssueCount']) if (saved[key] !== undefined) record[key] = saved[key];
        }
      }
    },
    save(records) {
      state = { schemaVersion: 2, guests: records.map(record => ({ ...record })) };
      if (statePath) { writeFileSync(`${statePath}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 }); renameSync(`${statePath}.tmp`, statePath); }
    },
    log(event, fields = {}) { if (folder) appendFileSync(join(folder, 'events.jsonl'), JSON.stringify({ time: new Date(now()).toISOString(), event, ...fields }) + '\n', { mode: 0o600 }); },
    sessionId(token) { return typeof token === 'string' && token ? createHash('sha256').update(token).digest('hex').slice(0, 12) : null; },
    redact(text) { return String(text).replace(/\b[A-Z]{2}\d{7}\b/gi, '[passport redacted]').replace(/\b\d{4,}\b/g, '[digits redacted]').replace(/(?:keera_sk_|sk_)[\w-]+/g, '[key redacted]').replace(/\b(my name is|i am|i'm|mein name ist|ich bin)\s+[^,.!?]+/gi, '$1 [name redacted]'); },
  };
}

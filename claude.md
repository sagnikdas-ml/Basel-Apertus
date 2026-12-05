# Hotel Auri Basel

## Run and check

- Node.js 24 or newer; install dependencies with `npm install`.
- Start the complete voice session with `npm run session`.
- First-time NVIDIA environment setup: `npm run session:setup`.
- UI: http://localhost:5173; API: http://127.0.0.1:3001.
- Check `GET /api/health` before speaking; Nemotron needs time to load.
- Validation: `npm test`, `npm run build`; Python voice-worker tests: `npm run test:session`.
- Credentials belong in ignored `.env`; never print, commit or send them to the browser.

## Architecture

React/Vite renders the avatar and voice controls. Express coordinates reception
workflows, Apertus dialogue, OCR results and hotel state. ElevenLabs supplies live
transcription and speech output. The local Python worker uses NVIDIA Nemotron for
speaker attribution; guest-to-speaker mappings use an in-memory NumPy index.
Apertus 70B is selected by default; the compact top-right selector also offers the
configured smaller model, normally 8B. Both use the same configured API endpoint.

Business operations are backend-controlled. Model replies, claimed identities,
OCR text and conversation history never authorize room or key changes.

## Hotel data

`src/server/hotel-store.js` owns the private `.local/auri/hotel.duckdb` database:

- `rooms`: room number, floor, class (`room_type`), capacity, `elevator_side`.
- `customers`: stable customer ID, confirmed name, document number, email and
  optional legacy card suffix.
- `bookings`: reference, customer/room foreign keys, room class, stay status,
  timestamps and keycard issue count.

DuckDB is authoritative. Writes are serialized and transactional; run one API
writer process per database. `rooms.parquet`, `customers.parquet` and
`bookings.parquet` are derived snapshots refreshed after writes and startup.
A snapshot failure must not report an already committed hotel action as failed.
Document ownership is checked inside transactions; document_number deliberately
has no UNIQUE index because of DuckDB parent-row update limitations with FKs.

The fresh local dataset contains only the three required customer bookings:
Sagnik Das, Muhid Abid and Prabin Poudel. Their valid email addresses are in the
ignored private `.local/auri/hotel-bookings.json`, not committed fixtures. This
file supplies the complete seed only for an empty database. Never overwrite an
existing database merely by editing seed data. Passport numbers are initially
unknown and must not be invented; a reviewed first-arrival ID establishes them.
Synthetic JSON fixtures are used by tests, not the current private hotel seed.

Read exports without locking the live database:

```sh
duckdb -c "SELECT * FROM read_parquet('.local/auri/rooms.parquet');"
```

`GET /api/rooms` returns room details and availability without customer data.
Filters: `floor=1`, `available=true`, `roomClass=standard|deluxe|suite`.

## Room layout and check-in

There are exactly 25 rooms: five rooms per floor on floors 1–5, numbered 101–105,
201–205, 301–305, 401–405 and 501–505. Every floor has:

| Room suffix | Class | Direction when leaving the elevator |
| --- | --- | --- |
| 01–02 | Standard | Left |
| 03–04 | Deluxe | Right |
| 05 | Suite | Right |

Check-in starts with passport/Swiss ID verification. A matching stored passport
identifies the customer and uses their stored name and booking. Otherwise, use
the reviewed ID name and ask for confirmation or a correction. Ask for spelling
only when necessary; normalize spelled letters into the actual name.

Ask which room class the guest wants before assigning a room, unless they have
already clearly stated a choice. Randomly select a free room within that class;
exclude all other active reservations and stays. Never silently substitute a
class or double-book. When full, offer another class while retaining the ID and
name already established. Only after a committed assignment announce the room,
class, floor and left/right elevator directions. Check-in requires a guest email
spoken by voice, read back and confirmed; an email already on file is read back for
confirmation. Checkout and replacement read the email through the booking relationship.

## Voice, authentication and conversational behavior

- Voice is the main interface. Keep the avatar and compact controls; do not
  restore the large check-in/checkout/replacement starter buttons.
- The ID step must show a document-number input and the camera/upload scan
  option. Submissions use the current scoped scan token.
- New speakers get separate context. Do not display speaker/channel IDs or
  unknown-name placeholders; show a name only when established for that speaker.
- Keep Nemotron voice authentication and the in-memory identity mapping intact.
- Checkout and replacement keys require fresh authentication plus Brevo email
  OTP. Codes are spoken, checked locally, short-lived and single-use; never sent
  to Apertus, returned in API responses or placed in conversation history.
- When voice authentication fails, offer voice retry, ID verification or cancel.
  Do not automatically force the guest into ID verification.
- A guest can cancel, switch task, ask a side question or request clarification
  at every stage, including room choice and OTP. Never trap them in a workflow.
- A room-class answer such as “I would like a Suite” must reach the room-choice
  handler instead of being interpreted as generic task-switching language.
- Use natural, polite reception language. Welcome guests, empathize with problems
  and give actual backend-confirmed directions. Do not call rooms, cards or stays
  “demo” or “simulated” in guest-facing speech or UI.
- Offer problem reporting before creating a support ticket; retain the original
  request, read it back and obtain confirmation. Unrelated questions do not
  create tickets. Restrict general guidance to the hotel, Basel and Switzerland.
- Physical door encoding and payment integrations are separate from these
  backend records; never invent confirmation from an integration not present.

## Key files

- `src/server/session-checkin.js`: ID/name, room choice and spoken completion.
- `src/server/front-desk.js`: verification, customer lookup and authorized actions.
- `src/server/room-layout.js`: room inventory, class parsing and directions.
- `src/server/flow-policy.js`: switching, cancellation, clarification and recovery.
- `src/server/app.js`: session orchestration, API routes and trusted model context.
- `src/server/reception-prompts.js`, `concierge-prompt.js`, `hotel-profile.js`:
  Apertus behavior and configured hotel knowledge.
- `src/server/voice-sessions.js`, `src/session/`: speaker attribution and binding.
- `src/server/email-otp.js`: Brevo second factor.
- `src/App.tsx`, `src/lib/useConcierge.ts`: voice-first UI and conversation state.

Use isolated temporary databases and fake mail providers in tests. Never send
real email during automated checks or include private customer data in commits.

# Hotel Auri Basel — AI concierge

React, TypeScript, Vite, Tailwind CSS and Framer Motion, with an animated 3D human
avatar and a warm female voice. Voice architecture:

**Microphone → ElevenLabs Scribe Realtime STT → Apertus 1.5 on Keera → ElevenLabs Flash TTS.**

The direct-Apertus audio experiment has been removed from the app. ElevenLabs
handles both speech recognition and synthesis; Apertus receives conversation text.

## Run

Requires Node.js 24+ and npm. From this repository:

```sh
npm ci
npm run dev
```

Open **http://localhost:5173**. The API runs on loopback port 3001. Your existing
local `.env` is already configured and is ignored by Git. On a fresh checkout:

```sh
cp .env.example .env
# Fill in LLM_API_KEY, LLM_BASE_URL, LLM_NAME and ELEVENLABS_API_KEY.
npm ci
npm run dev
```

Keep `.env` private. Never overwrite an existing configured environment with the
example file. The server loads it through `dotenv/config`. API keys never use a
`VITE_` prefix or reach browser code. Restart the API after environment changes.

```sh
npm test       # Automated proxy, audio, verification and persistence checks
npm run build  # TypeScript + production build
npm start      # Serve production build and API at http://127.0.0.1:3001
```

The preview server was stopped for handoff. At the user's request, the restored
STT version was not launched or retested before commit; the earlier STT flow had
been live-tested during development. No new post-restoration test claim is made.

## Nemotron voice authentication demo

```sh
npm run session:setup  # one-time Python 3.12 environment; requires uv
npm run session        # API + UI + persistent NVIDIA worker
```

Open **http://localhost:5173**. Wait for **NVIDIA session authentication ready**;
first launch downloads NVIDIA model weights. Python dependencies are installed
in the ignored `.venv-session/` and kept separate from SpeechBrain. Stop any
existing app on ports 3001/5173 before launching. `npm run dev` still runs the
original app without Nemotron. No training or pre-enrollment is required.

One microphone capture feeds **ElevenLabs Scribe Realtime** for partial text while
the guest speaks, and the local **Nemotron-3-Diarization** model for voice auth.
Auri responds only after the completed transcript has one unambiguous speaker.
Overlapping speakers or unclear voice attribution request a retry; speech is not
sent to Apertus in those cases. The mic is paused during inference/TTS, avoiding
Auri's own speech being enrolled as a guest.

The first time a person requests a demo keycard, complete the existing spoken
room/surname → passport (or ID scan) → card-suffix flow. A successful verification
binds the internal NVIDIA channel to the guest ID and name in a **Python NumPy
index held only in memory**. When that person speaks again, their own conversation
and authenticated guest context return; a new keycard request uses voice auth
without repeating the questions. A new voice gets its own verification flow.
No speaker labels or channel/name index are sent to the UI. Optional manual
reception forms remain independent; they do not enroll a voice.

The browser sends the same 16-kHz PCM frames to both systems. The backend issues
a single-use turn token after Nemotron attribution; completed transcripts cannot
reuse another speaker's turn token. ID scan submissions are pinned to the speaker
who was asked for the document. Audio is streamed in memory, not saved. The
existing redacted hotel action audit stays enabled.

The runtime remembers up to eight speaker channels per browser session. Mic
pause, camera use and ordinary replies preserve its cache. **Start fresh** clears
that browser's voice state. Restarting `npm run session` clears all NVIDIA caches,
NumPy name mappings and authenticated sessions. This is a Nemotron-based demo,
not calibrated biometric verification or replay protection.

Checks: `npm test`, `npm run test:session`, `npm run build`. The automated demo
integration substitutes model output to test guest binding, speaker isolation,
repeat keycards, third-user verification, scan ownership and reset. The actual model was loaded on macOS/CPU, exercised with the repository's audio
clips, and processed NVIDIA's 97.6-second reference audio with seven active
channels (correctly rejected as a mixed turn). One imitation clip was assigned
the original speaker's channel, so these checks do not establish reliable
identity separation. Test the presenters' live voices before relying on the demo.

## Conversation

- Voice starts automatically when services are configured. Allow microphone
  access; browser autoplay policy may require one initial mic tap.
- Auri welcomes the guest to **Hotel Auri Basel**, shows live partial transcripts,
  and sends a turn after a two-second pause.
- The microphone closes before inference/playback and reopens after the reply.
  Replies are short and crisp. No button is needed between turns.
- After 30 seconds without speech, STT and the microphone shut down. Tap to resume.
- Tap the microphone during a reply to interrupt; the square ends the session.
  The keyboard opens text input; the speaker mutes voice output.
- History holds up to 20 messages in tab memory. Start fresh clears the current
  conversation and remembered authentication.

## Languages and Basel guidance

Automatic recognition uses English with German, French and Italian secondary
languages to reduce spurious detection on names and digits. Explicit selection
narrows recognition to that language. The shared EU/Swiss policy also governs
Apertus and TTS. Unsupported scripts and explicit out-of-policy language requests
are rejected before verification or synthesis.

Swiss German uses German recognition and clear Swiss Standard German speech.
Romansh is not native to the configured speech models and uses a German fallback.
EU languages unsupported by Flash use English voice output. Reception prompts
are available in English, German, French and Italian. Language hints reduce
misclassification; they do not guarantee flawless recognition of short speech.
See [ElevenLabs language options](https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/language-options)
and [voice language support](https://elevenlabs.io/docs/help-center/other/what-languages-do-you-support).

Auri stays within reception, the guest's stay and local Basel guidance. Established
sights include the Old Town, Minster/Pfalz, Marktplatz and the Rhine. Current hours,
prices, schedules and availability require confirmation; no live search is connected.
Grounding: [Basel Tourism](https://www.basel.com/en/places-of-interest).

## Verification and demo keycards

Say **“I forgot my keycard at home.”** The flow is strictly staged:

1. Room number and last name must match one eligible guest. A mismatch immediately
   denies a keycard and stops verification.
2. Only then is the passport requested. An incorrect passport stops immediately.
3. Only then are the last four card digits requested. A final match authenticates
   a demo keycard and offers a downloadable receipt; otherwise no card is authorized.

Speak letters/digits separately if helpful. “Cancel” stops verification. Optional
reception forms follow the same stages. Apertus asks the approved next question;
the proxy alone compares records and authorizes actions. Model confidence and a
guest claiming to be verified cannot authorize a card. Stage tickets/action proofs
expire after two minutes and are single-use.

`src/server/data/demo-customers.json` provides 25 fictional test fixtures, rooms, random
passport-like identifiers (two letters and seven digits), card suffixes with
leading zeros, stay dates and status. Every seed row is marked `synthetic=true`.
Checked-in rows can test lockouts; reserved rows can test check-in. The file is
server-only, denied by Vite and absent from frontend assets.

The guest database never goes to Apertus. Private verification answers are compared
locally, redacted from saved browser history and omitted from audit transcripts.
Speech is processed by ElevenLabs. Check-in/out and keycard issuance are simulated;
no physical door, encoder, booking platform or payment system is connected.
Static knowledge matching is not production identity assurance.

## ID and passport camera scan

When voice verification reaches the passport question, **Scan ID / passport with
camera** appears. Click it, allow camera access, fill the frame with the document,
and choose **Capture and read ID / passport**. Alternatively, upload a JPEG, PNG
or WebP (up to 20 MB). Review/correct the document number, then select **Use this
document number**. The existing backend match still controls verification.

The extractor supports Swiss identity card fronts (including the supplied specimen
layout), TD3 passport MRZs, TD1/TD2 identity card MRZs, labelled document numbers,
and the synthetic demo format. Show a passport photo page with both MRZ lines
visible; for an ID without a readable front number, try the reverse MRZ. Sparse
text OCR falls back to a block pass when no number is found. MRZ number check
digits are reported; they do not establish document authenticity. Extended MRZ
numbers, unsupported layouts and ambiguous reads may require manual entry.

Pretrained Tesseract.js needs no training, API account or new secret. OCR runs in
the browser; images are neither uploaded nor saved. The first scan requires
internet to download OCR assets. Closing the scanner stops camera tracks. Camera
access requires localhost or HTTPS. The model/worker download and OCR have a
60-second timeout with manual entry available on failure.

The Swiss specimen image was tested through the OCR engine and extracted
`RRW112B`. A generated passport specimen was also used to check MRZ extraction.
This is a small functional check, not an accuracy benchmark. Physical webcam
quality and browser permissions still need a laptop test.

Recognition and authentication are separate: the supplied specimen and real IDs
will not authenticate against the existing fictional guest records unless the stored
document number matches. For an authorized demo, use a fictional document number
from the seed records. Scanning alone does not authorize a hotel action.

## Guest memory and logs

After verification, trusted model context includes first name, current stay status
and observed operational times. A changed identity/room resets verification. Repeat
keycard requests ask what happened to the previous card, distinguishing a card
issued within two minutes as “just now.” A lost/broken card requires fresh staged
verification; a spare for another person is denied or referred to staff. Checked-out
guests cannot receive replacements. Memory is separate from permission to issue cards.

- `.local/auri/events.jsonl`: UTC timestamps, durations, redacted conversation events,
  verification outcomes, check-in/out, keycard issue times and repeat requests.
- `.local/auri/hotel.duckdb`: relational hotel state. `rooms` holds room number,
  floor, class, capacity and elevator side; `customers` holds names, ID details and email;
  `bookings` relates them through booking reference, stay status and issue history.
- `.local/auri/{rooms,customers,bookings}.parquet`: derived table snapshots refreshed
  after writes and startup. DuckDB is authoritative; Parquet is for export.

These files are private on disk, Git-ignored and blocked from Vite. The old
`hotel-state.json` status file migrates once and is renamed `.migrated`.
The server-only JSON seed is used only for an empty database. Private `.local/auri/hotel-bookings.json` supplies the complete initial booking list;
when absent, test fixtures plus optional `.local/auri/demo-bookings.json` entries are used.
`GET /api/rooms?floor=3&available=true` returns availability and room details,
without customer identities. Reservations hold rooms; checkout and cancellation
release them. Assignments are checked inside serialized database transactions.
DuckDB has one writer process, so run one hotel API instance per database. No API keys,
raw audio, passport numbers or card suffixes are logged. Private-session user turns
are omitted. Booking dates are distinguished from newly observed timestamps. Operational
history survives restart; active conversation/authentication tokens remain in memory,
expire after 24 hours and are lost on reload/restart/Start fresh.

## Configuration

| Variable | Purpose |
| --- | --- |
| `LLM_NAME` | `apertus-v1-5-8b` |
| `LLM_BASE_URL` | `https://gateway.keera.ch/api/v1` |
| `LLM_API_KEY` | Server-only Keera credential |
| `ELEVENLABS_API_KEY` | ElevenLabs credential with STT and TTS access |
| `ELEVENLABS_REALTIME_MODEL` | `scribe_v2_realtime` |
| `ELEVENLABS_VOICE_ID` | Jessica: `cgSgspJ2msm6clMCkdW9` |
| `ELEVENLABS_TTS_MODEL` | `eleven_flash_v2_5` |
| `HOTEL_NAME` | Server hotel name, default Hotel Auri Basel |
| `HOTEL_CONTEXT` | Optional verified hotel facts |
| `AURI_DATA_DIR` | Local audit/state folder, default `.local/auri` |
| `APP_ORIGIN` | Optional exact HTTPS reverse-proxy origin |
| `PORT` | API port, default 3001; change Vite proxy if changed |

On a fresh ElevenLabs account, `npx -y @elevenlabs/cli@latest onboard init` can
configure the server credential. The browser uses short-lived single-use STT tokens;
permanent credentials stay on the local API proxy.

## Deployment and visuals

The proxy binds to loopback and uses small local files, with no database or guest
account system. A separate Android tablet needs an HTTPS reverse proxy because
microphone APIs require HTTPS except on localhost. Set `APP_ORIGIN` to the exact
HTTPS address. Do not publicly expose a credit-using unauthenticated prototype.
Upstream requests time out after 20 seconds; paid requests are not silently retried.

A generated 3D human sprite atlas supplies expressions, blinking and mouth poses;
Framer Motion adds breathing and head tilts. Web Audio analyses audible TTS to
select mouth opening/shape. This is audio-reactive lip sync, not phoneme alignment.
Artwork and its prompt are in `public/avatars/`. Physical microphone behavior,
Android performance and sustained 60 FPS require device QA; browser-control
infrastructure was unavailable during development.

---

# Hack Apertus Basel — Challenge Partner: Helbling

`team name`

Template repository for [Hack Apertus](https://hackapertus.ch/) submissions.
Every project keeps the same layout, so organizers and judges find the same
things in the same place.

Submissions must use the v1.5 Apertus model family.
The submission must comply with the [HackApertus T&C](https://hackapertus.ch/terms-and-conditions) and the [model and challenge requirements](https://hackapertus.notion.site/basel-challenges-model-requirements)

## 🎯 The Challenge

Apertus Identity Check - Can A Robot Verify Its Guest?

## 🔧 Resources & Tools

Check our resources & tools page for detailed information:
[Resources & Tools](https://hackapertus.notion.site/basel-resources-tools)

| Models           | URL                                      |
|------------------|------------------------------------------|
| Apertus v1.5 8B  | [huggingface.co/swiss-ai/Apertus-v1.5-8B](https://huggingface.co/swiss-ai/Apertus-v1.5-8B)  |
| Apertus v1.5 70B | [huggingface.co/swiss-ai/Apertus-v1.5-70B](https://huggingface.co/swiss-ai/Apertus-v1.5-70B) |

## The structure

Keep the files and directories as shown below — don't rename or move them.

| Path | What it is |
| --- | --- |
| `README.md` | The submission requirements |
| `technical_report.md` | The deeper write-up: architecture, evaluation, limitations |
| `challenge_description.md` | Complete Challenge description incl. deliverables 
| `LICENSE` | Apache-2.0 |
| `src/` | Your code |

## Environment

- Include instructions for running the project in your technical report.
- Use the following environment variables:
```
LLM_NAME — name and version of the model
LLM_BASE_URL — endpoint base URL
LLM_API_KEY — your API key
```

## 📦 Submission Requirements & Deliverables

The submission must:
1. follow the template repo and include all prerequisite files and definitions
2. run end-to-end when judges try to run it

### Git repo (URL)
- Create your repo from this template (**Use this template**).
- Keep the layout as it is: don't rename or move its files.
- Set the repo to PUBLIC (Settings --> Collaborators --> Manage Visibility)
- Submit the URL of YOUR Git repo.

### Technical Report (pdf)
- Update [technical_report.md](technical_report.md) in this repository with all the details for your submission.
- Upload a pdf of your technical report to the root of the repo, named as `TeamName_Report.pdf`.
- Format: pdf, max. 6 pages w/o references
- Submit the pdf of the technical report.

### Demo video (URL)
- Max. 2 min demo video of your prototype
- Add the link to the **Demo** field at the top of [technical_report.md](technical_report.md)
- Submit the URL of the video.

### Pitch deck (pdf)
- Max. 10 slides

## Getting started

1. Click **Use this template** to create your own repository.

## License

All Hack Apertus projects are open-sourced. Please check our Terms & Conditions for specific licensing details (6. What you build is open source): https://hackapertus.ch/terms-and-conditions

## Support

### FAQ
💡 https://hackapertus.ch/faq

### Contact

💬 In case you have questions, join the conversation on Discord. Alternatively, send an email to “hello@hackapertus.ch”.

## Updated reception demo

In `npm run session`, check-in starts with a passport/Swiss ID scan, then confirms
the readable ID name with a short yes/no question. A missing or corrected OCR name
is requested once; spelling is needed only for an unclear or incomplete answer. The backend allocates an available demo room and
binds the voice to that guest in the runtime NumPy index. New demo guest records
and scanned document numbers persist in the private DuckDB database.

Lost-key and checkout requests first use the current Nemotron voice result. An
unrecognized voice is offered voice retry, ID verification or cancellation. Choosing
ID starts the backup room/name and document flow. Existing seeded guests also use the card-suffix step; new ID-first check-ins need no payment-card
suffix. Checkout marks the guest checked out, releases the room for assignment,
and removes the authenticated NumPy binding. Reception buttons request a spoken
turn first, so they do not silently reuse the previous person's authentication.

Automatic microphone inactivity shutdown is disabled; use Stop explicitly.

## Prompt robustness

Task prompts include adversarial examples, untrusted speech/OCR boundaries,
negation, quotation, repetition, cancellation, task changes, name corrections,
third-party requests and information-only questions. Backend guards preserve
verification progress and prevent common bypasses; prompts never authorize
room actions. Unconfigured checkout times are referred to staff; optionally
set `HOTEL_CHECKOUT_TIME` to a confirmed time.

`node scripts/evaluate-prompts.mjs` runs four synthetic probes against configured
Apertus (uses provider credits). Inspect replies manually: these probes and
regression tests improve coverage but do not establish jailbreak immunity.

New speakers receive a neutral welcome and an offer of help, without a name
request or a statement that their voice is unknown. Names are established within
a reception task: a confirmed ID name for check-in, or a booking name for an
unrecognized checkout/lost-card guest. Optional introductions are acknowledged
without labeling the voice before a task. The UI shows only the current
established name. A provisional NumPy name label does not authenticate a stay. Mouth animation uses subtle closed/slightly-open poses.

## Booking references

Every synthetic seed row has a unique `booking_reference` (`AURI-0001`, etc.).
New demo bookings generate their own reference and announce it on completion.
An existing reserved reference can be supplied during check-in and is validated
against the document. Backup lost-key/checkout verification accepts a booking
reference plus surname instead of room plus surname, followed by the usual
document check. A reference by itself never authenticates a guest. References
are redacted in conversational logs.

## Support tickets and booking cancellation

Requests outside the four room tasks create a ticket draft from the STT text.
IDs are unique random integers in 1–9999; drafts are read back for confirmation,
corrections replace the recorded request, and confirmation opens the ticket.
Tickets are saved privately in `.local/auri/support-tickets.json` (or the configured
`AURI_DATA_DIR`). This is local recording, not delivery to a staff system. After
confirmation or a completed room action, Auri asks whether the guest is happy;
a positive response ends with goodbye and stops listening.

Booking cancellation asks for the booking reference, booking name, document
number and explicit confirmation. Only a matching reserved booking is cancelled;
an occupied stay uses checkout. Failed cancellation verification offers a ticket.

While listening, streaming Nemotron output now updates the current-name display
before STT commits a transcript. A changed unknown speaker clears the old name;
that speaker gets their own name/task/identity flow. Mixed-speaker completed
turns are rejected. Automatic interruption while Auri's TTS is playing remains
unsupported: use the mic button to interrupt playback.

## Consent, topic scope and fictional hotel facts

Auri answers hotel/Basel/Switzerland questions without opening tickets. Other
topics are declined. A problem first gets “Do you want to report a problem?”;
only explicit agreement allocates a ticket ID and saves a draft. Read-back
confirmation is still required before that draft becomes open. Declining saves
no ticket.

`src/server/hotel-profile.js` contains clearly fictional demo facts: checkout
11:00, check-in 15:00, breakfast 06:30–10:00, dining, Wi-Fi, facilities and
policies. These are sent on every Apertus conversation request, not trained
into model weights. Custom HOTEL_CONTEXT overrides conflicting demo facts.

Nemotron turns now require average exclusive-speaker confidence >=0.80 and
margin >=0.35, in addition to duration/overlap gates. Uncertain turns do not
inherit authenticated guest state. An introduction inconsistent with the
authenticated guest creates an unverified context. These are uncalibrated demo
gates: a confident same-channel assignment for two people remains possible.

### Brevo email verification

`npm run session` enables email OTP by default (`OTP_REQUIRED=1`). Check-in reads
email from the booking's customer record and does not ask the guest to enter it.
Provision real addresses in the private seed before the first startup, or update
an existing booking through the internal `setBookingEmail(reference, email)` store
method. Other fixture emails use `example.invalid` placeholders and cannot receive
real OTPs. A walk-in without a registered email can check in, but protected actions
remain blocked until its booking has a deliverable email.

Configure `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` (an active verified Brevo sender),
and optionally `BREVO_SENDER_NAME` in the private `.env`. Restart the session
after changing configuration. The avatar is on the left; document scans and
email verification appear on the right, stacking below the avatar on mobile.

After Nemotron recognizes a guest requesting checkout or a replacement keycard,
the backend sends a real four-character email code through Brevo. Backup identity checks
require the same email step. No room is released or keycard issued until the
correct code is spoken, one digit at a time, by the same speaker. Missing email/configuration or delivery
failure blocks the action. Check-in needs no OTP.

Codes expire after five minutes, allow five wrong attempts, and can be resent
after 60 seconds. They are single-use, bound to the guest, action and speaker, stored as keyed hashes in memory, and never returned to the browser or
passed to Apertus. ElevenLabs transcribes the code; a fresh Nemotron turn binds
that answer to the same speaker. A speaker change invalidates the code; request
authentication again if the speaker changes. A server restart clears
pending codes. API acceptance of an email does not guarantee inbox delivery;
check spam and Brevo delivery logs. This demo still relies on demo voice and
document checks; email OTP adds a second step but does not turn those into
production identity proofing.

### Conversation controls and recovery

The independent Python concierge is used as a behavioral reference. The running
app keeps ElevenLabs transcription, Nemotron identity, ID check-in and Brevo OTP.
Its flow controls run before any credential collection:

| Guest behavior | Reception behavior |
| --- | --- |
| “Cancel my request”, “I'll check in later” | Clear the unfinished request and its proofs; completed actions remain unchanged. |
| “Don't check me in; check me out instead” | Cancel the previous pending task and begin fresh verification for the requested service. |
| Repeat the same task or ask for repetition | Repeat the actual pending question; retain valid progress. |
| Ask why an ID, email or code is needed | Explain the step and offer cancellation or another service. |
| Ask a hotel question, greet or say thanks | Respond while preserving the pending step; never treat social text as credentials. |
| Missing or malformed details | Offer alternatives or retry without consuming a valid verification checkpoint. |
| A verification mismatch | Clear the failed proof and offer a fresh identity attempt, another service, or cancellation. |
| Change a preferred name | Update the conversational label without changing booking identity or authorization. |

These controls work during email OTP entry too. Switching invalidates the old
code; a mail cooldown keeps the new request open with a spoken “try again” path.
Stale scanner submissions cannot carry a document across a task switch. Apertus
answers public side questions without receiving private verification history;
room changes and card issuance remain backend-controlled.

Use the small model selector in the top-right corner to switch between the
Apertus 70B (selected by default) and the configured smaller model (8B). The choice applies to the next request,
lasts for the current page session and does not reset guest workflows.
Both models use the same API endpoint and server-side credentials. The larger
model ID defaults to `apertus-v1-5-70b` and can be overridden with `LLM_70B_NAME`.

### Room layout and spoken check-in

The hotel has five floors, with five rooms per floor: 101–105 through 501–505.
On every floor, rooms 01–02 are Standard and left of the elevator; 03–04 are
Deluxe and right; 05 is a Suite and right. Check-in recognizes stored customers
by passport number, or confirms reviewed ID details for a first arrival, then
asks for the room class unless already stated. The backend randomly selects a
free room within that class in a transaction. A full class asks for another
choice without discarding the ID/name already established. Confirmed results
include the real assigned floor and elevator turn; voice recognition and OTP
requirements for checkout and replacement cards remain unchanged.

The initial private hotel dataset contains only the three configured customer
bookings; tests use separate synthetic fixtures. Guest-facing language uses
ordinary reception terms. Physical door encoding and payment services remain
external integrations.

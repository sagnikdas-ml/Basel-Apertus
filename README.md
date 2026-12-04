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
`VITE_` prefix or reach browser code. Restart the API after environment edits. The CSV seeds the registry on first run; subsequent stays and walk-ins persist in the private state file.

```sh
npm test       # Automated proxy, audio, verification and persistence checks
npm run build  # TypeScript + production build
npm start      # Serve production build and API at http://127.0.0.1:3001
```

## Local voice recognition (integrated auth + recognition)

The existing UI is retained on branch `integration/reception-voice`. `recognition`
provides the local ECAPA engine, three-template enrollment, SQLite retention,
quality checks, per-probe median scoring and competitor margins. `auth` contributes
the fail-closed decision policy; its original CLI remains in `auth/helbling_auth.py`
for research. The app runs **one** recognition engine. No human MP3 assets were copied.
The complete behavioral contract and fictional examples are in [USER_STORY.MD](USER_STORY.MD).

On this Mac, Python 3.12, the isolated dependencies, public ECAPA weights and the
private service token are already installed/configured. Start two terminals:

```sh
npm run voice  # Private speaker-only service on 127.0.0.1:8001
```

```sh
npm run dev    # UI on http://localhost:5173 and API on 127.0.0.1:3001
```

For a fresh machine, install `uv` (or Python 3.12) and Node 24+, then run once:

```sh
npm ci
bash recognition/setup_local.sh
```

The setup script uses CPU Torch on Linux and normal macOS wheels on Apple Silicon,
installs a bundled local FFmpeg fallback, preserves existing `.env` credentials,
generates a private service token and downloads/loads public model weights.
It requires internet during setup. It does not record audio or make paid API calls.
The integrated runtime exposes only private voiceprint routes; standalone recognition
STT/TTS demos remain separate research tools and are not used by the app.
Without a running/configured voice service, existing detail verification still works.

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

**Check-in:** say “Hi, I’m Emily and I want to check in.” Auri retains volunteered
fields and asks only for missing first name, surname, demo passport and card last four.
Existing reservations must match their private credentials; walk-ins get an available
demo room. Only completed registration activates the stay and records the current
time. Enrollment is optional: consent, then three distinct six-second local recordings.
Refusal or a service outage does not block an otherwise valid check-in.

**Check-out or lost keycard:** a room claim/remembered room chooses the enrolled guest.
A very strong local voice result **skips surname, passport and card checks**. Each probe's
median cosine score must be at least 0.80, with a competitor margin of at least 0.10
when other templates exist. The private service computes this on unrounded scores.
These configurable experimental thresholds are not calibrated probabilities or liveness.
An ordinary/uncertain match, expired/missing enrollment, poor audio or unavailable
service falls back to the following stages; clear `no_match` denies the current attempt.

1. Room number and surname match an eligible guest; otherwise stop.
2. Passport matches; otherwise stop before requesting card digits.
3. Card last four matches; otherwise stop. Only then authorize the demo action.

Speak letters/digits separately if helpful. “Cancel” or Stop ends the pending attempt.
Optional typed reception forms use the same workflow and cannot bypass voice decisions.
The Node backend authorizes; Apertus receives no records and cannot invent a match.
Approved questions are spoken directly without another model round trip. Browser scores,
claimed verification, stale captures and replayed proofs cannot grant authorization.
Action proofs expire after two minutes and are single-use; pending sessions expire after
ten minutes. A private local recorder owns the microphone during biometric samples:
those samples never enter Scribe or Apertus, and cloud STT is closed throughout capture.

`src/server/data/demo-guests.csv` contains 60 fictional guests, rooms, random
passport-like identifiers (two letters and seven digits), card suffixes with
leading zeros, stay dates and status. Every row is marked `synthetic=true`.
Checked-in rows can test lockouts; reserved rows can test check-in. The file is
server-only, denied by Vite and absent from frontend assets.

The guest database never goes to Apertus. Private verification answers are compared
locally, redacted from saved browser history and omitted from audit transcripts.
Speech is processed by ElevenLabs. Check-in/out and keycard issuance are simulated;
no physical door, encoder, booking platform or payment system is connected.
Static knowledge matching is not production identity assurance.

## Guest memory and logs

After verification, trusted model context includes first name, current stay status
and observed operational times. A changed identity/room resets verification. Repeat
keycard requests ask what happened to the previous card, distinguishing a card
issued within two minutes as “just now.” A lost/broken card requires fresh staged
verification; a spare for another person is denied or referred to staff. Checked-out
guests cannot receive replacements. Memory is separate from permission to issue cards.

- `.local/auri/events.jsonl`: UTC timestamps, durations, redacted conversation events,
  verification outcomes, check-in/out, keycard issue times and repeat requests.
- `.local/auri/hotel-state.json`: persistent demo status, observed check-in/out times,
  full private guest registry (including new walk-ins), status, observed timestamps, last issuance and count; the CSV is only a seed.

- `.local/auri/voiceprints.sqlite3`: local sensitive speaker embeddings, never raw
  recordings, with 48-hour expiry. The service purges expired templates every minute
  and deletes checkout templates, including retrying deletion after an outage.

All these files are private on disk, Git-ignored and blocked from Vite. No API keys,
raw audio, passport numbers or card suffixes are logged. Private-session user turns
are omitted. CSV dates are distinguished from newly observed timestamps. Operational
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
| `VOICEPRINT_SERVICE_URL` | Private loopback service, `http://127.0.0.1:8001` |
| `VOICEPRINT_SERVICE_TOKEN` | Private shared service token, generated by setup |
| `VOICEPRINT_STRONG_THRESHOLD` | Experimental per-probe strong score, default `0.80` |
| `VOICEPRINT_STRONG_MARGIN` | Experimental competitor margin, default `0.10` |
| `PORT` | API port, default 3001; change Vite proxy if changed |

On a fresh ElevenLabs account, `npx -y @elevenlabs/cli@latest onboard init` can
configure the server credential. The browser uses short-lived single-use STT tokens;
permanent credentials stay on the local API proxy.

## Deployment and visuals

The proxy binds to loopback and uses small local files, with no guest account system; only the optional voice sidecar uses SQLite. A separate Android tablet needs an HTTPS reverse proxy because
microphone APIs require HTTPS except on localhost. Set `APP_ORIGIN` to the exact
HTTPS address. Do not publicly expose a credit-using unauthenticated prototype.
Chat/TTS requests time out after 20 seconds; local voice scoring after 15 seconds and enrollment after 45 seconds; paid requests are not silently retried.

A generated 3D human sprite atlas supplies expressions, blinking and mouth poses;
Framer Motion adds breathing and head tilts. Web Audio analyses audible TTS to
select mouth opening/shape. This is audio-reactive lip sync, not phoneme alignment.
Artwork and its prompt are in `public/avatars/`. Physical microphone behavior,
Android performance and sustained 60 FPS require device QA; browser-control infrastructure was unavailable during integration. Microphone capture
uses AudioWorklet rather than animation frames, stays open on ordinary window blur,
and resumes a suspended context on focus/visibility return. Browser/OS background
suspension, denied permissions and the deliberate 30-second idle stop still apply.
Physical background-tab behavior requires device QA.

Integration validation: JavaScript policy/API/audio lifecycle tests, Python recognition
tests with synthetic embeddings, a production build, a running private service info
request, and actual FFmpeg + ECAPA inference on a generated tone. No speaker accuracy
or end-to-end microphone claim follows from synthetic tests. Use consenting held-out
speaker recordings for genuine/impostor, replay and cloned-voice evaluation. No paid
ElevenLabs/Keera requests were made during this integration.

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

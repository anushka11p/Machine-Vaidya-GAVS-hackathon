# Machine Vaidya

Connected acoustic monitoring and owner-managed maintenance for small workshops. The original idea and roadmap are preserved in [submission context](docs/submission-context.md).

## Run and connect

For the submission video, use the separate [recording workshop and walkthrough](docs/submission-video.md). `npm run submission` prepares clearly labelled simulated audio and runs its dashboard at http://localhost:51874/. The actual workshop and its recordings remain separate.

- Desktop: **http://localhost:51873/**
- Android on the same Wi-Fi: **https://192.168.31.88:5443/** (current computer address)
- On the desktop, open **Phones**, follow its Android certificate guide and generate a pairing code. Enter the code on the phone. Never bypass a certificate warning.

The assistant must keep this project's server running during development. Temporary test servers are separate. Reuse the existing preview rather than launching duplicates. `start-server.cmd` starts the desktop/API server; with `data/mobile-access.json` present, it also starts LAN HTTPS on 5443 and a public-CA-certificate-only download endpoint on 5442. No firewall settings or public tunnels are changed.

Python 3.11+ and the packages in `requirements.txt` are required (already installed here):

```powershell
python -m pip install -r requirements.txt
python server.py --port 51873
```

For another Wi-Fi address, run `python mobile_setup.py --ip YOUR_COMPUTER_WIFI_IP`, then restart this project server. The phone must install the generated workshop CA itself before Chrome can access its microphone. The guide explains certificate trust and removal. Private keys stay under ignored `data/tls/`; only the public CA certificate is downloadable.

## Working product flow

1. Add a real machine, location, listening position and load. A new backend starts empty; existing browser history is imported once with provenance preserved. The Overview shows only your real machines.
2. On the same phone and marked position, open Listen. If learning is incomplete, confirm normal operation and choose Finish setup & monitor: remaining 30-second normal rounds are saved automatically before monitoring starts. You can alternatively collect three normal rounds manually. Aim for 30 seconds. Record in-browser or upload 3–45 second audio. Three sessions establish a **provisional** baseline; they do not establish industrial accuracy.
3. Open **Listen**. After you grant microphone permission, actual input levels appear and nonoverlapping four-second WAV windows reach the backend. Server-side FFT features are compared only with this machine and load. Keep the phone safely near one machine, with the screen and page open.
4. Three consecutive compatible changed windows create one incident. Normal readings, rejected audio, session changes and long gaps break persistence. Evidence includes frequency bands, energy ratio, dominant-frequency change, urgency and inspection hypotheses. A component fault or failure date is never claimed as confirmed.
5. Save worker text observations and original voice recordings on the shared timeline. Voice reports are playable and are not scored as machine sound. Whisper base transcribes them locally on request; machine transcripts require review.
6. Open **Repairs**, generate a Lyzr proposal or write an inspection plan, then approve or defer it. Arrange the mechanic visit directly; the app does not send bookings automatically. Historical contacts, quotes and visits remain stored, but their separate desk is no longer in the simplified interface.
7. Log mechanic findings after approval. A matching normal follow-up captured after the repair verifies it. Uploaded verification audio also requires explicit confirmation that it was recorded after the repair.

## Backend and offline behavior

FastAPI + Uvicorn serve commands, bounded audio ingestion, protected playback/download, snapshots, exports, devices and server-sent update events. SQLite WAL stores indexed machines, recordings, incidents, events, contacts, quotations, services, raw audio, idempotency IDs and paired devices. Transactions serialize mutations. Retrying a request cannot duplicate its operation; reusing an ID for different data is rejected.

Desktop ownership is granted only through loopback. LAN clients require a five-minute, single-use pairing code. Owner/operator tokens are hashed at rest, expire after 30 days and can be revoked. Operators can record and observe; approvals, contact changes, pairing and local AI proposal requests require an owner. API docs: `/api/docs`.

SQLite is authoritative across devices. IndexedDB is an offline cache and durable pulse outbox. A cached, calibrated workshop can start a new session entirely offline or continue during network loss; on-device results are explicitly provisional. Original audio, timestamps and IDs are replayed for backend verification on reconnect. Offline-created sessions are identified as imported offline evidence. Reconnection begins a new live session. Backgrounding, a disconnected microphone or processing overload stops capture visibly.

**Offline outbox** shows rejected uploads and recovery actions. One invalid entry does not block later valid pulses. Download a pending WAV before explicitly removing its local copy. Recording stops at 300 queued windows to bound device storage. Offline approvals and service confirmations are not silently accepted.

Snapshots contain 120 recent monitoring windows and 300 normal sessions per machine/load, plus 300 recent events. Full history remains in SQLite and JSON export. The baseline uses only confirmed normal sessions; monitoring never trains it automatically. Writes are incremental. Original audio has a default **1024 MB budget**, configurable through `MV_AUDIO_LIMIT_MB` in `.env`; capture stops at the budget and no audio is silently deleted. JSON exports omit raw audio. Download WAVs separately and back up `data/` with the server stopped or SQLite's backup API.

Imported browser features are marked `legacy-import`; they are not represented as backend-analyzed raw audio. Legacy WAVs are transferred from their original browser to the backend when that browser reconnects; unavailable originals are reported rather than fabricated.

## AI, speech and deployment

The active maintenance adviser is the configured **Lyzr Agent Studio** agent. The API key, agent ID and user ID stay on the server. Watch, Planner, Parts and Manager are four validated sections from one inference; unchanged proposals are cached. The normal-audio-v2 acoustic model governs condition independently. Owner approval is always separate. [Agent configuration](docs/agents.md).

Whisper base transcribes worker voice reports on CPU; eSpeak NG speaks English, Hindi and Kannada. The production image includes their runtime assets. Ollama/Qwen is an optional workstation fallback only when AI_PROVIDER=local is selected explicitly.

[Render and Docker deployment](docs/deployment.md) covers persistent storage, HTTPS and owner sign-in. `render.yaml` selects a Free Docker web service with durable Turso libSQL storage; it does not itself publish the app. The free image uses CTranslate2 Whisper base CPU int8 and needs no GPU. The simplified UI contains **Overview, Machines, Listen, Repairs and Phones**, with English/Hindi/Kannada language selection.

Owner-reviewed noise/load alerts can be closed without claiming a repair; repeated alerts pause for five minutes while measurements continue. Mechanic-confirmed causes become searchable history only after a fresh normal verification pulse. Similar past signatures are historical references, not a current fault classification.

WhatsApp messaging, live dealer inventory, automated bookings, vibration hardware and separation of overlapping machines are not connected. Saved quotations and visits are actual owner-entered records.

One phone monitors one machine at a time. Physical Android microphone behavior, MIMII/DCASE evaluation, false alarms per machine-week, confirmed fault classification, lead time and production savings need field evidence. Controlled audio tests prove software behavior only.

## Verification and modules

```powershell
npm test
npm run check
# Requires Playwright + Chromium, provided in this environment:
npm run test:product
# Checks the translated core workflows:
node tests/language-browser.cjs
```

`tests/product-browser.cjs` starts an isolated database/server on 8771. It exercises actual HTTP commands, raw WAV analysis, AudioWorklet capture with controlled microphone PCM, cross-client history, alerts, approvals, repairs, verification and durable offline replay. Responsive screenshots are saved in ignored `test-results/product-*/`. It never writes to the user's workshop database.

`tests/test_product.py` covers persistence, authentication/pairing, replay, live-session isolation, invalid audio, repair timing and bounded history. `tests/test_server.py` exercises the actual FastAPI boundary and local-only processing. JavaScript tests cover on-device signal/domain behavior. The earlier `browser-smoke.cjs` and `frontend-qa.cjs` target the superseded browser-only architecture; the product browser suite is the current integration gate.

| Module | Purpose |
| --- | --- |
| `backend/api.py` | HTTP API, authentication, upload bounds, server events |
| `backend/store.py` | SQLite migrations, transactions, bounded snapshots and audio budget |
| `backend/domain.py` | Machine, pulse, incident, maintenance and device commands |
| `backend/signals.py` | WAV quality, FFT, normal model and inspection evidence |
| `backend/lyzr.py` | Lyzr Agent Studio proposals |
| `backend/local_ai.py` | Shared proposal persistence and optional Ollama fallback |
| `backend/local_speech.py` | Offline Whisper and eSpeak NG |
| `public/live.js` | Bounded AudioWorklet streaming and microphone lifecycle |
| `public/client.js` | API transport, cache and audio outbox |
| `public/app.js` | Connected UI actions and live-session coordination |
| `public/product-ui.js` | Listening, pairing and pending-audio views |
| `mobile_setup.py` | Workshop CA and LAN HTTPS provisioning |

Browser references: [microphone secure contexts](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia), [screen wake locks](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API). Background audio can be suspended even in an installed PWA; unattended continuous sensing needs dedicated hardware or a native foreground service.

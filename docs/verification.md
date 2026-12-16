# Current verification record

## Submission preparation — 14 December 2026

Pulled upstream `main` at `8c8ee42` (floor view, daily checks and baseline-health questions), then prepared the local `video/submission-ready` branch. The normal workshop remains separate from the submission workshop.

- **32 JavaScript tests passed.** Added checks for load-specific daily counts, persisted activity outside the bounded recording snapshot, and the translated demo label.
- **97 backend tests passed** with networking disabled in the Linux deployment runtime under a 512 MiB memory limit, including the actual libSQL SDK contracts. These test cloud transport through a local SDK contract fixture; this run does not claim a new public Render deployment.
- The complete browser journey passed: real AudioWorklet PCM analysis, normal learning, persistent changes, repair approval and verification, voice reports, offline replay, recovery/cancellation, pairing and responsive layouts. Evidence: `test-results/product-1797270776270`.
- English/Hindi/Kannada workflow checks passed: `test-results/language-1797269396777`. The submission browser also checks its translated label, setup editing, mechanic confirmation, vehicle registration, post-repair verification, 24 responsive routes and stale-status refresh after 31 simulated minutes: `test-results/submission-1797270974601`.
- The prepared local workshop generated an actual Lyzr proposal successfully. eSpeak NG returned valid English, Hindi and Kannada WAV explanations, and Whisper transcribed an English generated worker report. Machine-generated transcripts remain reviewable.
- Fixed daily checks counting a different operating load. Added a durable per-day/session ledger and schema migration so daily history survives the 120-window UI snapshot limit. Tests cover migration and restart without duplicate counts.
- Machine status is re-evaluated while idle so an old normal reading cannot remain green indefinitely without another workshop event.
- Actual preview health and strict-CA Android HTTPS both return 200. Its six machines, 29 recordings and paired device are preserved. The separate video dashboard is at `http://localhost:51874/#overview`; all demo screens are visibly marked as simulated audio.

The physical Android microphone test and industrial/native-speaker accuracy remain separate field checks. The submission fixture is not factory evidence. See [the recording walkthrough](submission-video.md).

## Earlier deployment evidence

The approved interface uses Cherry #670626 and Warm Ivory #F7F1EA, with Overview, Machines, Listen, Repairs and Phones. The restored Overview summarizes real machines only. Demo controls, separate maintenance/settings/global timeline pages and technical scores are outside the current visible flow by the user's explicit simplification request. Historical backend records are preserved.

| Requirement | Executed evidence | Result |
| --- | --- | --- |
| Normal learning, AudioWorklet listening, actual normal/changed PCM, persistent alerts, owner approval and repair verification | test-results/product-1796643884239 | Passed; isolated test database and controlled microphone audio |
| Offline capture, original-audio replay, expired-session recovery, microphone cancellation, pending-download/removal and worker voice through 503/offline reload | Same product browser run | Passed; original WAV hash, command ID, capture time and exactly-once replay checked |
| English/Hindi/Kannada registration, labels, errors, repair dialogs, pairing and literal owner data | test-results/language-1796642972142 | Passed; includes both setup guides and switching back to English |
| Template and data-preservation regressions; saved advice after language changes; voice outbox routing | npm test: 22 tests | Passed |
| Backend persistence, permissions, ingestion, Lyzr boundaries and hosted authentication | Native check: 70 pass, 23 SDK-only tests skipped; Free image: all 93 pass with networking disabled and 512 MiB memory limit | Passed |
| Responsive layouts and sidebar seam | test-results/audit-1796580910958 | No overflow across 7 routes at 360, 390, 700, 768, 1024 and 1440 px; rendered screenshots inspected |
| Production HTTPS, secure owner cookie, canonical inference, language speech, pairing/revocation and restart persistence | test-results/production-1796615092/report.json | Passed; real Docker app and Caddy, loopback-only port 5445, strict CA verification |
| Actual Lyzr Agent Studio inference | Same production run | Hindi proposal generated from synthetic evidence; evidence unchanged; repeated proposal cached; no owner approval or external booking |
| CPU offline speech recognition with production assets | Docker network disabled, one CPU, 2 GB memory limit | Completed; peak 1298 MB; transcript requires review and is not an accuracy benchmark |
| Existing workshop data | Native preview | Fan1’s real normal recording, paired Test1, and the user’s newly added machine preserved |

## Remaining external checks

Render Free is live at https://machine-vaidya.onrender.com on service srv-dcb9ljom7kps73bci6v0, using the Turso libSQL database in Mumbai. Public HTTPS health returns 200 with storage=libsql. Hosted owner sign-in and English/Hindi/Kannada rendering are verified. A hosted streaming interruption exposed a false-offline pairing issue; the tested HTTP fallback is included in the release. The local release archive contains source and deployment definitions, not runtime secrets or workshop records.

The user explicitly deferred the physical Android guided setup/continuous listening test. Controlled browser microphone tests cover those software flows; the physical phone test is not claimed complete. Native-speaker validation and industrial accuracy are not established by the controlled software tests. Whisper transcripts and AI proposals remain reviewable suggestions.

## Repository handoff

The original repository had only the idea README. The complete app is prepared locally on branch deployment/machine-vaidya under release/render-repository, with the original README preserved as docs/submission-context.md. A push was rejected with GitHub 403 because the authenticated chandrakiran-05 account lacks write access to anushka11p/Machine-Vaidya-GAVS-hackathon. The original main branch remains unchanged; the Free service is deployed from the fork branch. The requested pull request is now open from the published fork: https://github.com/anushka11p/Machine-Vaidya-GAVS-hackathon/pull/1. 

## Free hosting verification

- `Dockerfile.free` uses pinned CTranslate2 Whisper base CPU int8, one worker, no PyTorch/Transformers, and eSpeak NG. Isolated constrained tests completed at 387.44 MiB peak for the full three-language synthetic run under 512 MiB/no swap/0.1 CPU. A 27.49-second English report peaked at 404.96 MiB. Production PORT startup succeeded at 0.1 CPU.
- English generated speech was transcribed correctly. Hindi/Kannada robotic speech produced unreliable results; wrong-script transcripts are rejected, original audio is retained, and the error advises retrying or entering a note. Native human recognition accuracy remains unverified. All three TTS languages produced valid WAVs.
- `tests/test_remote_store.py` runs 23 product/transaction/row/error contracts against the actual libSQL SDK SQL engine, with only cloud transport simulated. These pass. Real cloud startup, authentication and reads now work. A 30-second, 48 kHz original WAV (2,880,044 bytes) was committed through the actual SDK to Turso, read through an independent connection with an identical SHA-256, then removed. Hosted owner sign-in survived the actual Render service replacement. The physical Android test was deferred by the user.
- Remote record snapshots use two SQL queries, preserve row ordering, and avoid per-record unchanged-row queries. One additional indexed query supplies durable daily-check totals. Remote writes commit to the primary; a storage outage returns 503 and original audio can be queued/replayed using its idempotency key. Worker voice reports are committed to IndexedDB before the first send, including the original WAV, command ID and capture time.
- Seven async-storage regressions verify that synchronous SQL stays off the ASGI event loop in uploads, authentication, provider requests and streaming updates. They also verify exactly-once voice replay, original WAV preservation, capture-time boundaries and compatibility with earlier voice-request fingerprints.
- The native workstation keeps SQLite and existing devices/recordings. Render Free has no disk and requires explicit Turso credentials rather than falling back silently to local-only storage.

- `tests/connectivity-browser.cjs` proves that an interrupted event stream cannot disable pairing when HTTP remains healthy, retry polling stays bounded, an actual HTTP outage disables online actions, and recovery restores them.

## Final deployed checks

Render Free serves the tested connection fallback from commit db95b8b. Public health reports HTTP 200 and libsql storage; cloud owner sign-in, pairing-code generation, session persistence through service replacement and all three interface languages were observed. Live status confirms Lyzr configuration and ready eSpeak NG/CPU int8 Whisper assets. The full browser journey passes after the hosted-connection fix. The live workshop starts empty, and the local preview retains all six machines, 29 recordings and the paired phone. No real workshop history was migrated or removed.

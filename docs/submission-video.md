# Submission recording

Open **http://localhost:51874/#overview** for the prepared video workshop. Your actual workshop remains at **http://localhost:51873/#overview** with its own database and recordings.

The video workshop is explicitly marked **Demo workshop · Simulated audio**. Its WAV files are generated test signals, analyzed by the real backend. They demonstrate the software workflow; they are not factory recordings or proof of fault-detection accuracy. The Lyzr proposal and local speech processing were actually executed.

## Start or rehearse again

Double-click `start-submission.cmd`, or run `npm run submission`. It creates a new isolated workshop and leaves the server running. If port 51874 already hosts the demo, the launcher reuses it rather than overwriting recordings.

For a completely fresh rehearsal while the first server remains open, run:

```powershell
python scripts/prepare_submission.py --serve --port 51875
```

Open the URL printed by the script. Each session has its own folder under `data/submission-demo/`; `normal.wav` and `changed.wav` are the two prepared upload files. The folder also contains `demo.json` with machine IDs. Existing workshop databases are never overwritten. Provider credentials remain in ignored local files and must not appear in the recording.

The ChatGPT browser can stay at 390×844 for a portrait recording. Repairs opens as a compact machine list; select a machine to see only its issue. Longer advice, plan fields and secondary actions are collapsed. For a landscape recording, use a desktop browser at 100% zoom, ideally a 1920×1080 screen. Close unrelated tabs, notifications, developer tools and provider settings before recording. Keep the app's simulated-audio label visible.

## Suggested 3–4 minute walkthrough

| Time | Show | Suggested narration |
| --- | --- | --- |
| 0:00–0:25 | Overview and the five floor tiles | “Machine Vaidya helps small workshop owners notice changes in machine sound. This demonstration uses simulated audio.” |
| 0:25–0:50 | Loom 08 → Learn normal | “Each machine learns its own normal sound at the same load and phone position. Three recordings create a provisional baseline.” Show the normal-operation confirmation. You can upload `normal.wav` twice to complete this machine's remaining rounds. |
| 0:50–1:15 | Loom 07 → Previous recordings / alert | “A repeated sound change raises an alert. It does not confirm a particular broken part or predict a failure date.” |
| 1:15–1:50 | Repairs → Loom 07 → AI proposal | “Lyzr explains the measured change and proposes an inspection. The owner makes the decision.” The running prepared workshop already contains a real generated English proposal; a fresh workshop can use **Generate AI proposal**. |
| 1:50–2:15 | Approve inspection plan | “Approval records my decision. I still confirm the mechanic's availability directly.” No booking or parts order is sent automatically. |
| 2:15–2:50 | Log completed repair, then verify | Enter clearly simulated repair notes, keep the confirmed cause unknown, and save. Open Loom 07 → Take a pulse, upload `normal.wav`, and confirm that it is a fresh post-repair check. The normal comparison closes the incident. |
| 2:50–3:15 | Switch Hindi / Kannada and play an explanation | “Owners can use their preferred language and hear the explanation.” Speech uses local eSpeak NG; it is a synthetic voice. |
| 3:15–3:40 | Phones and Pending audio when relevant | “A phone pairs with a single-use code. Original audio can be queued when the connection drops and replayed after reconnecting.” Use the actual workshop's Phones page for the Android HTTPS setup; this desktop demo is on localhost. |

To show anomaly detection from the beginning, use a freshly calibrated Loom 08 and upload `changed.wav` three times as monitoring checks. These are actual model evaluations of generated WAV files, not prerecorded alert animations.

Keep the browser screen open during microphone monitoring. For real machine recordings, add a new machine in the actual workshop and learn normal sound from that same machine and recording position; do not use the demo WAVs as a real machine's baseline.

## Recording limits

Physical Android behavior, native-speaker speech recognition quality and industrial detection accuracy are separate field checks. English generated-speech transcription was exercised successfully, but every machine transcript remains reviewable. No automatic WhatsApp messages, mechanic bookings, parts orders or machine shutdown are claimed.

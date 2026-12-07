# Current verification record

The approved interface uses Cherry #670626 and Warm Ivory #F7F1EA, with Overview, Machines, Listen, Repairs and Phones. The restored Overview summarizes real machines only. Demo controls, separate maintenance/settings/global timeline pages and technical scores are outside the current visible flow by the user's explicit simplification request. Historical backend records are preserved.

| Requirement | Executed evidence | Result |
| --- | --- | --- |
| Normal learning, AudioWorklet listening, actual normal/changed PCM, persistent alerts, owner approval and repair verification | test-results/product-1796580589966 | Passed; isolated test database and controlled microphone audio |
| Offline capture, original-audio replay, expired-session recovery, microphone cancellation, pending-download/removal | Same product browser run | Passed |
| English/Hindi/Kannada registration, labels, errors, repair dialogs, pairing and literal owner data | test-results/language-1796615394283 | Passed; includes both setup guides and switching back to English |
| Template and data-preservation regressions; saved advice after language changes | npm test: 18 tests | Passed |
| Backend persistence, permissions, ingestion, Lyzr boundaries and hosted authentication | npm run check: 55 Python tests | Passed |
| Responsive layouts and sidebar seam | test-results/audit-1796580910958 | No overflow across 7 routes at 360, 390, 700, 768, 1024 and 1440 px; rendered screenshots inspected |
| Production HTTPS, secure owner cookie, canonical inference, language speech, pairing/revocation and restart persistence | test-results/production-1796615092/report.json | Passed; real Docker app and Caddy, loopback-only port 5445, strict CA verification |
| Actual Lyzr Agent Studio inference | Same production run | Hindi proposal generated from synthetic evidence; evidence unchanged; repeated proposal cached; no owner approval or external booking |
| CPU offline speech recognition with production assets | Docker network disabled, one CPU, 2 GB memory limit | Completed; peak 1298 MB; transcript requires review and is not an accuracy benchmark |
| Existing workshop data | Native preview | Fan1’s real normal recording, paired Test1, and the user’s newly added machine preserved |

## Remaining external checks

Render has not been deployed. Its account is at the sign-in page; source repository selection and paid hosting confirmation are still required. The local release archive contains source and deployment definitions, not runtime secrets or workshop records.

Physical Android guided setup/continuous listening still requires the user's phone test. A saved real baseline and pairing record prove prior phone ingestion, not completion of the remaining two normal rounds or continuous capture. Native-speaker validation and industrial accuracy are not established by the controlled software tests. Whisper transcripts and AI proposals remain reviewable suggestions.

## Repository handoff

The original repository had only the idea README. The complete app is prepared locally on branch deployment/machine-vaidya under release/render-repository, with the original README preserved as docs/submission-context.md. A push was rejected with GitHub 403 because the authenticated chandrakiran-05 account lacks write access to anushka11p/Machine-Vaidya-GAVS-hackathon. No remote main branch or public Render service was changed. The user has been asked whether to grant original-repository access or use their own fork.

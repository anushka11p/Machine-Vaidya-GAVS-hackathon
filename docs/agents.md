# Lyzr Agent Studio

The deployable app uses the user's deployed Lyzr agent. Configure only on the server:

```dotenv
AI_PROVIDER=lyzr
LYZR_API_KEY=your_workspace_api_key
LYZR_AGENT_ID=your_deployed_agent_id
LYZR_USER_ID=your_account_email
```

The owner-only provider verification endpoint uses a read-only agent lookup; configuration instructions are in the provider setup guide. Generating a proposal spends inference credits; unchanged proposals are cached. The server sends measured sound features and recent saved observations/quotes, never raw machine WAVs. Each request has a unique session and must return validated JSON. Agent errors cannot change the saved plan. Only the owner approves a proposal. Updating .env is loaded for the next request; no credential is exposed through status or frontend files.

## Agent instructions

Use the agent as a maintenance adviser with no booking, messaging or machine-control tools. Its response must contain:

```json
{"watch":"Explain the measured change; do not diagnose a confirmed fault.","planner":"Propose inspection around the saved idle window; availability is unconfirmed.","parts":"Use actual saved quotes or request verified specifications.","manager":"Ask the owner to review and approve.","checks":["check_position","check_load","consult_mechanic"],"quote_ids":[],"approval_required":true}
```

Allowed checks: check_position, check_load, inspect_mounting, inspect_drive, inspect_lubrication, consult_mechanic. Text follows the requested English/Hindi/Kannada language. Unknown quote IDs, unsupported fields and approval bypass are rejected. The request supplies the current schema and canonical facts.

## Workstation fallback

Select AI_PROVIDER=local explicitly to use installed Qwen3 4B Instruct through loopback Ollama. This is optional and requires local weights; cloud deployment does not rely on it. Workstation Whisper base and eSpeak NG supply local voice processing. Deployment voice availability must be checked separately. Sound anomaly scoring remains normal-audio-v2 and is independent of the language model.

## Evidence and limits

The replacement key passed the read-only provider lookup and one synthetic English structured-proposal inference. Native-speaker language quality, industrial accuracy and physical Android guided learning require their own evidence. No automatic WhatsApp messages, bookings, parts orders or machine stops are claimed.

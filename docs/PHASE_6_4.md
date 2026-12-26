# Phase 6.4 — Operator activity

Run `npm run mesh:dashboard`, open the printed loopback address and use the session token from that terminal. Open **Add agents**, check the consent box and choose **Create demo agents**. The synthetic batch produces nine successful events. No page content is sampled.

## Read the map

- **Live** animates new activity after unlock. A publication moves toward the mesh. A summary read moves out to the reader. Other events pulse the relevant node. An idle map stays still. Motion illustrates accepted operations and does not measure network latency or prove delivery.
- **Replay** freezes an ordered selection of events. Select a row to inspect its midpoint. Use pause, restart, speed and the scrubber. Replay uses 1.35 seconds per data event and 0.65 seconds per other event. Live registry counts, consent, revocation and indicator totals continue to update. Replay does not reconstruct earlier registry snapshots or write to the service.
- **Guide** loops the illustrative Publish, Combine and Observe stages on current roles. A grant permits reading but does not establish that a read occurred. Use the event log to verify a read.
- A view shows up to two publishers and one reader. Identities can hold both roles. An event for another page or a past participant adds a temporary node. Numbered labels are local to the view. Use **Show in registry** to match the identity. The timeline shows local time and server order. Hover a row for the full identity.
- Zoom from 100% to 300%, then drag or use arrow keys with the map focused. The percentage button and Home reset the view. Reduced motion turns off automatic motion. A user may still initiate playback.

## What the registry status means

| Status | Meaning |
| --- | --- |
| Active | A publication is current or an authorized reader stream is open. |
| Idle | No active publication or open reader stream is known. A one-time read can be followed by idle status. |
| Disconnected | The last authenticated reader stream closed and no later successful command was observed. A publication may remain valid until expiry. |
| Revoked | The registry has revoked the identity. This takes precedence over stream status. |

Status does not infer device connectivity. Consent and publication expiry are separate registry columns. An operator console connection loss marks the snapshot stale independently.

## Data and retention

Authenticated operator snapshots and the operator WebSocket carry `events` and `agentStatus`. Each event has a session-local increasing ID, Unix time in seconds, identity and operation kind. The service records committed operations under the mesh lock. It records the last reader stream closing and reports expiry at the deadline when next checked. Failed commands and rolled-back batches add no command records. No per-agent indicator payloads, tokens, raw keys or signatures enter the event list. Peer summaries and streams remain aggregate-only.

The service retains 128 events in memory per process. The map queues at most 12 recent live events to limit display lag. The timeline remains available even if motion is suppressed. If the service overwrites missed events between updates the timeline indicates a gap. Locking clears the tab's view and replay. Reopening can retrieve retained history. Restarting clears events and resets numbering while preserving existing SQLite registry metadata.

## Checks

Run `npm run release:check` for JavaScript, Python, HTTP and WebSocket checks. Use `npm run test:console:browser` with the Playwright Chromium binary installed for the separate browser suite.

## Offline preview

The [Phase 6.5 preview](PHASE_6_5.md) includes this activity map, timeline and playback.

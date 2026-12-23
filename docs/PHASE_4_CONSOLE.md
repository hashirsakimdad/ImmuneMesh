# Phase 4 · v0.7.0 — Operator console and persistent registry

> Historical console milestone. For the v0.8.0 isolated trust experiment view, see [trust evaluation](PHASE_4_TRUST.md).

## Run locally

From the root of the extracted repository, with Python 3.12, Node.js 20+ and a recent browser:

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:dashboard
```

Visit the URL printed by the local server, normally **http://127.0.0.1:8767/console/**. Paste the randomly generated operator token from the terminal. Do not share that token or expose the endpoint outside the trusted local machine.

- **Overview:** registry size, unexpired publishers, consented identities and revoked identities.
- **Synthetic simulation:** requires explicit confirmation. Creates two synthetic publishers and one simulated observer using the same validated signed-command path as the CLI. The action commits all three identities together; no actual browser audit, URL or user telemetry is read. The ephemeral private keys are discarded as soon as the demonstration finishes. Counts reflect unexpired submissions, not connected peers.
- **Agent registry:** lists pseudonymous IDs, current scopes/expiry, publication expiry and accepted sequence. Confirm revocation before applying it.
- **Indicator distribution:** aggregate identity counts by allowed synthetic category, not verified incidents or independent corroboration.
- **Refresh:** an authenticated snapshot every five seconds while unlocked, with manual refresh. If the request fails, mutations are disabled until a fresh snapshot. Not a WebSocket stream. Lock clears the session's in-memory token and registry view. Reload requires unlocking again.

## Separation

```mermaid
flowchart LR
    O[Local operator browser] -->|Admin header, same-origin| C[FastAPI console endpoints]
    A[Local signed CLI agents] -->|Ed25519 protocol v1| V[Existing protocol validation]
    C --> V
    V --> S[Single-process mesh state]
    C --> S
    S --> D[SQLite public identity and consent metadata]
    S --> M[Ephemeral latest publication batches]
    C --> G[Admin snapshot and aggregate counts]
    G --> O
```

The extension still cannot connect to the network: the extension manifest's only change is its version.

## SQLite persistence

The console launcher defaults to a registry file at `~/.immunemesh/registry.sqlite3`, outside the project repository. On POSIX, its launcher creates new files with a restrictive umask. It uses the standard library SQLite module; no hosted database or credentials are needed. An operator can set `IMMUNEMESH_DB` to a different trusted local path and `IMMUNEMESH_PORT` to a different loopback port. The manual mesh server and disposable CLI simulation remain in-memory unless explicitly configured (the simulation forces memory mode).

The registry is schema-versioned. It durably records each identity's own public key, derived ID, last accepted sequence, latest consent sequence/scopes/expiry, and revocation flag. Every accepted peer command commits its metadata before publishing the new in-memory state. Strictly rejected commands consume no sequence. A failed write leaves previous state visible; the synthetic admission batch uses a single transaction. A SQLite exclusive lease rejects a second registry instance using the same database.

A process restart creates a fresh mesh instance ID, so signed commands from the previous instance cannot be replayed. Registered identities, revocation tombstones, sequence numbers and consent grants survive within their original signed lifetimes and are never extended by restart. Publication batches are intentionally not persisted. Thus the registry can display consented identities without any active publisher after restart. The sample clients use ephemeral keys and cannot recover those keys or rebind after process exit; no durable client key management exists yet. Persisted consent metadata is not proof of a real person's consent.

The 64-slot registry includes revoked and expired identities. Demo admission requires three free slots. At capacity, revoke identities that are no longer needed and use **Remove revoked** to delete them and free their slots. A removed key cannot register again until the service restarts; after a restart, only an operator with the admin token could register it again. Alternatively, stop the service and choose a new database path; retain the old file if needed. Never treat a fresh database as a continuation of an old trust domain; its tombstones are not inherited. There is no production key replacement or automatic tombstone cleanup yet.

## Operator endpoints

These routes are separate from the signed peer endpoints and accept only the explicit admin-token header. Browser requests must be loopback same-origin; the existing peer routes still reject requests with an Origin header. No CORS, authentication cookies or browser storage. Static assets are served from three explicit paths; no filesystem directory is exposed. CSP excludes external scripts, inline scripts, frame embedding and external connections.

| Route | Method | Purpose |
|---|---|---|
| /console/ | GET | Static operator UI, no embedded admin token |
| /console/api/snapshot | GET | Admin-only identity state and aggregate |
| /console/api/demo | POST | Admin-only, exact JSON `{"userAuthorized":true}` to seed synthetic identities |
| /console/api/purge-revoked | POST | Admin-only, exact JSON `{"userAuthorized":true}` to delete all revoked identities |
| /console/api/agents/{agentId} | DELETE | Admin-only revocation, returns refreshed snapshot |

The operator snapshot includes pseudonymous agent IDs, never raw keys or per-peer indicator lists. Signed-peer summary remains consent-gated independently. Admin can revoke but cannot grant live user consent on behalf of existing external keys; the demo only creates disposable synthetic identities.

## Verification

```sh
npm test
npm run test:mesh
npm run mesh:simulate
npm run mesh:check-console
npm run evaluate
npm run benchmark
```

On a machine with Playwright Chromium:

```sh
python -m pip install -r requirements-browser.txt -r requirements-mesh.txt
python -m playwright install chromium
npm run test:browser
npm run test:console:browser
```

See [validation](VALIDATION.md) for executed results and blocked checks.

## Limits and next steps

This is a local, single-process prototype. The operating system, database file, operator, local clock and local processes are trusted. The database is not encrypted or tamper-evident. Consent/publication TTL uses the local clock; time manipulation can affect expiry. HTTP is local plaintext, not a network trust protocol; origin checks and headers are defense in depth, not authentication on their own. No real consent attestation, durable client keys, rate limiting, distributed replication, production enrollment, independent corroboration, poisoning resistance, reputation scores, or WebSockets exist yet.

The next proposed milestone is an isolated synthetic abuse/trust evaluation (labelled scenarios, repeated false submissions, collusion and poisoning resistance) followed by authenticated transport and push updates after access control, peer independence, and revocation semantics are agreed. A public demo must be a separately designed synthetic-only display, not this authenticated private console.

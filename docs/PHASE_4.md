# Phase 4 · v0.6.0 — Local synthetic mesh foundation

> Historical baseline. For the v0.7.0 persistent-mode and console changes, see [Phase 4 operator console](PHASE_4_CONSOLE.md). The signed peer protocol remains version 1.

**Milestone 1** implements a real loopback HTTP mesh registry with signed agent identity, explicit local consent and aggregate indicator exchange. It is an experimental, single-process trusted local lab, not a deployed distributed service. The browser extension remains offline and never sends reports to this service.

## Run the isolated simulation

Requires Python 3.12 and Node.js 20+.

```sh
python -m pip install -r requirements-mesh.txt
npm run test:mesh
npm run mesh:simulate
```

The simulation launches its own disposable server on an OS-assigned loopback port, creates three ephemeral signing identities, publishes two explicitly authorized synthetic indicator batches, reads aggregate counts, rejects a replay, withdraws one agent's consent and revokes another. It asserts each expected outcome and stops its server. It reads no real audit, web page, cookie, header, credential or URL. The simulated authorization is test input, not a real user's consent.

To start the service manually on a trusted local machine (POSIX shell):

```sh
export IMMUNEMESH_ADMIN_TOKEN="$(python -c 'import secrets; print(secrets.token_hex(32))')"
npm run mesh:serve
```

It binds only to 127.0.0.1:8767 (override port with `IMMUNEMESH_PORT`). Keep the admin token secret; no token is included in the source. The simulation is the recommended first entry point. Do not expose this server through a tunnel, reverse proxy, public port or production deployment. The in-memory registry and keys are discarded on restart.

## Architecture

```mermaid
flowchart LR
    A[Ephemeral agent A] -->|Signed synthetic indicator IDs| S[Loopback FastAPI registry]
    B[Ephemeral agent B] -->|Signed synthetic indicator IDs| S
    S --> V[Strict schema, signature, time and sequence validation]
    V --> C[Consent epoch and scope]
    C --> D[Latest unexpired batch per identity]
    D --> G[Aggregate counts]
    R[Ephemeral observer] -->|Signed consented read| S
    G --> R
    M[Local administrator] -->|Registration and revocation| S
```

The two publishers simulate the same configured indicator category. A count of two means two registered keys submitted that category, not two independent people, two confirmed incidents, the same affected service, attack telemetry, or trustworthy prevalence.

## Protocol 1

All signed requests are JSON with exactly these fields:
`version`, `meshId`, `type`, `agentId`, `seq`, `issuedAt`, `expiresAt`, `payload`, `signature`.
The signing input is the compact UTF-8 JSON array of fields in that order (except signature); the payload is an ordered array, not a JSON object. All signed fields are validated ASCII strings, booleans, or nonnegative safe integers, or arrays of validated indicator IDs; base64url is unpadded and canonical.

| HTTP endpoint | Request | Payload field order | Authorization |
|---|---|---|---|
| GET /v1/info | None | — | Local metadata only |
| POST /v1/register | register | publicKey | Admin token and signature proving key possession |
| POST /v1/consent | consent | publish, read, until | Registered signing key |
| POST /v1/publish | publish | consentSeq, basis, indicatorIds | Registered key, current publish consent |
| POST /v1/summary | read | consentSeq | Registered key, current read consent |
| DELETE /v1/agents/{agentId} | None | — | Admin token |

Identity: `a-` followed by lowercase SHA-256 hex of the raw 32-byte Ed25519 public key; proof uses Ed25519 verification with the registered key. The mesh instance ID is random and changes on restart. Every accepted signed command advances its identity's strictly increasing sequence. Commands expire in at most 60 seconds with up to 5 seconds future-clock allowance; invalid requests do not consume sequence numbers. Signing is domain-bound to the random mesh instance. Consent is separate for read and publish, is renewed or withdrawn by a signed update, has a maximum 600-second lifetime, and is referenced by its update sequence. Consent updates discard the previous publication, even when renewing. Publications expire after at most 120 seconds or at consent expiry, whichever is earlier; expired publications are excluded from summaries, but not proactively erased from memory. Administrator revocation immediately clears the publication and marks the identity revoked until server restart.

The allowed share is a sorted unique array of at most 27 known static rule IDs, explicitly identified as `synthetic-lab`. No arbitrary labels, timestamps chosen for the indicators, URLs, domains, raw evidence, audit fingerprints, private keys, cookies, header values or notes are accepted in the payload. Command timestamps, sequence numbers and public key-derived identities are protocol metadata. Summaries return only counts by category and an active publishing identity count.

## Boundaries and limitations

- The service assumes a trusted local OS and processes, and the admin controls registration. HTTP is local only, not encrypted transport. Host and Origin restrictions are defense in depth, not authentication.
- Ed25519 signatures prove key possession and message integrity, not legitimacy of a claim, identity of a person, independence of peers, or actual consent. A malicious registered key can lie about categories or consent; application-level authorization is a testable client guard, not real-user attestation.
- No site origin, evidence, or network location is shared. Aggregate counts may still reveal participation in very small groups; do not use real data. No inference of prevalence, incident or risk is warranted.
- Limits: 64 identities (including revocation tombstones), 4 KiB request bodies, one latest batch per identity. No persistent state, durable monotonic counter, multi-process coordination, distributed key management, rate limiting, transport hardening, or durable audit log. A trusted local admin can restart the process to clear all state.
- Install dependencies from trusted sources in a dedicated environment. Dependency versions are pinned to those used in this workspace but are not a complete reproducible dependency lock or a security audit.
- The browser's host permissions and network-denying CSP are unchanged.

## Next milestone (proposed, not implemented)

1. Complete real Chromium and manual extension acceptance from prior phases.
2. Add a local operator console for identity lifecycle, explicit consent, synthetic sharing preview and revocation.
3. Design and test durable identity/consent metadata (SQLite or PostgreSQL after deployment constraints are agreed), retention/deletion and atomic concurrency.
4. Add trust scoring only after defining independent corroboration, poisoning resistance and abuse controls. Test them with labelled synthetic populations.
5. Consider authenticated transport and WebSocket subscriptions only after the access/consent/expiry model is stable.

This milestone deliberately defers persistent infrastructure, WebSockets, real browser data exchange and distributed deployment.

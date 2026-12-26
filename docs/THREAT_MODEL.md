# Threat model and limitations

## Security boundaries

- Trust the explicit user gesture and extension permission model, not page content.
- Run only after authorization is checked. Chrome grants temporary access through activeTab; there are no wildcard host permissions or persistent background scripts.
- Check the URL before observation and again afterward; the observer checks the expected URL within the isolated world.
- Inspect structural attributes of the top-level document only. Do not fetch, navigate, submit or interact with the observed page.
- Never read form values, password contents, cookies, storage, visible page text, or network responses. URL attributes and current URL are used transiently for local classification; raw URL strings are not returned or logged.
- Unrecognized snapshot fields are discarded. No page-supplied instruction reaches policy or a model.
- Render only static rules and integer aggregate evidence with textContent; no page-controlled HTML is rendered in the report.
- Verify bundled signed rule packs against a pinned public key before reading the document. Rule profiles contain known IDs only; no executable code or caller-provided keys. Mandatory diagnostics cannot be disabled. The signatures authenticate profiles, not compiled rule code or release artifacts.
- No telemetry, storage, or external model provider. Extension page CSP prohibits outbound connections. The synthetic demo uses detached templates plus a restrictive CSP.

## Limitations

- Findings are indicators, not verified vulnerabilities. GET/password and HTTP action checks may flag disabled, unnamed or JavaScript-handled forms; cross-origin identity providers may be legitimate.
- Integrity checks report presence/absence of metadata, not correctness. Mixed-resource checks describe references, not actual browser loads or enforcement.
- No response header, certificate, CSP enforcement, cookie flag, service-worker, network, server-side or dependency scanning; no cross-frame access or shadow DOM traversal.
- Observation is a snapshot, not continuous monitoring. Some browser/extension pages cannot be inspected, and pages can change during inspection. URL comparison reduces but does not eliminate race conditions.
- Top-level selector result groups and form control processing are capped at 1500 items. Browser DOM selector evaluation itself may still be expensive on very large pages. Missing findings are possible after truncation.
- Password fields outside any form are reported as an undetermined submission path (IM-008), because page script decides how they are sent. Fields inside shadow roots or frames are not observed. A form that declares no method is still reported as GET, since a submission before page script loads would put the password in the URL; the evidence text says so.
- The form control collection may omit image-submit controls; custom JavaScript, dynamically generated submission paths and form-associated custom elements are not interpreted.
- The initial prototype signing key is disposable; no production trust-root rotation, revocation or rollback protection. See PHASE_2.md.
- Severity is a static triage heuristic, not a CVSS rating. A report with zero findings is not a guarantee of security.
- User attestation is not proof of legal ownership. Never inspect a page outside the authorization scope.

## Before production

Run actual Chromium integration and extension acceptance checks, assess false positives against representative authorized apps, review permission choices and performance, and decide project licensing.


## Phase 2/3 additional boundaries

Supplemental evidence is explicitly supplied, per inspection, as narrowly typed local metadata. Never include raw Cookie/Set-Cookie/Authorization fields. No broad network, cookie or host permissions have been added. Raw supplemental data is not stored, included in exports or passed to reasoning. Combined audit reports are not cryptographically signed artifacts.

The reasoning stage recomputes DOM indicators, checks catalog IDs and source consistency, and discards untrusted finding prose. It cannot authenticate third-party imported evidence. The optional CLI model gets static catalog fields only, is called once with explicit authorization, and can only propose severity-preserving ordering of all existing IDs. An invalid response cannot create new findings or run tools. A trusted local server/model is an operator responsibility; model transport, release signing and field evaluation require acceptance before production.


## v0.5.0 review and integrity

A SHA-256 fingerprint covers a canonical projection of structured redacted audit fields only. It is unkeyed, recomputable, and not a signature, unique session ID, page identity or proof of provenance. Identical aggregate cores intentionally yield identical fingerprints. Display prose, reasoning and review decisions are outside the fingerprint scope. The CLI rejects a mismatched fingerprint and revalidates references; it accepts explicitly labelled legacy unsealed reports. Do not use the digest to authenticate another peer or upload it without consent.

Human decisions are bounded enums linked to known IDs and the local audit fingerprint. They do not amend evidence, remove findings from full export, confirm a vulnerability, perform remediation or change triage. Decisions are session-only and persisted only when the user explicitly exports a report. Imports are still untrusted.

## Phase 4 local mesh addition

A separate process communicates only on loopback; it is not reachable from the extension (whose CSP denies connections). The registry is an admission-controlled local lab; a signed request is bound to an ephemeral instance ID, public key-derived agent ID, command type, sequence, validity window and strict payload. A per-instance lock serializes state mutation. The registry rejects unknown fields/indicators, invalid signatures, replay, expired or stale scoped consent and revoked identities. Admin registration and revocation require a secret token. All published categories are synthetic; there are no raw audit uploads or site identifiers. Expired publications are excluded, not wiped from RAM on a timer.

Residual risk: local processes and the administrator are trusted; keys and state are ephemeral. Host/Origin checks are not a substitute for authentication, and local HTTP provides no transport confidentiality. A registered malicious or compromised identity can submit false categories, grant itself consent, or collude with other keys; aggregate counts are not independent corroboration. Small-group aggregate counts can leak participation. Rate limiting, durable revocation/retention, transport hardening, verified user consent, cross-host operation, load and abuse testing are out of scope. Do not expose this API or send real audit data. See [Phase 4](PHASE_4.md).

## v0.7.0 persistent operator console

The admin token is generated by the launcher per process unless the operator supplies one; copied manually into the same-origin UI and kept in tab memory, never set in a cookie or persisted in the registry. Operator API endpoints require the header and reject cross-origin browser requests. Peer endpoints still reject browser Origin headers. The local console uses a restrictive CSP, no external assets, no inline scripts and text-only rendering of registry state. Operator revocation and explicit synthetic admission are authenticated; all synthetic demo commands pass the same signed validation path, and admit/commit the three identities atomically.

SQLite stores pseudonymous identity metadata, public keys, monotonic sequence, scopes/expiry and revocation, not indicator batches or private keys. State writes precede changes to in-memory views. Restart rotates mesh ID but preserves original consent expiry and tombstones; publication data is lost. The registry stays outside the repository by default. The OS, local clock, database and operator remain trusted; disk tampering, local process access, replay after deliberate clock rollback, denial of service and real peer independence are not solved. No public transport, external deployment or real browser data exchange is permitted in this lab. See [console design](PHASE_4_CONSOLE.md).

## v0.8.0 trust lab

This milestone adds a bounded isolated fixture evaluation only. Fixed synthetic labels are independent of the simulated votes by construction; they are not independent measurements of real attacks. Duplicate claims collapse per fixture identity/case, conflicts exclude slots, and insufficient history/label coverage excludes an identity from experimental voting. The calibration score is frozen for the held-out split. Bias, sparse histories, coordinated false reports and behavior change are scripted; the observed failure on behavior change and abstention under sparse history are explicit limitations. No live reputation, key independence proof, network-data ingestion, automatic enforcement, or production poisoning resistance is claimed. The admin-protected GET endpoint returns a fixed report without reading or mutating live peer state. See [trust lab design](PHASE_4_TRUST.md).

## v0.9.0 adaptive memory

The temporal evaluation is bounded, read-only with respect to live state, and uses the existing admin-only loopback console route. The offline fixture adjudicator is the only source of correctness feedback, after each prediction; absent labels never train the trust model. Repeated/conflicting reports cannot create extra evidence. Discounted evidence, finite rolling slots and the fixture error-alert/recovery rule illustrate adaptation and expiry, not a production adversarial trust guarantee. Errors before feedback remain possible; ordinary noise creates alerts and unavailable feedback causes abstentions. The indicator memory tracks category labels only, resets per experiment, and does not imply real incidents or feed automatic decisions. Live data ingestion, durable online learning, real label trust/identity independence, delayed adjudication, actual enforcement and public deployment remain out of scope. See [adaptive memory design](PHASE_4_MEMORY.md).

## Stage 10 RC1 · Local account security

The supported boundary is one trusted machine, a loopback server and one process per registry. Administrators (including the terminal capability) can view account names, change alert policy and retain investigation evidence. Analysts and viewers cannot access those records. Alert counts include unauthenticated names, can be affected by typos or intentional noise and can undercount after retention trimming. They are prompts for human review. Automated enforcement and external alert delivery are outside this policy.

A local administrator or process able to change the database can change history. A compromised terminal, account session, OS, browser profile or MFA key file can defeat safeguards. Role grants and the terminal token provide independent access outside named-account MFA. Protect them separately. Exports are plaintext. Removing an audit row does not erase copies in cases, backups, downloads, snapshots or filesystem history.

Protected backups authenticate the data before a restore. Keep the archive key and MFA key apart and separate from the archive. Compromise of all three exposes retained authentication records. Restoring an old authentic archive can undo revocations, password changes, used-code counters and investigations. Review those changes before reopening. Backups do not provide rollback prevention. The preflight checks pinned direct package versions and local permissions. It cannot guarantee package provenance, absence of vulnerabilities, secure parent directories or Windows ACLs.

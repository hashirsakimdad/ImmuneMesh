# Architecture · Phases 1–4

## Design decision

Use an extension-first architecture with native browser DOM access, an isolated script, and a shared deterministic assessment engine. This is the smallest dependency-free implementation that tests the agent boundary without requiring a backend, network access, model provider, or persistent privileges.

```mermaid
flowchart LR
  U[User clicks and confirms] --> P[Scope policy]
  P -->|Eligible HTTP/S tab or synthetic fixture| K[Verify signed rule pack]
  K -->|Verified| O[Read-only DOM observer]
  K -->|Invalid| D
  P -->|Not eligible| D[Block]
  O --> V[Validate observation schema]
  V --> R[Deterministic rule engine]
  R --> F[Combined local audit]
  E[Explicit redacted supplemental evidence] --> F
  F --> A[Validate and prioritize known findings]
  A --> M[Advisory remediation plan]
  F --> I[Structured audit fingerprint]
  I --> H[Human review and export]
  M --> H
```

| Layer | Interface | Responsibility |
|---|---|---|
| Entry point | popup.js / demo.js | User action, consent, lifecycle feedback, error handling |
| Policy | authorize(context) | Require user initiation and eligible URL |
| Browser adapter | inspectActiveTab(chromeApi, context) | Bind one user-selected tab to one isolated observation, reject navigation changes |
| Rule-pack verification | verifyRulePack(pack, knownRuleIds) | Validate declarative metadata and verify signed profile against pinned key before observation |
| Observation | observeDocument(root, pageUrl, expectedUrl) | Extract only structural aggregate counts in isolated context |
| Validation | validateSnapshot(raw) | Check known fields, count bounds and invariants; discard extras |
| Assessment | assess(snapshot) | Generate immutable, sorted findings from versioned static rules |
| Orchestration | runAgent(context) | Authorize → verify signed pack → observe → assess → report; block or error without inventing evidence |
| Supplemental analysis | assessSupplementalEvidence(raw, context) | Separately authorized, typed locally supplied metadata checks |
| Combined audit | buildAudit(domReport, extra) | Version 2 output, scope coverage, severity and triage, export |
| Reasoning | runReasoningPipeline(audit) | Recompute DOM findings, validate references, order and propose static remediation |
| Audit fingerprint | sealAudit / verifyAuditIntegrity | Unkeyed SHA-256 consistency check on canonical redacted structured fields, not origin authentication |
| Human review | startReview / setReviewDecision | Audit-bound enumerated advisory decisions; retain original indicators and score |
| Presentation | renderReport(container, report) | Render evidence and remediation as text |

## Versioned data contract

Observation v1: scheme (http: or https:), booleans for unusual base and truncation, integer counts for recognized DOM indicators. Counts range from 0 to 1500. Raw HTML, page origin, URL paths/queries, form values, cookies, page text and identity information do not enter the report.

Report v1: validated observation, severity counts, ordered findings (stable ID, severity, title, evidence, recommendation), and a scope disclaimer; the Phase 2 agent includes verified pack ID, version, key ID and coverage.

Combined audit v2: sanitized DOM counts, optional supplemental indicators, source coverage, evidence provenance, severity counts, triage and optional versioned advisory reasoning plan, structured core fingerprint, and user-initiated review decisions. No raw headers or cookie fields are retained.

## Roadmap and acceptance

- Phase 1 acceptance: dependency-free core and unit tests; real-browser fixture and extension smoke tests on a Chromium installation.
- Phase 2 prototype: signed profiles, redacted separately consented evidence, indicator triage, exports and test lab implemented. Independent evaluation, live browser acceptance and production key lifecycle remain pending.
- Phase 3 expanded prototype: validated advisory reasoning and remediation, optional loopback-only model ordering adapter, audit fingerprint, review and benchmark. Policy and validation remain outside the model.
- Phase 4 milestone 1: separate local mesh prototype (admin registration, ephemeral signing identities, consent-capped synthetic publication and aggregate read, replay rejection and revocation). [Protocol and design](PHASE_4.md). The v0.7.0 milestone adds an admin-authenticated same-origin operator UI and a single-writer SQLite registry of public keys, consent metadata, monotonic sequences and revocations; publications stay in memory. [Console design](PHASE_4_CONSOLE.md). Multi-host distributed deployment and transport hardening remain pending.

No arbitrary web crawling, exploitation, remote command execution, credential collection, or real browser data sharing are planned in this prototype. Phase 4 exchanges only explicitly authorized synthetic indicator IDs on loopback.


## v0.8.0 trust evaluation

The separate `mesh/trust.py` module evaluates strictly bounded labelled fixture observations. `mesh/trust_lab.py` generates deterministic scripted experiments with disjoint calibration and held-out IDs. The admin-only console endpoint returns the pure experiment report and never touches live signed identities, SQLite state, consent, revocations or indicator summaries. Eligibility and exact-weight votes use calibration labels only; held-out decisions are scored against held-out labels after voting. The operator dashboard explicitly displays failure and abstention cases alongside favorable results. See [trust evaluation](PHASE_4_TRUST.md).

## v0.9.0 temporal adaptive memory

The isolated `mesh/immune_memory.py` baseline advances once per synthetic round: predict from prior evidence/current resolved claims, reveal only an independently labelled fixture outcome if available, then discount and update bounded agent/categorical memory. No correctness is attributed to missing feedback. A short-window error alert modifies subsequent voting eligibility; recovery requires adjudicated correct reports, and eligibility is separately rechecked. `mesh/memory_lab.py` generates reproducible temporal experiments, including absent feedback and ordinary noise. The console-only GET endpoint returns a fresh pure report, independent of live identity and registry state. See [design and benchmark](PHASE_4_MEMORY.md).

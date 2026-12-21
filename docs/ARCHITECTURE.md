# Architecture · Phase 1

## Design decision

Use an extension-first architecture with native browser DOM access, an isolated script, and a shared deterministic assessment engine. This is the smallest dependency-free implementation that tests the agent boundary without requiring a backend, network access, model provider, or persistent privileges.

```mermaid
flowchart LR
  U[User clicks and confirms] --> P[Scope policy]
  P -->|Eligible HTTP/S tab or synthetic fixture| O[Read-only DOM observer]
  P -->|Not eligible| D[Block]
  O --> V[Validate observation schema]
  V --> R[Deterministic rule engine]
  R --> F[Local report renderer]
```

| Layer | Interface | Responsibility |
|---|---|---|
| Entry point | popup.js / demo.js | User action, consent, lifecycle feedback, error handling |
| Policy | authorize(context) | Require user initiation and eligible URL |
| Browser adapter | inspectActiveTab(chromeApi, context) | Bind one user-selected tab to one isolated observation, reject navigation changes |
| Observation | observeDocument(root, pageUrl, expectedUrl) | Extract only structural aggregate counts in isolated context |
| Validation | validateSnapshot(raw) | Check known fields, count bounds and invariants; discard extras |
| Assessment | assess(snapshot) | Generate immutable, sorted findings from versioned static rules |
| Orchestration | runAgent(context) | Authorize → observe → assess → report; block or error without inventing evidence |
| Presentation | renderReport(container, report) | Render evidence and remediation as text |

## Versioned data contract

Observation v1: scheme (http: or https:), booleans for unusual base and truncation, integer counts for recognized DOM indicators. Counts range from 0 to 1500. Raw HTML, page origin, URL paths/queries, form values, cookies, page text and identity information do not enter the report.

Report v1: validated observation, severity counts, ordered findings (stable ID, severity, title, evidence, recommendation), and a scope disclaimer.

## Roadmap (proposed, not implemented)

- Phase 1 acceptance: dependency-free core and unit tests; real-browser fixture and extension smoke tests on a Chromium installation.
- Phase 2: versioned signed rule packs and additional evidence sources under separate explicit permissions, with a regression corpus and false-positive evaluation.
- Phase 3: optional reasoning layer operating on redacted structured evidence only; policy enforcement remains outside the model.
- Phase 4: consent-based mesh architecture, provenance, opt-in sharing, revocation and deployment hardening.

No arbitrary web crawling, exploitation, remote command execution, credentials, or data sharing are planned in the initial prototype.

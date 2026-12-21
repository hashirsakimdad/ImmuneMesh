# ImmuneMesh — Open Agentic Web Security

**Phase 4 · 0.6.0 (local mesh foundation)** — A local-first, passive Chromium browser agent. It observes structural indicators on a user-selected, authorized page and produces explainable findings without modifying the page or transmitting telemetry.

The browser agent is intentionally deterministic and bounded. It is not an autonomous vulnerability scanner and cannot confirm that a website is secure or vulnerable.

## Quick start

### Browser laboratory (no extension install)

Requirements: Python 3.10+ and a modern browser. From this project root:

```sh
python -m http.server 8765 --bind 127.0.0.1
```

Open **http://127.0.0.1:8765/demo/**. Select a bundled synthetic page and signed inspection profile, then click **Run passive inspection**. The demo parses inert templates locally and shares the same observation and assessment code as the extension.

Expected results:

| Synthetic fixture | High | Medium | Low | Info |
|---|---:|---:|---:|---:|
| HTTPS, same-origin POST | 0 | 0 | 0 | 0 |
| HTTPS, risky identity form | 2 | 2 | 2 | 0 |
| HTTP, password form | 1 | 1 | 0 | 0 |

### Chromium extension

1. In Chrome or a compatible Chromium browser, visit `chrome://extensions`.
2. Enable Developer mode and choose **Load unpacked**.
3. Select the **extension/** folder (not the project root).
4. Visit an ordinary HTTP(S) page you own or are authorized to review. You can use the synthetic local smoke fixture at `http://127.0.0.1:8765/demo/fixture.html`.
5. Open ImmuneMesh from the extensions toolbar. Check the authorization box and click **Inspect current page**.
6. Review counts, evidence and recommendations. Recheck authorization for every new inspection.

Phase 2 adds three signature-verified local rule profiles: Standard (10 rules), Authentication (7), and Resources (6). The standard profile preserves Phase 1 results. See [Phase 2 design](docs/PHASE_2.md).

Supplemental evidence: optionally provide a redacted JSON file of authorized header, cookie-attribute, and TLS metadata; no network or cookie access. See [evidence docs](docs/EVIDENCE.md). The demo offers synthetic evidence and the report supports JSON/HTML export. Run `npm run lab` for inert local HTTP lab fixtures.

Phase 3 adds an evidence-validation, prioritization and advisory remediation pipeline. Browser analysis is deterministic and offline. An optional CLI adapter can ask your trusted local Ollama model to reorder findings within severity groups; output is strictly constrained and validated. See [Phase 3](docs/PHASE_3.md).

The dashboard supports human review decisions and view-only severity/status filters; reports retain all underlying findings and the original triage. Exports include a SHA-256 fingerprint of the structured audit core (not a signature). See [review and validation](docs/PHASE_3_REVIEW.md).

The extension requires only `activeTab` and `scripting`. No blanket host access, background scanning, storage, remote services, or accounts.

### Local multi-agent mesh (Phase 4)

The first mesh milestone is a separate in-memory FastAPI loopback service with ephemeral Ed25519 agent identities, admin-controlled registration/revocation, signed consent and synthetic indicator exchange. No real audit data or browser telemetry is sent. The simulation starts and stops the service automatically.

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:simulate
npm run test:mesh
```

Read [Phase 4 protocol and trust boundaries](docs/PHASE_4.md). This is a trusted local lab, not a production or public service.

## Tests

Node.js 20+ (no npm dependencies):

```sh
npm test
npm run evaluate
npm run benchmark
```

After exporting an audit, run `npm run reason -- immunemesh-report.json` for offline reasoning. Any model use requires the separate `--local-model` flag and an installed local model.

The evaluation command reports agreement on 16 synthetic fixtures, not real-world accuracy. Tests cover signed pack verification and tampering, profile scope, the scope policy, complete agent lifecycle, schema validation, malformed observations, structural observation, controls and URL resolution, rule output, privacy, bounds, and manifest permissions.

Real-browser integration suite (one-time optional install):

```sh
python -m pip install -r requirements-browser.txt
python -m playwright install chromium
npm run test:browser
```

The suite starts a loopback server, tests demo fixture outcomes in an actual browser, checks native DOM handling and verifies the synthetic fixture makes no external requests.

Extension smoke checklist: load unpacked, open the local fixture, ensure inspect is initially disabled, consent and inspect, expect IM-001, IM-002 and IM-003; open a restricted chrome:// page and verify the agent denies inspection or reports it unavailable. Verify a new inspection requires fresh consent.

## Repository map

```text
extension/
  manifest.json    MV3 minimal-scope permissions
  bundled-packs.js pinned public key and signed profiles
  rule-pack.js     strict pack validation and verification
  browser-adapter.js active-tab permission boundary
  observe.js       isolated DOM observation adapter
  evidence.js      redacted supplemental metadata assessment
  audit-report.js  combined coverage, score and exports
  reasoning.js     validation, prioritization and remediation orchestration
  audit-integrity.js structured audit fingerprint
  review.js        audit-bound human review records
  agent.js         scope policy, strict data contract, rules, state machine
  report-view.js   text-only report rendering
  popup.html/js    user-authorized active-page inspection
  styles.css       extension and shared design
demo/
  index.html       local browser laboratory
  demo.js          synthetic fixture adapter
  fixtures.js      inert test HTML
  fixture.html     extension smoke fixture
  demo.css         laboratory styling
tests/
  rule-pack.test.js signature verification and fail-closed behavior
  corpus.test.js   hand-labelled indicator regression
  browser-adapter.test.js active-tab adapter regression
  agent.test.js    policy, rules, lifecycle
  observe.test.js  structural observation and privacy
  manifest.test.js permission regression
  test_browser.py  actual browser integration
docs/
  PHASE_2.md       trust boundary and milestones
  EVIDENCE.md      evidence schema and local lab
  PHASE_3.md       constrained reasoning and local model opt-in
  PHASE_3_REVIEW.md human review, integrity and benchmark scope
  PHASE_4.md       local mesh protocol, consent and limitations
  ARCHITECTURE.md  phase boundaries and component design
  THREAT_MODEL.md  scope, limitations and trust assumptions
  VALIDATION.md    executed test results and remaining checks
scripts/
  evaluate-corpus.mjs synthetic indicator evaluation
  reason-local.mjs   offline/local-model CLI
  benchmark.mjs      repeatable combined evidence benchmark
  simulate-mesh.mjs  disposable three-agent HTTP demonstration
benchmark/
  cases.js           20 hand-labelled controlled scenarios
  evaluate.js        detection agreement, plan validity and timing
reasoning/
  ollama.mjs         loopback-only advisory model adapter
mesh/
  server.py        loopback registry and consent-gated aggregate API
  protocol.py      strict Ed25519 command verification
  client.mjs       ephemeral local agent and restricted transport
lab/
  server.mjs         inert loopback header test fixtures
.github/workflows/
  ci.yml           automated unit, mesh and Chromium integration tests
```

See [architecture](docs/ARCHITECTURE.md) and [threat model](docs/THREAT_MODEL.md) before adding capabilities.

Project status: experimental and not production-ready. Licensing remains undecided; no open-source license is asserted until the project owner selects one.

# ImmuneMesh reference

Commands, setup and notes for every part of the project, in the order it was built. New here? Start with the [README](../README.md).

**v1.4.0-alpha.1 (Stage 12 review)** — A local-first, passive Chromium browser agent. It observes structural indicators on a user-selected, authorized page and produces explainable findings without modifying the page or transmitting telemetry.

The browser agent is intentionally deterministic and bounded. It is not an autonomous vulnerability scanner and cannot confirm that a website is secure or vulnerable.

## Quick start

### Stages 11 and 12

[Interactive review, local models and evaluation](STAGE_12.md) covers the current branch. The earlier release notes below describe their respective builds.

### Stage 10 release candidate

On Windows, see [setup and permissions](RELEASE_RC2.md#windows-quick-start). Run `npm run mesh:drill` after installing dependencies to test recovery with a disposable account.

Start with the [operator and recovery guide](RELEASE_RC2.md). This build adds configurable sign-in alerts, administrator investigations, encrypted cross-database backups and preflight checks. Back up the old registry and separate MFA key before upgrading. The roadmap has ten major stages. Physical acceptance and release sign-off remain separate from automated tests.

### Stage 9.4

Open **Security monitor** as an administrator to inspect sign-in activity, repeated rejections, session expiry and two-factor coverage. Export filtered events as CSV or download a full JSON report. The default is 200 retained events. Read the [security monitor guide](SECURITY_MONITOR.md) and [roadmap](ROADMAP.md).

### Stage 9.3

[Set up two-factor authentication](ACCOUNT_SECURITY.md#two-factor-authentication). Use a named account in the running dashboard and open **Account security → Two-factor authentication**. Scan the QR code locally, confirm a six-digit code and save the ten single-use backups. Before upgrading, stop the dashboard and back up the registry. After enrollment, protect a separate copy of the MFA key file. The offline preview omits sign-in.

### Stage 9.2

[Manage passwords, sessions and account recovery](ACCOUNT_SECURITY.md). A named operator can open **Account security** to inspect their sessions, sign out other sessions and update their password. Recovery requires a one-time code from the terminal administrator. Back up an existing registry before upgrading.

### Stage 9.1

[PostgreSQL setup, verified SQLite import and health checks](STAGE_9.md). SQLite is still the default. Use a fresh PostgreSQL target for migration and keep your original registry as a backup.

### Operator dashboard

[Start the dashboard and review the release checklist](STAGE_8.md). Create named operators, investigate related cases, give the local model feedback and drill into the priority chart. Email and Slack delivery require server configuration and an explicit confirmation for each message.

### Browser acceptance and upgrade

[Run the guided toolbar check or back up an existing registry](ACCEPTANCE_AND_RECOVERY.md). The SQLite registry uses schema 5. Stop the dashboard and back up any existing registry before its first launch. Use `npm run test:toolbar` for a separate in-memory console and local fixture. The manual toolbar procedure is separate from automated Chromium tests.

### Connected incident dashboard

[Start here for installation, access roles, the optional local extension and reporting](STAGE_7.md). The default extension keeps network access disabled. A separately built edition can send approved page indicator codes once to the local incident desk. The signed mesh and the trust lab remain synthetic.

For a quick offline walkthrough use `npm run test:preview` after installing the mesh requirements. Open `artifacts/ImmuneMesh-10-RC2.html`, choose **Simulate report** and click the notification. The preview works with sample data. Verify browser behavior separately with Chromium.

### Open Agentic Web Challenge demo

With Node.js 22.4+ and Python 3.12 installed, run `npm run challenge:preview`.
Open **http://127.0.0.1:8768/**, choose **Risky sign-in**, then **Run review**.
The browser runs a three-agent graph against a bundled example. Select **Compare
with HTTPS POST** to measure the change. No account or API key is needed for the
default deterministic mock. For deployment, run `npm run challenge:build` and
publish only `artifacts/challenge/`. See the [Phase 6.3 guide](PHASE_6_3.md)
for the optional inference path, peer demo, submission materials and limitations.


### Mesh operator dashboard · Signal

Requirements: Python 3.12, Node.js 22.4+ and a modern browser. From the repository root:

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:dashboard
```

1. Open **http://127.0.0.1:8767/console/** (or the loopback URL printed in the terminal).
2. Copy the freshly generated local operator token from your terminal into the unlock form.
3. Select **Add agents**, authorize the synthetic simulation and click **Create demo agents**. The registry shows three identities and two active publishers, with live aggregate counts.
4. Select a publisher on the map and choose **Show in registry**. To remove its contribution, select **Revoke** and confirm.
5. Open **Trust evaluation** and click **Run trust evaluation** for the three frozen-trust experiments.
6. Open **Adaptive memory** and click **Run memory evaluation** for four temporal experiments, including unavailable feedback and ordinary noisy reporting. Use **Lock console** to clear the token and view.

**Phase 6.5 · Decision inspector** — Choose an activity row to see the recorded command, consent and history for that identity. Flag it for follow-up or mark it reviewed. In **Trust evaluation**, select a case and a simulated voter to see how the lab reached its verdict. Scores belong only to the scripted experiments. [Walkthrough and offline preview](PHASE_6_5.md).

**Phase 6.4 · Agent activity** — Signal opens in Live mode. New accepted publications and reads animate once. The operator timeline includes identity, consent, publication, read, stream and expiry events. Filter it, select a row to pause there, or choose **Replay events**. Replay never resends commands. **Guide** provides a looping illustration. Select **Live** to return to incoming events.

Use **+** and **−** to zoom. Drag the background or use the arrow keys to pan. Press **Home** on the map to recenter. Signal uses a single light layout with teal controls in both the live console and offline demo. Select a metric to filter the registry. [Activity semantics, privacy and limits](PHASE_6_4.md).

The local operator console receives WebSocket snapshots with a five-second HTTP fallback, and its SQLite database defaults to `~/.immunemesh/registry.sqlite3` (outside the repository). Identity metadata, consent expiry, sequence counters, revocation the bounded incident register, priority labels, local accounts and account events persist. The database excludes private keys and synthetic publication batches. Stop the server with Ctrl+C when finished. Do **not** deploy this private operator service publicly or share its token.

See [console operation and persistent registry](PHASE_4_CONSOLE.md).

### Synthetic trust engine (v0.8.0)

```sh
npm run trust:benchmark
```

Reproducible Beta-style calibration scores, duplicate/conflict handling, explicit coverage gates and frozen history-weighted voting are tested on three **scripted** held-out experiments. Behavior shift and sparse history are intentionally included as negative controls. No live identity scoring, automatic blocking or real incident detection is implemented. See [trust framework, benchmark and limitations](PHASE_4_TRUST.md).

### Adaptive synthetic immune memory (v0.9.0)

```sh
npm run memory:benchmark
```

Compare frozen trust with time-discounted correctness evidence, short-window error alerts and recovery, and rolling adjudicated indicator memory. Feedback is supplied only after each simulated prediction; unavailable labels cannot update correctness. This is a bounded, disposable synthetic lab, not long-term live reputation or enforcement. See [adaptive memory design and benchmark](PHASE_4_MEMORY.md).



### Browser laboratory (no extension install)

Requirements: Python 3.12, Node.js 22.4+ and a modern browser. From this project root:

```sh
npm run demo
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

Phase 2 adds three signature-verified local rule profiles: Standard (10 rules), Authentication (7), and Resources (6). The standard profile preserves Phase 1 results. See [Phase 2 design](PHASE_2.md).

Supplemental evidence: optionally provide a redacted JSON file of authorized header, cookie-attribute, and TLS metadata; no network or cookie access. See [evidence docs](EVIDENCE.md). The demo offers synthetic evidence and the report supports JSON/HTML export. Run `npm run lab` for inert local HTTP lab fixtures.

Phase 3 adds an evidence-validation, prioritization and advisory remediation pipeline. Browser analysis is deterministic and offline. An optional CLI adapter can ask your trusted local Ollama model to reorder findings within severity groups; output is strictly constrained and validated. See [Phase 3](PHASE_3.md).

The dashboard supports human review decisions and view-only severity/status filters; reports retain all underlying findings and the original triage. Exports include a SHA-256 fingerprint of the structured audit core (not a signature). See [review and validation](PHASE_3_REVIEW.md).

The extension requires only `activeTab` and `scripting`. No blanket host access, background scanning, storage, remote services, or accounts.

### Local multi-agent mesh (Phase 4)

The separate FastAPI loopback service supports ephemeral Ed25519 identities, admin-controlled registration/revocation, signed consent and synthetic indicator exchange. The CLI simulation still uses disposable in-memory state. No real audit data or browser telemetry is sent. The simulation starts and stops the service automatically.

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:simulate
npm run test:mesh
npm run mesh:check-console
npm run trust:benchmark
npm run memory:benchmark
```

Read [Phase 4 protocol and trust boundaries](PHASE_4.md). This is a trusted local lab, not a production or public service.

## Tests

Node.js 22.4+ (no npm dependencies):

```sh
npm test
npm run evaluate
npm run benchmark
```

After exporting an audit, run `npm run reason -- immunemesh-report.json` for offline reasoning. Any model use requires the separate `--local-model` flag and an installed local model.

The evaluation command reports agreement on 16 synthetic fixtures, not real-world accuracy. Tests cover signed pack verification and tampering, profile scope, the scope policy, complete agent lifecycle, schema validation, malformed observations, structural observation, controls and URL resolution, rule output, privacy, bounds, and manifest permissions.

Real-browser integration suite (one-time optional install):

```sh
python -m pip install -r requirements-browser.txt -r requirements-mesh.txt
python -m playwright install chromium
npm run test:browser
npm run test:console:browser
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
  PHASE_4.md       v0.6.0 local mesh protocol
  PHASE_4_CONSOLE.md v0.7.0 operator console and durable metadata
  PHASE_4_TRUST.md   v0.8.0 isolated reputation experiments
  PHASE_4_MEMORY.md  v0.9.0 temporal adaptive-memory experiments
  ARCHITECTURE.md  phase boundaries and component design
  THREAT_MODEL.md  scope, limitations and trust assumptions
  VALIDATION.md    executed test results and remaining checks
scripts/
  evaluate-corpus.mjs synthetic indicator evaluation
  reason-local.mjs   offline/local-model CLI
  benchmark.mjs      repeatable combined evidence benchmark
  simulate-mesh.mjs  disposable three-agent HTTP demonstration
  check-console.py   HTTP console and persistent restart smoke check
benchmark/
  cases.js           20 hand-labelled controlled scenarios
  evaluate.js        detection agreement, plan validity and timing
reasoning/
  ollama.mjs         loopback-only advisory model adapter
mesh/
  server.py        loopback registry and consent-gated aggregate API
  registry.py      transaction-backed SQLite identity metadata
  trust.py         pure fixture calibration, eligibility and weighted voting
  trust_lab.py     fixed synthetic experiment suite and benchmark CLI
  immune_memory.py time-discounted evidence, alerts and bounded indicator memory
  memory_lab.py    deterministic temporal experiment suite
  dashboard_cli.py persistent console launcher
  dashboard/       same-origin local operator interface
  protocol.py      strict Ed25519 command verification
  client.mjs       ephemeral local agent and restricted transport
lab/
  server.mjs         inert loopback header test fixtures
.github/workflows/
  ci.yml           automated unit, mesh and Chromium integration tests
```

See [architecture](ARCHITECTURE.md) and [threat model](THREAT_MODEL.md) before adding capabilities.

Project status: experimental and not production-ready. Licensing remains undecided; no open-source license is asserted until the project owner selects one.

## v0.10.0 local WebSocket streams

Run `npm run mesh:simulate` for a signed Node observer and `npm run mesh:check-console` for a loopback operator stream. Use Node 22.4+ and install the updated requirements-mesh.txt.

- /v1/stream accepts non-browser clients without Origin. Send a JSON-encoded signed subscribe command from agent.subscribe(consentSeq) within five seconds. The dedicated type consumes a fresh sequence and requires active read consent. A reader gets aggregate summaries only. Reconnect with a newly signed command after a disconnect.
- /console/stream requires the exact loopback browser Origin and a first JSON frame containing only the token field. The dashboard does this after HTTP unlock and closes the socket on lock. It retries via the five-second HTTP fallback on disconnect or stale updates.
- Both streams send an initial snapshot and coalesce changes at 250 ms intervals with a ten-second heartbeat. Peer authorization is checked each cycle. Revocation, renewed consent or expiration ends the subscription. Further inbound messages close the stream. Commands and publications continue over signed HTTP.
- This is plaintext loopback transport on a trusted machine. Keep it local. Distributed TLS, production connection quotas and durable event replay remain future work.

## v0.11.0 — bounded mesh and performance lab

The single-process loopback service admits at most 32 simultaneous HTTP handler
calls and 16 WebSocket sessions (including authentication). Excess HTTP calls
receive 503 with Retry-After; excess WebSocket handshakes are denied. JSON
request bodies have a five-second total read deadline. Administrator-only
GET /console/api/resources returns active, peak, admitted and rejected counts
by admission category. Counters reset on restart and contain no credentials.
HTTP slots cover handler execution, not subsequent streaming response delivery.
These are application-level bounds, not network-level rate limiting.

Run `npm run mesh:benchmark` to measure 1, 16 and 64 synthetic peers with
signed registration, consent and publication plus 100 snapshot measurements.
The lab reports median and p95 snapshot latency and traced Python allocation
peak. It is sequential, in-memory, and excludes HTTP, SQLite, native browser,
network saturation and total process RSS. Results are host-dependent.
The 64-identity registry cap remains unchanged. No production deployment or
real-world attack detection capability is implied.

## v1.0.0-rc.1 — research prototype candidate

See the [release guide](RELEASE_CANDIDATE.md) for installation, a local
demo walkthrough, experiment methodology, Docker validation and explicit
promotion gates. Run `npm run release:check` for the local non-browser suite;
`npm run mesh:check-load` reproduces the bounded concurrent loopback workload.
The demo now serves only bundled HTML, CSS and JS from the local loopback
address (no repository directory listing). Native Chromium, Docker and public
release checks are separate gates; this candidate is not production-ready.

## Phase 5 — specialized advisory agents (v1.1.0-alpha.1)

Open **Specialist review** in the browser report, or export a fingerprinted JSON
audit and run `npm run collaborate -- report.json`. Four source-specific
specialists and a coordinator organize existing indicators into related owner
review topics without raising severity, adding findings, or executing changes.
An explicit local model may order known findings within severity groups.
See [Phase 5 design and usage](PHASE_5.md). This is a new experimental
milestone; the earlier v1.0 release candidate's acceptance gates remain open.

## Phase 5.2 — Feedback-driven advisory prioritization

Run `npm run feedback:benchmark` for the reproducible stable, shifted and sparse
synthetic preference experiments. Ranked suggestions can use an explicit
bounded local usefulness dataset via
`npm run feedback:rank -- audit.json labels.json --authorize-feedback`.
This preserves severity, existing findings and human dispositions. See
[Phase 5.2 methods, data format and limitations](PHASE_5_2.md).

## Phase 5.3 — Local knowledge and session review memory

The report now includes **Local knowledge references**, based on nine authored
playbooks covering all 27 existing indicators. The demo includes an optional
feedback-guided review preview using explicitly selected local labels and
ephemeral memory. Run `npm run knowledge -- report.json` to retrieve guidance
for a fingerprinted exported audit and `npm run knowledge:benchmark` for the
authored retrieval probes. No external retrieval, generative model or durable
feedback store is added. See [Phase 5.3](PHASE_5_3.md).

## Phase 5.4 — Hybrid retrieval and citation-checked synthesis

Run `npm run knowledge:search -- "non-sensitive topic"` to try the offline
concept-vector hybrid search, or use the optional trusted local embedding
adapter. `npm run rag -- report.json` generates a bounded, citation-linked
review from a fingerprinted audit; an explicitly selected local model can
choose review focus, while invalid outputs fall back deterministically.
See [Phase 5.4](PHASE_5_4.md) for commands, benchmark results and
limitations. The offline concept vectors are not learned neural embeddings.

### Phase 6.1 workspace navigation (v1.2.0-alpha.1)

Start `npm run demo` and `npm run mesh:dashboard` in separate terminals. Open
http://127.0.0.1:8765/workspace/ for a shared launch page with links to the audit
and mesh consoles. The two origins remain isolated; no credentials, audit data,
or session state are transferred. This is navigation integration, not a merged
application or live model integration. Default ports are required for these links.

## Phase 6.2 — Persistent intelligence memory (v1.2.0-alpha.2)

Start the demo, run a synthetic inspection and expand **Feedback-guided review
preview → Persistent feedback memory**. Using the separate feedback token
printed by the demo service, explicitly authorize a save, restore or deletion.
Choose 1, 7 or 30 days' retention. Saved labels survive restarts in a private
local SQLite database and can guide the existing within-severity advisory
ranking. No automatic learning, severity changes, page data, cross-origin
exchange or modification to the original audit or exports. The single saved
snapshot is replaced only on explicit save. See [Phase 6.2](PHASE_6_2.md)
for configuration, API security boundaries, privacy and verification.

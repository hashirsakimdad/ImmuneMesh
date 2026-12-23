# Phase 1 validation

## Executed in workspace

- Node.js v24.24.0: `npm test` — **23 passed, 0 failed**.
- HTTP smoke check: all nine primary HTML, JavaScript and manifest assets returned HTTP 200 from a local test server. JavaScript syntax and Python test compilation checks passed.
- Verified the isolated active-tab adapter with mocked Chrome APIs, including navigation rejection.
- Verified rule summaries, consent/policy rejection, fixed orchestration, schema constraints, malformed inputs, redaction, URL classification, form action/method overrides, observation caps and extension manifest scope.
- The native-browser suite contains four integration tests. `npm run test:browser` **could not start**: Playwright is installed but its Chromium executable is missing. Browser installation was attempted and the download returned HTTP 403. The separate cloud browser also could not connect to the workspace loopback URL.
- No website beyond synthetic local fixtures was inspected and no extension was installed in the user's personal browser.

## Required acceptance checks on a machine with Chromium

1. Install Playwright Chromium and run `npm run test:browser`; expect four passing browser tests.
2. Serve the project locally; load the unpacked extension.
3. Visit `/demo/fixture.html` on localhost and perform a user-authorized inspection; expect one medium indicator (HTTP page) and two high indicators (HTTP form action, GET form method).
4. Check authorization gating, blocked/restricted page behavior, and fresh consent.
5. Confirm no outbound network requests originate from extension inspection and verify no private page content is returned.

Unit tests exercise the observer using structural DOM doubles, not a real browser. The prototype should not be called production-ready until the acceptance checks above pass.


## Phase 2 initial milestone (2026-12-21)

- `npm test`: **48 passed, 0 failed** (23 Phase 1 regressions, 9 signed-pack tests, 16 corpus cases).
- `npm run evaluate`: 16/16 synthetic cases matched expected configured indicators; 14 matched positive indicators, 0 unexpected, 0 missed. These are synthetic rule-agreement metrics, **not** real-world vulnerability detection metrics.
- JavaScript syntax checks and Python test compilation completed successfully.
- Chromium browser installation was retried with the headless-only package; the download was denied (HTTP 403). Actual browser execution is still blocked. Added a fifth real-browser integration case to verify profile selection and signed report provenance.
- GitHub Actions configuration added to run unit and real browser tests on push. The repository exists; direct Git transport needs authentication and the connected GitHub app rejected writes with a 403. CI has not run remotely yet.

## Phase 2 expanded prototype (v0.3.0)

- Node unit/regression/local HTTP lab tests: 64 passed, zero failures.
- Original 16-case DOM corpus: 16/16 agreement (synthetic, not field accuracy).
- Added 17 supplemental compiled indicators; tests for schema, consent, ambiguous CSP, privacy, TLS/cookie semantics, report escaping, and actual loopback HTTP responses.
- Browser integration suite expanded with optional evidence and report-download acceptance. Actual Chromium and manual extension acceptance remain required.


## Phase 3 foundation (v0.4.0)

- 75 passed, zero local unit/regression/HTTP-lab tests failed (64 Phase 2 plus 11 reasoning tests).
- 16/16 configured-indicator DOM corpus cases matched.
- Reasoning tests cover source consistency, recomputation, malformed findings, untrusted prose removal, model consent, exact-permutation validation, severity ordering, deterministic fallback, mocked local-model API and offline CLI.
- Current browser suite: six test cases; Playwright Chromium executable missing, so test setup failed before running any case. Existing browser-download restriction remains unresolved.
- Live Ollama inference is not verified. Adapter tests use mock transport; default CLI is exercised end to end offline. No model downloaded.
- GitHub repository is still empty and not included in the installation. Remote CI has not executed.

## Phase 3 expanded review and evaluation (v0.5.0)

- 88 local Node tests passed, 0 failed, 0 skipped (75 previous + 13 new). Real loopback Ollama-compatible stub transport exercised successfully; no actual model inference was performed.
- 20/20 new synthetic benchmark scenarios matched hand-authored configured-indicator labels; 20/20 plans were valid and 20/20 fingerprints matched. TP 38, FP 0, FN 0, TN 301 across configured in-scope rule opportunities. Precision, recall and F1 1.0 and synthetic FPR 0.0. These are controlled regression measurements, not independently established real-world accuracy. Benchmark output (including observed p50/p95 timing on this workspace) is preserved in [benchmarks/v0.5.0.json](benchmarks/v0.5.0.json).
- Audit fingerprint consistency and review round-trip validated; legacy reports labelled unsealed, mismatched structured audit cores rejected, no raw prose passed to model.
- Browser acceptance expanded to seven cases (including review, filters, full export). Current Chromium executable remains missing, so Playwright failed during setup; zero real-browser cases ran.
- Local Ollama executable is unavailable. No model or external network access was requested by the tests. Real model benchmark remains pending.
- GitHub installation still does not include ImmuneMesh, so remote CI/publishing remain unverified. CI now includes the new benchmark command.

## Phase 4 mesh foundation (v0.6.0)

- `npm test`: **95 passed, 0 failed, 0 skipped** (88 previous tests plus 7 Node mesh client tests).
- `npm run test:mesh`: **25 passed, 0 failed** (Python FastAPI integration and protocol tests; separate signer). Starlette emitted a TestClient deprecation warning for its httpx adapter; the suite passed.
- `npm run mesh:simulate`: **PASS** over actual loopback HTTP, with Node signing and Python verification. Three ephemeral identities, overlap count 2 for IM-003, replay rejected with HTTP 409, count reduced to 1 upon consent withdrawal and 0 after admin revocation. No real user data or external network access.
- `npm run evaluate`: 16/16 controlled DOM labels matched. `npm run benchmark`: 20/20 exact synthetic indicator matches, 20/20 valid plans and 20/20 matched fingerprints. This is regression agreement only, not real-world detection accuracy.
- Added a separate CI job for backend and cross-language simulation; remote CI not verified because the GitHub installation does not include ImmuneMesh.
- Existing browser acceptance (7 cases) and live Ollama inference remain unverified; no new browser permissions or model capability added.
- Mesh is a local, single-process, in-memory prototype; persistent database, WebSockets, authenticated encrypted transport, real identity/consent attestation, external deployment and abuse/load testing are deliberately deferred.

## Phase 4 operator console and persistent registry (v0.7.0)

- `npm test`: **100 passed, 0 failed** (95 previous + 5 console JS event/state tests using DOM/fetch doubles; not native browser rendering).
- `npm run test:mesh`: **40 passed, 0 failed** (25 previous + 15 console/SQLite tests). Covered strict synthetic confirmation, cross-origin and unauthorized rejection, expiring contributions, atomic demo admission/rollback, schema rejection, one database writer, restart persistence, old-mesh and stale-sequence replay rejection, revocation tombstones and exclusion of indicator batches/private keys from the database.
- `npm run mesh:simulate`: **PASS** — original actual loopback Node/Python signed-peer simulation.
- `npm run mesh:check-console`: **PASS** — actual HTTP assets, authorization and demo/revocation, and stopping/restarting the server with the same temporary database. Identities and revocation persisted, publication count reset to zero.
- `npm run evaluate`: 16/16 controlled labels matched; `npm run benchmark`: 20/20 exact synthetic indicator matches, valid plans and matched fingerprints. Regression agreement, not real-world detection accuracy.
- Native Chromium: added three operator console acceptance tests to CI. Attempted locally; Playwright's Chromium executable is missing and the system Chromium wrapper points to a missing binary. Setup failed before the three new browser cases could run. The seven earlier browser acceptance cases and live Ollama inference remain unverified. UI JavaScript state tests and HTTP smoke checks are not visual acceptance.
- GitHub push is intentionally left to the project owner. Local commit and verified archive/bundle are provided; remote CI not executed.
- This milestone implements periodic authenticated polling, not WebSockets or production transport. Trust scoring, key lifecycle, attack/abuse evaluation, public demonstration deployment and distributed operation remain pending.

## Phase 4 isolated trust evaluation (v0.8.0)

- `npm test`: **103 passed, 0 failed, 0 skipped** (100 previous + 3 trust dashboard interaction tests with DOM/fetch doubles).
- `npm run test:mesh`: **58 passed, 0 failed** (40 previous + 18 trust model/API cases). Tested exact Beta weights, cold-start and class-coverage gates, duplicate/conflicting assertions, false-positive/negative counts, strict input bounds, split overlap, held-out-label independence of scores/decisions, ties, quorum, exact weight effects, deterministic report, access checks and registry isolation.
- `npm run trust:benchmark`: passes deterministic report reproduction. Three scripted experiments, each 16 calibration and 12 disjoint held-out cases. Unweighted vs weighted correct/incorrect/abstained: false majority 1/7/4 vs 12/0/0; behavior shift 0/12/0 vs 0/12/0; sparse history 12/0/0 vs 0/0/12. These constructed examples are not estimates of real-world incident detection or Byzantine/poisoning resistance. Full report: [benchmarks/v0.8.0-trust.json](benchmarks/v0.8.0-trust.json).
- `npm run evaluate`: **16/16** controlled fixture labels match. `npm run benchmark`: **20/20** exact synthetic indicator matches, valid plans and matched fingerprints.
- `npm run mesh:simulate`: **PASS** original signed-peer demonstration. `npm run mesh:check-console`: **PASS** actual loopback trust API authentication and registry isolation, existing console interactions, and persistent registry restart.
- Added a fourth console native-browser acceptance case and attempted the full console browser suite. Playwright Chromium executable missing, so setup failed and zero cases ran. The seven prior browser acceptance cases and live Ollama inference remain unverified. JavaScript state tests and HTTP smoke checks are not visual browser validation.
- The trust results are isolated, admin-only, read-only fixtures; neither the signed peer protocol nor persistent schema is changed. Live reputation, enforcement, verified independence, time-adaptive feedback, WebSockets and external deployment are not implemented. GitHub push is intentionally left to the project owner.

## Phase 4 adaptive immune memory (v0.9.0)

- `npm test`: **106 passed, 0 failed, 0 skipped** (103 previous + 3 adaptive memory dashboard event/state tests).
- `npm run test:mesh`: **75 passed, 0 failed** (58 previous + 17 memory model/API tests). Coverage includes exact decay, feedback ordering and non-leakage, no-feedback aging, interrupted recovery, bounded indicator memory, sequence order, duplicates/conflicts, invalid feedback schedules, reproducible report, access control, and registry isolation.
- `npm run memory:benchmark`: reproduced committed [v0.9.0 report](benchmarks/v0.9.0-memory.json), four scripted 24-round experiments. Frozen vs adaptive correct/incorrect/abstained: shift 16/8/0 vs 21/3/0; no feedback 16/8/0 vs 1/8/15; ordinary noisy reporting 24/0/0 vs 24/0/0; sparse history 0/0/24 vs 16/0/8. The shift alerts arise after round 3, not before the first wrong decision; ordinary noise also flags. These are controlled fixture results, not field security measurements.
- `npm run trust:benchmark`, `npm run evaluate` (16/16), and `npm run benchmark` (20/20 matched, valid plans and fingerprints) passed. `npm run mesh:simulate` passed the real loopback signed-peer simulation. `npm run mesh:check-console` passed real HTTP authentication, trust/memory registry isolation, console actions and restart persistence.
- Added a fifth native console acceptance test. Attempted the console browser suite; Chromium executable missing, so setup failed and no native cases ran. The seven historical browser cases and live Ollama inference remain unverified. DOM/fetch test doubles are not visual browser validation.
- New policy and memory are bounded, disposable synthetic experiments only. No live trust scoring, durable category memory, automatically enforced revocation, real-world validation or deployment added. GitHub publishing is left to the project owner unless explicitly requested.

## v0.10.0 local streams

106 Node tests and 82 Python mesh tests passed. Live loopback checks verified a signed Node observer receiving a publication, the operator receiving demo admission, and HTTP persistence across restart. Stream tests cover replay, command separation, scope, expiry, epoch replacement, revocation, origins and read-only behavior. Browser rendering and native dashboard reconnect remain unverified because the Playwright browser binary is unavailable.

## v1.0.0-rc.1

Local candidate checks: 106 Node, 85 Python mesh, and 2 Python static demo
server tests passed. The full non-browser release-check chain passed (including
corpus, benchmark, trust/memory, real loopback signed streams and persistence).
Concurrent loopback fixture: 96/96 reads succeeded with eight workers while
16 authenticated operator streams were open. The 17th stream was refused and
slots recovered; one run measured 120.76 reads/s, median 53.325 ms and p95
87.020 ms, peak seven HTTP handlers. Timing is host-dependent and includes
client scheduling; no HTTP saturation or external load is claimed.
Both native Chromium suites were attempted and failed during setup because
Playwright's executable is missing; zero browser tests ran. Docker executable
is unavailable here, so its new validation image and remote CI are unverified.
The release stays a candidate until the remaining gates are checked.

A second complete release check also passed. Its preserved
[concurrent result](benchmarks/v1.0.0-rc.1-load.json) measured 110.59 reads/s
and 95.911 ms p95, with eight peak HTTP handlers. The
[in-process result](benchmarks/v1.0.0-rc.1-performance.json) is also preserved.

## Phase 5 alpha (v1.1.0-alpha.1)

The non-browser release suite passed: 115 Node tests, 85 Python mesh tests,
and two Python demo-server tests (202 total). Nine new collaboration tests
cover source partition, handoffs, incomplete coverage, review dispositions,
fingerprint/review rejection, privacy, model authorization/fallback, repeatability
and actual CLI execution. The existing synthetic corpus, reasoning benchmark,
trust and memory labs, local signed streams, registry restart, and concurrent
loopback workload passed again. The browser-free collaboration demo ran
successfully on synthetic inputs. Browser acceptance was attempted; Playwright
Chromium is still missing (zero browser cases ran). Actual Ollama inference
and Docker execution remain unverified. No external security target was tested.

## Phase 5.2 alpha (v1.1.0-alpha.2)

The full non-browser release-check chain passed: 127 Node tests, 85 mesh
Python tests, and two static demo Python tests (214 total). Twelve new
feedback tests cover strict dataset validation, size limits, smoothing,
cold history, severity order, split overlap, stable/shift/sparse scenarios,
post-prediction feedback isolation, undefined pair metric, mock advisory
success/fallback, explicit authorization, audit integrity and real CLI use.
The deterministic feedback benchmark reproduced the committed JSON byte for
byte; stable preference 0/6 baseline vs 6/6 frozen and 6/6 rolling, preference
shift 12/12 vs 0/12 vs 8/12, sparse history 2/6 vs 2/6 vs 4/6.
All fixtures are scripted usefulness preferences, not actual human labels.
Prior corpus and reasoning benchmark, trust/memory labs, signed streams,
registry restart and 96-read concurrent workload passed again. Native browser
and Docker acceptance remain pending; no UI behavior was changed here.
Ollama executable was unavailable; real-model inference was not tested.

## Phase 5.3 alpha (v1.1.0-alpha.3)

Full non-browser release check passed: 136 Node, 85 Python mesh and two
Python demo-server tests (223 total). Nine new tests cover complete immutable
catalog mapping, bounded search/abstention, grounded reference privacy,
invalid findings, memory authorization, atomic duplicates/basis/capacity
rejection, local ranking, file limits and actual CLI fingerprint validation.
The 14 authored knowledge probes yielded 12 top-1/top-3 successes (including
two correct abstentions), with two paraphrase misses. The existing feedback
benchmark and all earlier synthetic and loopback checks passed, including
96/96 concurrent reads and stream recovery. Native browser testing was
attempted and blocked at setup by the missing Chromium executable; zero
native cases ran, including the new UI test. The knowledge base is authored
locally and deterministic; semantic embeddings, generative RAG, independent
owner labels, retention and real local-model inference remain unverified or
unimplemented.

## Phase 5.4 alpha (v1.1.0-alpha.4)

Full non-browser release-check passed: 147 Node, 85 mesh Python and two
demo-server Python tests (234 total). Eleven new retrieval and synthesis tests
cover vectors, explicit authorization, fallback, exact citation membership,
invalid/missing/duplicate responses, tool-call rejection, fingerprint
validation and real CLI use. The existing actual loopback transport test
was extended to cover the new embedding and synthesis endpoints against a
test-owned stub; the final Node run passed all 147 with no skips. No real
model inference took place (Ollama executable unavailable). Both committed
benchmark outputs reproduce byte-for-byte. Hybrid concept retrieval 20/22
vs lexical 17/22 top-1 and top-3 on authored development probes, including
two false positives. Nine deterministic/mock synthesis combinations passed
structural invariants; no human recommendation quality labels were measured.
Earlier corpus, feedback, knowledge, trust/memory, HTTP, SQLite restart and
96-read concurrent workload checks passed. Browser permissions unchanged;
native Chromium and Docker acceptance remain pending.

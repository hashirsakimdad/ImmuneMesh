# Phase 4 · v0.9.0 — Adaptive immune memory (synthetic temporal baseline)

The v0.8.0 frozen trust engine fails when initially accurate scripted reporters subsequently change their reporting behavior. This milestone investigates a bounded, immune-inspired adaptation using time-discounted correctness evidence, short-window error alerts, recovery, and memory of adjudicated indicator categories.

This is an **isolated experimental baseline**, not a live malicious-agent detector, actual evidence adjudicator, antivirus, firewall, or automatic enforcement mechanism. The signed peer protocol, consent model, live aggregates and SQLite registry are unchanged. No real webpages, browser audit uploads, network endpoints, or personal data enter the lab.

## Run

```sh
python -m pip install -r requirements-mesh.txt
npm run memory:benchmark
npm run mesh:dashboard
```

Open the local URL printed by the dashboard launcher (normally **http://127.0.0.1:8767/console/**). Unlock with the terminal token. Select **Adaptive memory** and **Run memory evaluation**, then choose an experiment. The timeline shows outcomes, feedback availability, eligible fixture identities before the decision, error-alert events, and recovery events. Final fixture reliability and remembered indicator categories are displayed separately from the live registry.

The admin-only GET `/console/api/memory` takes no query parameters or external claims. It returns a fixed, bounded in-process report under the existing same-origin, Host, admin token, and no-store boundaries. The report uses synthetic labels and temporary fixture identities, and does not read or write the live mesh. Every invocation starts an independent experiment. Locking clears the UI's in-memory result; the service does not store these results in the registry.

## Predict, reveal, update

- A predeclared calibration split uses 16 distinct labelled cases (8 positive and 8 negative labels). All 24 stream case IDs differ from the calibration IDs; each experiment maintains the supplied sequence order instead of sorting by ID.
- At each stream round, the frozen v0.8 comparator uses its unchanged calibration weights. Adaptive voting uses only its prior state and the current resolved claims. Duplicate assertions collapse and conflicting assertions are unscored, using the same strict normalization and two-fixture-identity minimum as v0.8.
- Both decisions are completed **before** the independent synthetic adjudicator reveals the current binary label, if it is available. Results are later compared with offline labels for evaluation. When feedback is unavailable, no correctness is inferred from the majority or from the peer assertions.
- Adaptive state evolves once per round: multiply the exact correct and incorrect evidence masses by the selected discount and add one to the appropriate mass only when a resolved claim is independently adjudicated.
- Read eligibility afresh before the next prediction. Repeated reports, absent reports, conflicts, missing labels, and label expiry never create additional correctness evidence.

For a fixture identity with evidence masses C and E:

```
C(t+1) = 0.9 × C(t) + correct(t)
E(t+1) = 0.9 × E(t) + incorrect(t)
score(t) = 100 × (1 + C(t)) / (2 + C(t) + E(t))
```

In the formula, correct(t) or incorrect(t) is 1 only for a resolved adjudicated observation; otherwise both are 0. Calibration observations initially have unit weight to preserve the original score. The discount applies every stream round, including unadjudicated rounds, and no old evidence is renewed by receiving an unverified assertion. Fraction arithmetic is exact internally, with displayed numbers rounded.

### Eligibility and error alerts

The adaptive policy requires:

- At least 8 resolved adjudicated observations in the most recent 16 round slots.
- At least 4 of each label class in that window.
- At least 4 units of total effective evidence mass.
- Score at least 75/100.
- No conflicting claims in the recent window, and no active recent-error alert.
- At least two eligible distinct fixture votes to decide. A tie or insufficient support abstains.

Trigger a recent-error alert when a newly adjudicated wrong report brings the last-four-round error count to at least three. Clear an alert only after four consecutive independently adjudicated correct slots. Unavailable labels, absent claims and conflicting slots cannot clear an alert. Clearing a flag does not bypass the other eligibility gates. This rule is a transparent engineering heuristic, **not** a statistically calibrated concept-drift test or evidence of malicious intent.

These policy constants were selected for a controlled demonstration, not tuned or validated on independent field data. Initial scores and final eligibility may differ; an alert affects decisions only *after* the label that triggered it has been revealed.

### Indicator memory

A separate 24-round rolling window retains only adjudicated known indicator-category labels, including both presence and absence. A category is marked remembered when at least two presence labels remain in that window. Missing feedback still consumes a round slot, so stale knowledge expires without being replenished by peer votes. The recurrence summary is not fed into voting and does not infer current presence, prevalence, risk, or an incident. This is bounded session memory, not durable long-term threat intelligence.

## Reproducible temporal experiments

The exact output is committed in [benchmarks/v0.9.0-memory.json](benchmarks/v0.9.0-memory.json). All four scripted experiments use 24 ordered stream cases (balanced present/absent labels) and the same 16 calibration cases. No case contains an actual attack or website observation.

| Scenario | Frozen correct / incorrect / abstained | Adaptive correct / incorrect / abstained | Error alerts / recoveries | Feedback available |
|---|---:|---:|---:|---:|
| Behavior shift and recovery | 16 / 8 / 0 | 21 / 3 / 0 | 4 / 4 | 24/24 |
| No adjudicated feedback | 16 / 8 / 0 | 1 / 8 / 15 | 0 / 0 | 0/24 |
| Ordinary noisy reporting | 24 / 0 / 0 | 24 / 0 / 0 | 1 / 1 | 24/24 |
| Sparse history with new feedback | 0 / 0 / 24 | 16 / 0 / 8 | 0 / 0 | 24/24 |

In the scripted shift, four of six initially reliable reporters give wrong assertions for rounds 1–8 and then resume correct assertions. The first error alert is after round 3, so the first three wrong decisions are **not** retroactively repaired. Adaptive decisions from round 4 in this particular sequence are correct. The alert clears after round 12; other eligibility checks can continue to exclude the reporter. In the no-feedback control with identical assertions, adaptation has no adjudicated evidence and eventually abstains. Its lower correct count is a meaningful cost, not a successful prediction. The ordinary noisy scenario intentionally triggers an error alert for a non-malicious reporter. The sparse-history comparison shows that learning from adjudicated feedback can help but initially abstains.

The comparison includes abstentions in the total denominator. Accuracy on decided cases is null if there are no decisions. These scripted demonstrations are neither an independent performance benchmark nor evidence of real-world robustness against dishonest identities; oracle labels are fabricated for controlled evaluation. The comparator comparison does not isolate the causal effect of decay, rolling coverage, alerts or recovery.

## Boundaries and future work

- Reporting behavior can change before any trusted labels arrive; an error alert may reflect honest noise, ambiguity, or bad adjudication.
- Trusted labels, verified case identity and identity independence are not provided by this prototype. Signed statements prove key possession, not accuracy. Correlated fixtures, adversarial labels, delayed feedback, distribution shift and correlated identities require separate experiments.
- No delayed-label replay, durable memory across invocations, adaptive enrollment, auto-revocation, protection guarantee, or live risk score is implemented. No model or external network access is needed.
- Future milestones should validate native browser UI, introduce a reviewed lab feedback protocol and authenticated transport, then evaluate independent time-separated datasets and resource/abuse controls before any production claim.

See [validation](VALIDATION.md) for local execution results.

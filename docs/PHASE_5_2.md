# Phase 5.2 — Feedback-driven prioritization (v1.1.0-alpha.2)

This milestone extends the existing specialist coordinator with a bounded
offline usefulness learner. It is a review-order experiment, not a severity
classifier, vulnerability detector, or production autonomous learner.

## Label collection

Use a separate dataset of explicitly supplied, owner-adjudicated usefulness
labels. An indicator's label means "useful to prioritize for owner review in
this case", not "confirmed vulnerability", "attack", or "fixed". A review
disposition (keep/defer/dismiss) is not automatically a training label.

Example structure (artificial example):
```json
{
  "schemaVersion": 1,
  "basis": "owner-labelled",
  "cases": [
    {"caseId": "C-001", "labels": [
      {"findingId": "IM-002", "useful": true},
      {"findingId": "IM-003", "useful": false}
    ]}
  ]
}
```

Use opaque numeric case identifiers, no site URLs, hostnames, credentials,
comments, identity data, arbitrary text or source evidence. Keep one label per
known indicator per case, omit unknown usefulness rather than treating it as
false, and keep related audits grouped into one case rather than inflating
sample counts. The loader rejects additional fields, duplicate cases/IDs,
unknown IDs, nonboolean labels, and files over 128 KiB (CLI). Each dataset
contains 1–128 cases with at most 27 labels per case. The basis is declared,
not independently authenticated; only use labels you trust and are authorized
to process. There is no actual human-labelled dataset included in this repo.

## Use

Export a fingerprinted ImmuneMesh JSON audit using the browser demo. For an
example of the label file format, see
[`examples/synthetic-feedback.json`](../examples/synthetic-feedback.json);
those labels are synthetic. After creating your own label file:

```sh
npm run feedback:rank -- audit.json labels.json --authorize-feedback
```

The CLI recomputes audit integrity and review state through the specialist
coordinator. It emits the full queue, with sample counts and estimated
usefulness, and never writes to the audit, sends data, persists a model, or
executes remediation. Imported plans and prose are ignored. Severity order,
review dispositions and the original set of finding IDs are retained. Existing
browser and mesh code stay detached from learning; this milestone is CLI-only.

## Method

For each catalog indicator, count labelled cases (n) and useful cases (k).
With Beta(1,1) smoothing the score is (k+1)/(n+2), used only if n >= 3.
Otherwise the score is 0.5 (neutral); equal scores use catalog ID order.
The deterministic baseline orders by severity then ID. Both preserve severity.
The learner is local, unweighted and recomputed from explicitly supplied
labels each run; it does not estimate probability of vulnerability.

```sh
npm run feedback:benchmark
```

The fixed fixture bank contains 9 training cases and 12 later cases across
three separate scenarios. Each case has four catalog IDs, two high and two
medium. Training and held-out IDs are disjoint within each scenario.
Overlap rejection is based on the supplied opaque IDs, not semantic similarity;
the fixture outcomes are intentionally constructed and are not independent
real-world examples. For each pair in the same severity with different
usefulness labels, score whether the useful indicator precedes the other.
Report correct and comparable pair counts; no comparable pairs => null.
The frozen learner never updates on held-out labels.

A separate chronological (prequential) experiment trains from the prior
four labelled cases only, ranks each next case, scores it, then adds its
labels and discards the oldest. This simulates explicit feedback after every
prediction. It uses later labels only in subsequent rounds and is not a frozen
held-out evaluation. No labels are inferred from model outputs.

| Scenario | Deterministic | Frozen feedback | Rolling feedback |
|---|---:|---:|---:|
| Stable preference | 0/6 | 6/6 | 6/6 |
| Preference shift | 12/12 | 0/12 | 8/12 |
| Sparse history | 2/6 | 2/6 | 4/6 |

The frozen learner fails under a constructed preference reversal. The rolling
learner is wrong for the first two shifted cases, then recovers in this example
(including a tie broken by ID). The deterministic ID order happens to be ideal
on the shifted test. These scenarios do not prove generalization or superiority.
The complete output is in [benchmarks/v1.1.0-alpha.2-feedback.json](benchmarks/v1.1.0-alpha.2-feedback.json).

Optionally compare an installed, trusted local Ollama model:

```sh
npm run feedback:benchmark -- --local-model YOUR_INSTALLED_MODEL
```

This sends static catalog fields only via the existing fixed loopback adapter,
never the labels, audit, feedback scores or URLs. Up to eight calls per
scenario, one per held-out case. Strict severity/permutation validation is
applied; failures fall back to deterministic ordering, and successful model
and fallback counts are reported. No live local model was available in the
development environment; mock success and failure are tested instead.

## Remaining research

Collect independent owner-labelled case groups, evaluate on disjoint real
authorized audit groups, test missing or noisy feedback and malicious labels,
choose feedback retention/privacy policy, and compare actual local models.
The small scripted bank is a method check, not a research accuracy claim.

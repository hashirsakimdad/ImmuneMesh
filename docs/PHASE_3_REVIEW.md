# Phase 3 review and benchmark · v0.5.0

## Human review

On every fresh inspection the dashboard creates a structured SHA-256 audit fingerprint, then initializes each known indicator's decision to pending. The user may keep it for owner review, defer it, dismiss the recommendation, or return it to pending. Severity and review-status filters change the visible finding cards, not the overall report. The prioritized remediation plan preserves the full ordered list and shows the human decision alongside each item. Export JSON/HTML to retain the decisions and complete original findings. Nothing is automatically remediated, hidden from full export, or treated as a confirmed vulnerability.

The review schema has a version, auditDigest, known finding IDs with enumerated statuses, and derived counts. Unknown IDs, duplicate records, unexpected decision fields, invalid status values, or a different fingerprint are rejected. Counts are recomputed on validation. No free text, user identity, raw URL, or secret enters the review record. Browser state is in-memory and reset on a new inspection.

## Fingerprint and evidence assurance

The canonical structured core contains validated aggregate DOM counts, source categories, known profile metadata, coverage/supplemental provenance, severity counts, triage, and sorted known finding IDs/severity/source/provenance. SHA-256 is an unkeyed consistency fingerprint of this core, not a signature or proof of source authenticity. A malicious editor can recompute it. It deliberately excludes raw display strings, reasoning plan, human decisions and all unknown fields; identical redacted cores have identical fingerprints, so a match does not identify a page or unique session. It cannot verify supplemental facts, because raw samples are not retained.

CLI: `npm run reason -- immunemesh-report.json` checks a present integrity stamp, rejects mismatch, validates any review against the audit, and reconstructs static prioritized recommendations. Legacy unsealed reports are accepted with an explicit unsealed status. The model is optional and never receives the fingerprint, review choices, raw evidence or display prose. Evidence labels are qualitative (aggregate-consistent DOM, synthetic metadata, user-supplied metadata not independently verified), not calibrated probability estimates.

## Evaluation

```sh
npm run evaluate    # Original 16-case regression corpus
npm run benchmark   # New 20-case combined controlled benchmark
npm run benchmark -- --local-model installed-local-name
```

The benchmark case labels are hand-authored for distinct synthetic DOM/header/cookie-attribute/TLS scenarios, including focused signed profiles, positive and negative controls, incomplete coverage, ambiguous metadata, and reassuring configurations. It checks exact configured-indicator agreement, TP/FP/FN/TN, precision, recall, F1, synthetic false-positive rate, valid plans, matched fingerprints, fallback modes and p50/p95 per-case processing time. TN opportunities are configured in-scope rules only; they do not count unassessed data sources. These are not independent real-world measurements, proof of vulnerability detection, or claims of zero deployment false positives. Timing depends on execution environment and optional model latency.

The optional local-model flag invokes the fixed loopback advisory adapter with affirmative consent, at most once per nonempty case. Run only with a trusted already-installed offline-capable model. Results distinguish model-assisted and fallback cases. No remote model calls, downloads, network probes or site modifications are initiated.

## Acceptance

The automated local-model transport test starts a controlled HTTP stub on 127.0.0.1:11434 (skips without contacting any service if the port is occupied), tests a successful structured response and rejects redirects, oversized bodies and invalid JSON. This tests actual transport, not model inference. A separate live-model benchmark and browser acceptance remain required.

# Phase 5 — Specialist collaboration (1.1.0-alpha.1)

This experimental branch of development builds on the v1.0.0-rc.1 commit.
Its first milestone is a deterministic, local specialist workflow. It is
not a new live autonomous security system.

## Architecture

```mermaid
flowchart TD
  A[Redacted fingerprinted audit] --> V[Validate and recompute audit core]
  V --> D[DOM specialist]
  V --> H[Headers specialist]
  V --> C[Cookie attributes specialist]
  V --> T[Transport specialist]
  D --> Q[Coordinator]
  H --> Q
  C --> Q
  T --> Q
  Q --> R[Severity-preserving advisory queue]
  M[Optional separately authorized local model] --> R
  U[Bound review dispositions] --> R
  R --> O[Human owner review]
```

The four specialists partition validated catalog IDs by source exactly once.
They report missing, partial, empty, aggregate-consistent, or supplied-but-
unverified coverage. A focused DOM profile is partial; an empty cookie sample
is not treated as assurance. No specialist probes a site, requests credentials,
or adds indicators. Related transport and authentication/session topics produce
cross-specialist handoffs only if at least two sources contribute. Handoffs
are work coordination, not independent evidence or an increase in severity.

The coordinator recomputes the existing structured audit fingerprint and
requires a match for imported reports. This is consistency, not authentication.
It ignores imported plans, specialist output, and arbitrary prose. All existing
findings remain in the queue including dismissed and deferred ones. The human
disposition is separate from the indicator severity; no execution path exists.
An optional local model reuses the existing strict one-call ordering adapter
with explicit authorization. Malformed predictions fall back deterministically.

## Use

Run `npm run demo`, inspect a synthetic page, then open **Specialist review**
in the report. The same panel is part of the extension report. Set human
decisions with the existing controls and export a JSON report. Recompute
coordination locally with:

```sh
npm run collaborate -- report.json
```

For an installed trusted local model, explicitly request model advising:

```sh
npm run collaborate -- report.json --local-model YOUR_INSTALLED_MODEL
```

The CLI requires a redacted fingerprinted audit up to 128 KiB. It emits JSON
with the audit digest, specialist coverage, cross-source review handoffs,
severity-ordered actions, human dispositions, and limitations. No changes
are applied. The browser stays offline. No trust score, peer protocol,
mesh registry or permissions are changed.

## Evaluation and roadmap

Tests check exhaustive partition, cross-source handoffs, missing coverage,
focused/truncated profiles, empty cookie samples, human decisions, fingerprint
and review mismatch, malicious report text, consent, deterministic fallback,
repeatability and CLI operation. The DOM panel has a new browser acceptance
test. Native Chromium and actual installed-model inference are separate gates.

Next: independent held-out evaluation of advisory ordering, explicit
human-labelled feedback for remediation usefulness, and local model comparison.
The experimental workflow does not solve poisoning, verified peer independence,
production security assurance or autonomous remediation.

For a browser-free demonstration, run `npm run collaborate:demo`. The
script builds a disposable synthetic audit, records one keep decision, and
prints the coordinated report without a model or network connection.

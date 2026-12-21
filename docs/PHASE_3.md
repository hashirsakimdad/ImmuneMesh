# Phase 3 · Evidence-grounded reasoning foundation

Release: v0.5.0. Prototype reasoning, review and evaluation milestones implemented. Local model transport has been tested against a real loopback HTTP stub; no live model inference or browser acceptance has been verified in this environment.

## Agent workflow

```mermaid
flowchart LR
  O[Read-only observation agent] --> A[Validated audit report]
  A --> V[Evidence validation agent]
  V --> P[Prioritization agent]
  P --> M[Remediation agent]
  M --> Q[Review and evidence-linked plan]
  L[Optional local model, CLI only] -. bounded ordering .-> P
```

The observation agent is the existing signed-profile browser agent. The validation, reasoning/prioritization, remediation and review stages are fixed, bounded, testable functions. The orchestrator calls each stage in order. These are not autonomous agents with browsing or execution tools.

- The validation stage recomputes DOM indicators from the aggregated snapshot and the recognized compiled inspection profile; verifies known indicator IDs, sources, severity, coverage, duplicate handling, counts, and triage. Supplemental source observations cannot be reconstructed from a sanitized report and remain user-supplied or synthetic, not independently verified. An imported report has no artifact signature or independent authenticity guarantee.
- The reasoning stage orders known findings by static severity and ID. Optional local model output may reorder within severity; it must contain every known ID exactly once without extra fields.
- The remediation stage links each item to its indicator ID, uses compiled advice and a source-specific verification instruction. It does not execute changes, create payloads, submit forms, or perform additional scans.
- The review stage labels evidence quality, coverage gaps and profile scope. Model errors use deterministic fallback; no arbitrary model output is rendered or exported.

## Browser and CLI

The browser demo and extension use the offline deterministic path to produce a remediation plan automatically after a user-authorized inspection. The plan is included in JSON/HTML reports. No LLM provider, API key, model downloads or external browser requests are needed.

To re-evaluate a downloaded redacted JSON report offline:

```sh
npm run reason -- immunemesh-report.json
```

Optional model-assisted priority ordering, **only after you install and run a trusted local Ollama instance and an installed local model**:

```sh
npm run reason -- immunemesh-report.json --local-model qwen2.5:1.5b
```

The flag is affirmative model consent. Replace the example name with a model already installed on your own machine. Use an offline-capable model and disable any cloud forwarding in your own Ollama configuration. No model is downloaded by ImmuneMesh. The adapter connects only to the fixed IPv4 loopback endpoint 127.0.0.1:11434/api/chat, does not follow redirects, uses a 30-second deadline and bounded response size, and sends static catalog descriptions, severity and IDs only. The local server and its model must themselves be trusted; loopback transport does not prove how that service processes its data. Output is JSON schema-constrained, then independently validated. It is not rendered as prose; output tool calls are rejected.

Ollama API reference: https://docs.ollama.com/quickstart

## Review and benchmark

The v0.5.0 dashboard attaches a structured audit fingerprint and offers session-only review decisions for each known finding. Exports retain findings, score and evidence, including dismissed recommendations. The CLI checks the fingerprint when present, validates review references and recomputes reasoning. A 20-scenario synthetic benchmark measures configured-indicator agreement, plan validity, fingerprint consistency and observed timing. See [PHASE_3_REVIEW.md](PHASE_3_REVIEW.md).

## Remaining

1. Complete Chromium/browser and actual extension smoke tests.
2. Run live local Ollama acceptance with a locally installed model, latency and memory benchmarking, and an independent external authorized field corpus. The bundled benchmark is synthetic.
3. Improve evidence provenance and production signing lifecycle. No assertion of vulnerability confirmation or production security certification.
4. Validate the human review UI in a real browser and only then design an opt-in, privacy-preserving mesh. No autonomous actions or remote data sharing in this milestone.

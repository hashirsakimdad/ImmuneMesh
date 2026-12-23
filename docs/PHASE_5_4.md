# Phase 5.4 — Hybrid retrieval and constrained model synthesis

Release: 1.1.0-alpha.4. CLI-only experimental features; the passive browser
extension and separate synthetic mesh preserve existing privacy boundaries.

## Retrieval

The existing lexical matcher has been preserved. The new hybrid search
computes 45% normalized exact token overlap plus 55% positive cosine similarity.
The offline vector is a nine-dimensional, hand-authored concept-count encoding,
not a neural embedding. Documents and query use the same encoding. Results
are bounded to three entries and ties resolve by ID. A result needs lexical
overlap or a concept cosine of at least 0.5.

```sh
npm run knowledge:search -- "clickjacking defenses"
npm run hybrid:benchmark
```

An optional local embedding adapter accepts an installed local Ollama model.
It calls the fixed loopback /api/embed route using a batch of nine playbook
documents and the one user query, following the documented embedding API
(https://docs.ollama.com/capabilities/embeddings). Embeddings are validated
for count, consistent dimension (1–4096), finite bounded numeric values and
nonzero norms. Neural similarity threshold is 0.55; this is an uncalibrated
prototype heuristic. Requests are time- and size-bounded; failure returns
the offline concept baseline with explicit fallback mode. No vector database
or persisted index is needed for nine documents.

```sh
npm run knowledge:search -- "non-sensitive review topic" --embedding-model YOUR_INSTALLED_EMBEDDING_MODEL
npm run hybrid:benchmark -- --embedding-model YOUR_INSTALLED_EMBEDDING_MODEL
```

Explicit model selection authorizes transmission to the trusted local service.
Use only non-sensitive queries; the local service receives them verbatim.
No site/audit content is sent automatically. No external endpoint is selectable,
but the operator must trust and configure the local service/model to remain local.

The 22 authored probes include 14 prior development queries, six additional
positives/negatives and two topic-confounding negatives. The offline hybrid
baseline succeeds on 20/22 top-1 and top-3 probes, vs 17/22 lexical for both.
It still returns irrelevant results for "cookie recipe chocolate" and
"antique painting frame"; exact token overlap is not a semantic safety gate.
The prior miss vocabulary informed concept design. This is not an independent
held-out evaluation, and the neural path was not exercised with a real model.
Full results: [hybrid report](benchmarks/v1.1.0-alpha.4-hybrid.json).

## Citation-constrained synthesis

```sh
npm run rag -- report.json
npm run rag -- report.json --local-model YOUR_INSTALLED_LOCAL_CHAT_MODEL
npm run rag:benchmark
```

The report must pass existing fingerprint and structural checks. Grounded
synthesis retrieves the exact catalog-ID-mapped playbook for each verified
finding reference; exploratory hybrid hits are never treated as evidence
or injected into this path. The model receives static finding identifiers,
severity, evidence status, playbook guidance and allowed review-focus values
only. Unknown imported fields and raw page evidence are ignored. The
transport remains fixed to the loopback chat endpoint.

The optional LLM selects one citation and one review focus for each existing
finding. Exact coverage, uniqueness, membership in the retrieved reference
set, and allowed focus are validated after generation. Unverified supplemental
evidence and capped observation require evidence verification. The final text
is produced from trusted local templates, not uncontrolled model prose.
No invented findings, severity changes, command execution, tool calls, or
automatic remediation are accepted. Any invalid result falls back to the
deterministic grounded output. The LLM cannot authenticate the audit or
confirm vulnerability. Citation membership is not a proof of factual truth.
This is constrained model-assisted RAG, not unrestricted natural-language
generation.

The structural benchmark covers three synthetic audits (credential, supplied
transport, empty) and three modes (deterministic, valid mock, invalid mock).
All nine combinations preserve the finding population and valid references
and retain verification requirements. The empty audit does not call the
advisor. See [RAG report](benchmarks/v1.1.0-alpha.4-rag.json).
Tests also exercise malformed vectors, wrong citations including unrelated
known IDs, missing/duplicate IDs, unexpected fields, unauthorized review
focus, tool calls, fingerprint mismatch, and rejection of raw imported prose.
These tests demonstrate bounded output handling; not comprehensive LLM
prompt-injection resistance or recommendation quality.

## Remaining research

Live installed neural embedding and chat models, independent relevance
judgments, owner-adjudicated recommendation quality, out-of-domain abstention
calibration, semantic retrieval on larger vetted corpora, native browser
acceptance, Docker execution, and release promotion remain pending.

# Phase 5.3 — Local knowledge and session memory (v1.1.0-alpha.3)

This milestone provides a retrieval-augmented, deterministic review workflow.
It is a small, locally authored playbook, not an external evidence corpus or
a vector database. No generative LLM is invoked by this knowledge module.

## Knowledge and grounding

`extension/knowledge.js` contains nine immutable, versioned review playbooks,
covering all 27 catalog indicators. An audit is revalidated against the
existing reasoning schema; each existing finding retrieves a playbook by
exact catalog ID. The report links each recommendation to its catalog
indicator, evidence source/status and local knowledge ID. No new finding,
risk score, external source, or independent validation is inferred.
Playbooks summarize owner review and testing steps, based on the project's
existing rule categories, not an external standard or certified controls.

For exploratory retrieval, a separate bounded lexical matcher counts
unique exact token matches with titles and curated keywords, orders by score
and ID, returns at most three entries, and abstains on zero matches. It
does not echo query text. The browser report uses exact ID lookup rather
than trusting arbitrary page text as a query. This is a deterministic
retrieval-augmented guidance prototype; semantic embeddings and
generative RAG are not implemented.

```sh
npm run knowledge -- report.json
npm run knowledge:benchmark
```

The CLI requires a matching structured audit fingerprint (consistency, not
authentication) and redacted report up to 128 KiB. Unknown imported prose,
knowledge claims, or arbitrary IDs do not enter the generated recommendations.

The query benchmark has 14 authored probes, including two unrelated negatives
and two paraphrases with no matching vocabulary. 12/14 top-1 and top-3 success
(including correct abstentions). Both paraphrases fail. These are scripted
method checks, not independent relevance or field-security measurements.
Full results: [knowledge benchmark](benchmarks/v1.1.0-alpha.3-knowledge.json).

## Browser workflow

1. Run `npm run demo` and inspect a bundled synthetic fixture.
2. Open **Local knowledge references** to see the relevant playbook topics and
   evidence status. The same panel is available in the unpacked extension.
3. Open **Feedback-guided review preview** in the demo. Select **Load
   synthetic history** or import an explicitly authorized local label JSON
   file in the Phase 5.2 schema. Use the synthetic example if you have no
   owner-adjudicated data.
4. The preview lists existing findings by severity and learned usefulness
   within severity, displaying sample counts and neutral estimates for
   sparse history. It does not alter the main report, review decisions,
   JSON/HTML export or the existing plan. Selecting **Clear history** removes
   its memory and preview. Running a new inspection, changing the selected
   fixture or closing the page also discards the panel's history.

The session memory stores only validated case IDs, indicator IDs and boolean
usefulness labels in JavaScript state. It accepts up to 128 cases, rejects
duplicates, over-capacity batches or mixed bases atomically, and requires an
explicit import and ranking action. Files are capped at 128 KiB and never
uploaded. No localStorage, cookies, database persistence or telemetry.
This is temporary memory; owners may retain a separately authorized label
file for future sessions. It is not a durable per-site or global memory.
No real feedback is bundled; the supplied history is scripted.

## Next steps

Evaluate semantic retrieval with independent owner-authored queries and
relevance labels, and use a trusted local model for constrained synthesis
with validated citation IDs and fail-closed fallback. Collect independent
owner-labelled data and consider a consented retention/deletion design
before durable memory. Keep browser and mesh privacy boundaries intact.

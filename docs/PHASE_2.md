# Phase 2 · Trusted rule packs and evaluation

Status: prototype milestones implemented in v0.3.0; browser/extension acceptance, independent field evaluation and GitHub publication remain pending.

## Implemented

- Three signed, versioned, bundled profiles: standard (10 rules), authentication (7), resources (6).
- Strict manifest parsing, pinned Ed25519 public key, canonical signed payload, mandatory diagnostics and fail-closed verification **before** DOM observation.
- Local UI selection and report provenance: pack ID, version, verified signing key ID, enabled/total rule count.
- Hand-labelled synthetic observation corpus covering every rule and benign control cases; evaluation with exact indicator agreement and precision/recall.
- 17 separately authorized compiled header, CSP, cookie-attribute and TLS metadata indicators; local redacted evidence import.
- Combined coverage dashboard, explainable indicator triage, and local JSON/HTML export.
- Inert loopback HTTP lab with actual response-header regression. See [EVIDENCE.md](EVIDENCE.md).
- CI workflow for dependency-free unit tests and real Chromium integration tests. No secrets or write-scoped workflow token are required.

## Trust boundary and limitations

A pack contains only metadata and approved rule IDs, not executable code. Rule bodies are still compiled into the extension. A valid signature authenticates the pack's selection and version; it does not attest to the compiled JavaScript implementation, browser, release artifact or a verified vulnerability.

The pinned prototype public key was generated with an ephemeral private key that was never written to disk or committed. It signs only the three bundled profiles. For production, establish owner-managed offline signing, trust-root review/rotation, revocation, anti-rollback policy and release artifact integrity. Do not use this disposable prototype trust root for production releases. No remote pack download or arbitrary imported pack is enabled.

The observation data schema remains v1. Report v1 gains optional signed-pack provenance. Partial profiles deliberately omit some indicators; diagnostics for unusual base and capped observation are always enabled. The UI displays the exact coverage.

The synthetic corpus is a deterministic regression fixture, not an independent real-world benchmark. Perfect agreement on this corpus does not imply real-world detection accuracy or absence of false positives.

## Remaining production and acceptance checks

1. Pass all real Chromium integration and manual active-tab acceptance checks.
2. Add representative authorized web-app samples and measure rule-level false-positive/negative rates independently.
3. Review optional future live evidence adapters and separate permissions before adding any browser network or cookie APIs. The current implementation intentionally uses only redacted supplied metadata.
4. Production signing lifecycle: owner-held offline signing keys, reviewed public trust-anchor change, signed pack versions, persisted minimum accepted version, an authenticated revocation list and release artifact verification. These are release requirements, not implemented production infrastructure.
5. Preserve local-only operation; remote collaboration or a mesh is deferred.

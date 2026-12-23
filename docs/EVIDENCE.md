# Phase 2 — supplemental evidence and reports

The agent continues to require a direct, user-authorized inspection of a single HTTP(S) page. In the popup, optionally confirm a separate authorization and select a **redacted JSON** file for that same page. In the demo, the optional checkbox selects synthetic evidence only. This is not automatic HTTP or TLS collection: the agent does not use webRequest, cookie permissions, certificate access, host permissions, or requests to targets.

## Schema v1

See [example](../examples/redacted-evidence.json). The file is capped at 16 KiB, parsed locally in memory, and never persisted. Use lowercase header keys and only the following optional categories. At least one must be included.

- `headers`: an object containing only content-security-policy, content-security-policy-report-only, strict-transport-security, x-content-type-options, x-frame-options, referrer-policy. Each field is a string or array of up to eight strings. A supplied object represents your redacted sample; an omitted category is not assessed. Missing headers in a supplied object may reflect incomplete sampling rather than absence.
- `cookies`: array (maximum 100) of attribute-only records, each exactly sensitive, secure, httpOnly (booleans), and sameSite (strict, lax, none, unspecified, unknown). You classify sensitivity. Do not paste cookie names, values, tokens, domain/path, Cookie or Set-Cookie headers. They are not accepted.
- `tls`: protocol (TLS 1.0, TLS 1.1, TLS 1.2, TLS 1.3, SSL 2.0, SSL 3.0, unknown) and certificateValid (boolean or null). Only supplied for an HTTPS context; one observed protocol does not prove a server's full supported protocol set.

Never include Authorization, session data, private URLs or secret material. CSP strings are classified locally, and raw strings, source hosts, nonces, hashes and cookie records are not returned in the combined audit.

## Indicators and scope

17 compiled supplemental rules cover enforced versus report-only CSP, positive HSTS max-age, nosniff, framing policy, permissive referrer policy, complex CSP, coarse script-source indicators, sensitive cookie attributes, and supplied TLS metadata. Multiple/duplicate CSP policies are marked for manual interpretation rather than claiming an effective policy. A single policy without script-src or default-src is reported as incomplete (IM-H001). Source tokens are compared case-insensitively, script-src-elem and script-src-attr are considered, and strict-dynamic suppresses the broad-source and unsafe-inline indicators. The parser is not a full browser CSP interpreter. HSTS applicability depends on the host and its HTTPS readiness, and X-Frame-Options is contextual. Cookie findings depend on the sample and user classification. No exploitability or certificate verification is asserted.

The signed rule pack governs **DOM indicators only**. Supplemental evidence rules are compiled into the extension and separately opted in, versioned with the application. They are not covered by the DOM pack signature.

The audit contains a severity summary, source coverage, user-provided versus synthetic provenance, and a triage score = min(100, 15×high + 8×medium + 3×low), using distinct indicator IDs. Score 0 means no configured indicators in available evidence, not secure. Unknown categories stay not-assessed.

Export JSON or an offline HTML report using the explicit download buttons. The HTML report escapes data and uses a restrictive CSP. Neither report includes raw supplemental evidence or field values.

## Authorized laboratory

Run `npm run lab` and visit http://127.0.0.1:8766/healthy or /review. The endpoints serve inert synthetic HTML with contrasting HTTP headers and no submission endpoints. The automated test performs GET requests only to an ephemeral loopback server and feeds whitelisted actual response headers into the analyzer. TLS and cookie scenarios are synthetic metadata, not live network probes.

## References for rule intent

- OWASP HTTP Headers Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html
- MDN frame-ancestors: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors
- MDN HSTS: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security
- OWASP TLS Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html

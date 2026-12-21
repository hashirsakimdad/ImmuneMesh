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

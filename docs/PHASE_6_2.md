# Phase 6.2 — Persistent intelligence memory (v1.2.0-alpha.2)

## Purpose and boundaries

This milestone adds opt-in persistence to the Phase 5.2 usefulness-label ranker
and Phase 5.3 session preview. It intentionally does **not** merge the audit and
operator console origins, train neural weights, change severity, classify sites
as unsafe, or modify the signed audit, original remediation plan or exports.
The mesh adaptive reputation experiments are separate and unchanged.

The persisted dataset is advisory, not verified evidence. It consists only of
schema version, basis (`synthetic-lab` or `owner-labelled`), numeric bounded case
IDs, catalog indicator IDs and boolean usefulness labels, plus the database's
expiry timestamp. Never put personal information or site identifiers into case
IDs; they are opaque local labels. The two bases are not merged by the browser
session importer. The database holds at most **one** explicitly replaced
dataset (1–128 cases, 1–27 unique indicator labels per case, 128 KiB request
limit). No previous snapshots or audit content are intentionally retained.

## Run and use

```sh
npm run demo
# Optional, separate local terminal:
npm run mesh:dashboard
```

Visit `http://127.0.0.1:8765/workspace/`, open the security laboratory and run a
synthetic inspection. Expand **Feedback-guided review preview**. Load scripted
history or import an authorized Phase 5.2 JSON label file. The existing
session-only preview still works without a database or token.

To persist your current session, expand **Persistent feedback memory**. Paste
the separate feedback-memory token printed by `npm run demo` (not the mesh
operator token). Select 1, 7 (default), or 30 days, check the explicit
authorization checkbox and click **Save / replace stored history**.

After restarting the service or refreshing the page, run an inspection and
open the same panel. Paste the current startup token, check authorization and
click **Load saved history**. This replaces the current in-memory dataset and
runs the existing advisory ranker on the current audit. If the dataset is
empty or expired, the preview is cleared. To accumulate new cases, load your
saved history first, import a non-overlapping batch of the same basis, and
explicitly save the combined snapshot. A save overwrites the previous dataset
and restarts retention. No automatic save occurs.

**Clear history** only clears the tab session; **Delete saved history** requires
the local token and separate consent, deletes the database row and clears this
tab's session. Data already loaded by another tab or an independently imported
file is not remotely erased.

## Architecture

```
Bundled synthetic audit  ──→ existing verified audit + rule/knowledge pipeline
                                      │
Owner clicks load/save/delete          │
        │                             ▼
        ├─ same-origin token + consent → SQLite feedback snapshot
        │                             │
        └─ explicit restore ──────────→ browser session validated labels
                                      │
                                      ▼
                         existing within-severity feedback ranking
```

- `mesh/feedback_store.py`: Python standard-library SQLite, bounded exact schema,
  single transactional snapshot, explicit access authorization, server-generated
  expiry, logical deletion and SQLite secure_delete.
- `mesh/demo_server.py`: loopback-only main entry point and fixed
  `/demo/api/feedback` GET/POST/DELETE; exact Host, same-origin browser checks,
  per-launch random token, explicit consent header, no CORS, JSON-only bounded
  POST, no-store responses. No token or label payload is in normal request logs.
- `extension/review-memory.js`: validated snapshot and replacement functions,
  preserving the original session-only default and rank authorization.
- `demo/feedback-panel.js`: consent controls, bounded retention options,
  explicit restore and deletion, shared advisory preview.

Default database: `~/.immunemesh/feedback.sqlite3`. Set
`IMMUNEMESH_FEEDBACK_DB` to a dedicated local path to override it. Do not point it
at the registry database or share the file. Directory creation uses restrictive
permissions and POSIX file mode is 0600; Windows access depends on host ACLs.
The file is not created during ordinary passive inspection. Expired rows are
purged on load, on service startup and approximately once per minute while the
service is running; when offline, expiry is enforced on the next access/start.
Absolute expiry uses the system clock; the operator must maintain a reliable
clock. SQLite secure deletion is not guaranteed forensic erasure on SSDs,
journals, OS backups, or other copies. Database contents are not encrypted at
rest. Keep the local workspace and operating-system user trusted. The demo
server is not suitable for public deployment.

No external transfer, remote telemetry, cookie auth, localStorage or implicit
feedback learning. The demo CSP permits same-origin requests solely to enable
explicit local feedback operations; the extension and mesh boundaries remain
separate. A successful delete removes the current row, not other loaded
sessions. Local malware or code with access to the token/file is outside the
prototype's trust boundary.

## Verifying

```sh
npm test
npm run test:demo-server
npm run test:mesh
npm run release:check
# Requires installed Playwright Chromium:
npm run test:browser
```

Unit and HTTP integration tests cover consent, exact schema and catalog
parity, bounded requests, persistence across store reconstruction, expiry,
deletion, failed-write atomicity, POSIX mode, cross-origin rejection, static
database exposure, snapshot validation and the existing ranking model.
The browser suite exercises the real local service and the new save, reload,
restore and delete workflow. It is included in CI's Chromium job.

### Release validation

Local release validation on Node 24 and Python 3.12 passed:
148 JavaScript tests, 9 demo HTTP tests and 92 mesh/store tests (249 total),
plus the complete `release:check` command (including corpus, mesh,
collaboration, feedback, knowledge, hybrid and grounded RAG checks).
The native browser test command could not launch because the selected
environment lacks Playwright Chromium; native UI acceptance is unverified.
The browser suite is ready to run after installing its browser executable.

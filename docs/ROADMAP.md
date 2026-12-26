# ImmuneMesh roadmap

## Stage 9.4 · Security monitoring

The [administrator dashboard](SECURITY_MONITOR.md) combines six capabilities.

1. An administrator-only overview separate from ordinary mesh snapshots.
2. Authentication activity with automatic refresh and account filters.
3. Alerts for repeated rejected sign-ins with a link to the relevant history.
4. Hourly sign-in trends and two-factor enrollment coverage.
5. Active named sessions, last activity and expiry.
6. Filtered CSV and full JSON downloads.

## Proposed work after Stage 9.4

These are planning milestones. Their scope and numbering can change after testing and operator feedback.

| Stage | Work | Acceptance criteria |
| --- | --- | --- |
| 9.5 | Alert settings | Administrators can choose a threshold and time window, test the rule against sample events and restore defaults. Settings survive restart and changes appear in the audit log. |
| 9.6 | Incident investigation | Operators can review an alert, link evidence to a case, assign an owner and record a resolution. Role checks and case history cover each change. |
| 9.7 | Audit retention and recovery | Define bounded retention options, document activity gaps and test protected backups and restores on SQLite and PostgreSQL. Confirm recovery with the separate MFA key. |
| 9.8 | Deployment hardening | Verify local configuration, key permissions, dependencies, upgrade checks and rollback. Document the supported single-host deployment and review the threat model. |
| 9.9 | Release validation | Run the full test matrix, exercise the real browser toolbar, test a physical authenticator, review accessibility and verify upgrade and rollback from prior builds. Document outstanding risks. |
| 10.0 | Stable release milestone | Resolve release blockers, approve the support scope and publish verified packages, checksums, release notes and an operator guide after sign-off. |

Stage numbers track project milestones independently of package versions. Public hosting and automatic response actions require separate design and review.

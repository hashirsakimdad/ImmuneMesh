# ImmuneMesh roadmap

## Stage 9.4 · Security monitoring

The [administrator dashboard](SECURITY_MONITOR.md) combines six capabilities.

1. An administrator-only overview separate from ordinary mesh snapshots.
2. Authentication activity with automatic refresh and account filters.
3. Alerts for repeated rejected sign-ins with a link to the relevant history.
4. Hourly sign-in trends and two-factor enrollment coverage.
5. Active named sessions, last activity and expiry.
6. Filtered CSV and full JSON downloads.

## Release milestones

ImmuneMesh has ten major numbered stages. Stages 9.5 through 9.9 are subdivisions of Stage 9. Stage 10 is the release milestone. Package versions are independent of stage numbers.

| Stage | Delivered in this candidate | Remaining acceptance |
| --- | --- | --- |
| 9.5 | Adjustable sign-in thresholds, windows, sample evaluation, screen reader announcements, persistence and defaults | Review the chosen policy for each installation |
| 9.6 | Independent sign-in cases with linked evidence, assignments, outcomes, access checks and history | Review case ownership locally |
| 9.7 | Bounded retention and authenticated SQLite and PostgreSQL recovery with separate MFA keys | Schedule regular recovery drills |
| 9.8 | Private file checks, direct dependency checks, upgrade and rollback instructions, threat model | Verify host permissions, particularly Windows ACLs |
| 9.9 | Automated regression, extension, keyboard, mobile, load, migration and rollback checks | Real toolbar gesture and a physical authenticator |
| 10.0 | Release candidate, source, offline preview, extension, checksums and operator guide | Owner sign-off and stable publication |

### Stage 10.1 · Candidate validation

RC2 adds an isolated recovery exercise, Windows setup and permissions checks, and a searchable incident queue. The Windows CI job uses temporary data on a hosted runner. Each real installation still needs local checks. No stable tag is implied by a merge.

Follow the [release checklist](RELEASE_RC2.md#release-checklist). The supported scope is one trusted machine. Public deployment and automatic intervention require separate design and review.

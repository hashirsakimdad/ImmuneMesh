# ImmuneMesh · Stage 10 release candidate 2

Package **1.3.0-rc.2** targets a single trusted workstation. The project milestone number and software version follow separate sequences. This candidate includes local administrator controls, investigations, encrypted recovery and deployment checks. Treat it as a candidate until hardware checks and release approval are recorded.

## Try the dashboard

Open the standalone HTML file in a browser. The demo and connected console use the same light Signal layout. Select a publisher to inspect its status, use **Replay** to step through events, or choose **Guide** to watch the exchange. Choose **Demo** to return to sample events. **Reset preview** restores the sample data.

## Find the next incident

In **Incidents**, search for an incident ID, indicator code or description. Combine status with an assigned priority. Choose **Review order** to see active cases first, with a short reason beside each entry. The order is urgent assignments, partial reports, credential concerns, urgent suggestions from similar cases, remaining unassigned work, routine assignments, then resolved cases. Earlier reports come first within each group. Coverage and credential concerns can move a routine case forward without changing its label.

The suggestion uses the existing nearest-neighbor model and all retained cases, even if search hides them. Search stays in memory and clears on lock. Filtering does not change report exports. **Clear filters** restores the newest reports first. No case changes automatically.

## Windows quick start

From an extracted, trusted source folder in PowerShell, use an ordinary Windows account with Python 3.12 and Node.js 22.4 or later installed.

```powershell
.\scripts\windows.ps1 -Mode Setup
.\scripts\windows.ps1 -Mode Start
```

Setup installs the pinned mesh requirements in a project-local virtual environment. It checks access rules, runs preflight on the stopped registry and runs a temporary recovery exercise. Start repeats the permission and preflight checks before opening the local service. Use **Check** to repeat the setup checks without installing packages. Use **Toolbar** separately with the dashboard stopped for the [real desktop handoff](ACCEPTANCE_AND_RECOVERY.md#real-toolbar-acceptance). Keep Windows security controls enabled. If scripts are restricted, follow the ordinary Python commands below and review file permissions manually.

The launcher handles local SQLite only. Use absolute local paths. It checks direct and inherited allow rules for the files, SQLite journals and nearest existing parent. It permits the current account, local administrators and SYSTEM. It never changes existing ACLs. Review backup locations and key storage separately. Keep the registry, MFA key and archive key private and distinct.

## Test recovery without changing your registry

Run `npm run mesh:drill` in the configured Python environment. It uses a temporary account, software-generated OTP, one-time backup code, encrypted snapshot and restored database. It verifies the spent code is rejected after restoration, a fresh code works after restart, and the source stays unchanged. No real phone or personal data is used.

## Start a new local console

Use Python 3.12 and Node.js 22.4 or later. From the extracted source directory, activate a private Python virtual environment. Run these commands in order.

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:preflight
npm run mesh:dashboard
```

Open the printed loopback address. Keep the terminal token private. Under **Operator access**, create a named administrator, lock the console and sign in with the new account. Set up an authenticator using [account security](ACCOUNT_SECURITY.md). The offline HTML preview uses synthetic events. You can preview rule changes there. Saving settings and editing cases require the running service.

For PostgreSQL, install `requirements-postgres.txt`, set the private local DSN and unset the SQLite path as explained in the [database guide](STAGE_9.md). Run `python -m mesh.preflight --postgres` and then `npm run mesh:postgres`. Use one console process per registry. Keep the service on loopback. Direct development invocations of `mesh.server` skip the launcher's path checks.

## Upgrade and roll back

Stop the existing service. Back up the registry and any existing MFA key separately. Never point a previous build at the upgraded database. SQLite upgrades versions 1–4 to 5. PostgreSQL upgrades versions 1–2 to 3. The migration adds alert settings and a separate sign-in case table.

For SQLite, run the [offline backup procedure](ACCEPTANCE_AND_RECOVERY.md) and migrate **a new copy** with `python -m mesh.maintenance migrate ORIGINAL NEW_COPY`. Point `IMMUNEMESH_DB` at that new file. Use a private directory with no group or other write access and owner-only files on POSIX. Review Windows ACLs separately. Set `IMMUNEMESH_MFA_KEY_FILE` to the original private MFA key if using a nondefault location. For PostgreSQL, take a database-native backup and restore it to a separate test database before first launch. The preflight command checks the selected backend without migrating it.

Verify named sign-in, enrollment, consent, incident history, active alert settings and case ownership. If rollback is needed, stop the candidate, restart the previous build with its untouched pre-upgrade copy and matching MFA key, then reconcile all subsequent changes. Restoring older state can re-enable disabled users and spent backup codes. Review the [threat model](THREAT_MODEL.md) before restoring access.

## Protected backups

Stop the console first. The following examples assume a current schema, a default SQLite path and a private recovery directory. Store the recovery key on separate protected storage. The key creation command runs once. Never overwrite a key or use the MFA key for archive encryption.

```sh
python -m mesh.recovery init-key "~/private-keys/archive.key"
python -m mesh.recovery seal "~/backups/registry.imbackup" --key "~/private-keys/archive.key" --sqlite "~/.immunemesh/registry.sqlite3"
python -m mesh.recovery restore "~/backups/registry.imbackup" --key "~/private-keys/archive.key" --sqlite "~/.immunemesh/restored.sqlite3"
python -m mesh.maintenance verify "~/.immunemesh/restored.sqlite3"
```

For either operation, replace the SQLite option and its argument with `--postgres` to use the configured local PostgreSQL DSN. For restoration use a fresh database without the immunemesh schema. Archives can move between backends. SQLite restores refuse existing files or journal sidecars. The archive is an authenticated AES-GCM snapshot of durable application rows up to 32 MiB. It excludes temporary sessions, grants, secrets held only in memory, server configuration and database-specific permissions. Enrolled accounts require the matching separate MFA key when sealing and restoring. Losing either required key prevents recovery. The older maintenance backup command still produces a plaintext copy.

## Operate the monitor

See the [security monitor](SECURITY_MONITOR.md) for settings, evidence and retention behavior. No investigation changes a password, sends a message or locks a user automatically.

## Release checklist

- Compare the supplied SHA-256 checksums against the downloaded artifacts before extracting them. Check the Git bundle with `git bundle verify` in a repository or clone it into a fresh folder.
- Run `npm run release:check`, the disposable PostgreSQL suite and the Chromium suites. Verify backup recovery and rollback using disposable accounts first. Check keyboard navigation, focus visibility, small screens and reduced motion.
- On a real desktop, follow the [toolbar procedure](ACCEPTANCE_AND_RECOVERY.md) with the local fixture and an isolated profile. Record the browser, OS and result. Automated extension tests exercise the extension page and handoff separately.
- With a physical authenticator, enroll an isolated test account, store backup codes privately, wait for a new code, sign in, test a backup once and confirm it cannot be reused. Verify access again after restart. Record only the app name, platform and result.
- Review the single-host support scope, remaining issues and manual results. Obtain release owner sign-off before tagging or publishing a stable version. Do not include credentials, codes or screenshots of QR secrets in test evidence.

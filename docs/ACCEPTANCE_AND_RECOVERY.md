# Browser acceptance and database recovery

## Before upgrading

These maintenance copies are plaintext. Use the [protected backup guide](RELEASE_RC1.md#protected-backups) for authenticated archives on the current schema.

The release candidate handles registry versions 1 through 5. The service checks the registry and the retained incident history in one transaction when it starts. It upgrades version 1–4 databases to version 5, including older databases created before the incident desk existed. A failed check rolls back changes.

For an existing installation, stop the old dashboard with Ctrl+C. Keep the original database and run these commands from the extracted project root. They assume the default registry location. If the installation uses `IMMUNEMESH_DB`, substitute its actual path. Skip backup on a fresh installation without a registry.

```sh
python -m pip install -r requirements-mesh.txt
python -m mesh.maintenance verify "~/.immunemesh/registry.sqlite3"
python -m mesh.maintenance backup "~/.immunemesh/registry.sqlite3" "~/.immunemesh/before-stage8.sqlite3"
python -m mesh.maintenance restore "~/.immunemesh/before-stage8.sqlite3" "~/.immunemesh/recovered.sqlite3"
python -m mesh.maintenance verify "~/.immunemesh/recovered.sqlite3"
```

Compare the agent and incident counts printed at each step. Backup preserves the existing schema. Restore and migrate both write an upgraded copy to a new file. Existing targets are refused. Use unique filenames for future backups and choose a local filesystem with hard-link support, such as NTFS or ext4. The service holds an exclusive database lock while running.

To inspect the recovered copy without changing the original on Windows, use a new PowerShell window in the project folder.

```powershell
$env:IMMUNEMESH_DB = Join-Path $HOME ".immunemesh/recovered.sqlite3"
npm run mesh:dashboard
```

On Linux or macOS, use the following command.

```sh
IMMUNEMESH_DB="$HOME/.immunemesh/recovered.sqlite3" npm run mesh:dashboard
```

Use only trusted local database files. The SQLite copies contain plaintext incident and agent metadata. Version 3 adds account details, salted password verifiers and access events. Version 4 adds encrypted authenticator records and backup code digests. Back up and restore the [separate key file](ACCOUNT_SECURITY.md#protect-the-registry-key). Verify account states after recovery and replace restored backup codes. Keep them outside the repository and restrict access. Restoring an older copy also restores its older revocation and consent state. Check for more recent revocations before resuming operation. Live publications, temporary role tokens, pairing codes and session annotations do not survive a restart.

## Real toolbar acceptance

The manual path uses a disposable in-memory dashboard with a fixed local HTTP page. The page is served only by the test command. It has no form or script. Do not run this check against a customer site.

1. Stop any service on port 8767. Install Python 3.12, the mesh dependencies above, and Node.js 22.4 or later.
2. Run `npm run test:toolbar`. Leave this terminal open. The test lasts up to ten minutes.
3. In a separate Chromium test profile, open **chrome://extensions**. Enable developer mode, select **Load unpacked**, then select `artifacts/connected-extension`. Reload it if an earlier build is already loaded. Confirm the name **ImmuneMesh — Local incident handoff**.
4. Open **http://127.0.0.1:8767/console/fixture**. Follow the instructions on that page. Use the temporary administrator token only on the console login screen. Copy the single-use pairing code before opening the extension popup. Keep the popup open until delivery is confirmed.
5. Confirm that only **IM-001** appears in the test incident. Choose **Investigate** and **Resolve**. The terminal checks the received codes and transition history, prints the result, and closes the temporary service.

An incomplete run times out or can be stopped with Ctrl+C. A passing terminal result verifies the expected service sequence. It does not independently authenticate the browser or prove who supplied the report. Record the operating system, Chromium version, extension version, expected indicator and result. Keep tokens and pairing codes out of logs and screenshots.

## Automated checks

| Command | What it verifies |
| --- | --- |
| `npm run test:handoff` | Packaged adapter and handoff code, live loopback HTTP and WebSocket, approval, replay rejection, analyst transitions, database restart and export. A simulated tab and DOM supply the fixture. |
| `npm run test:extension:browser` | Full Chromium with the unpacked release ZIP in a temporary profile. The popup uses a detached synthetic document and the real local extension channel. This test requires free port 8767. |
| `npm run test:console:browser` | Operator dashboard interactions and layout in Chromium. |
| `npm run release:check` | Non-browser regression suite, simulations, load checks, offline preview, packaging and integrated handoff. |

For the browser checks, install the browser requirements and full Chromium first.

```sh
python -m pip install -r requirements-browser.txt -r requirements-mesh.txt
python -m playwright install chromium
npm run test:extension:browser
npm run test:console:browser
```

The extension test also accepts `IMMUNEMESH_TEST_CHROMIUM` pointing to a compatible full Chromium executable that supports loading unpacked extensions. No changes to a personal browser profile are needed. The automated check never grants extra host permissions or adds a background worker. The real toolbar step remains separate because only the user gesture grants active-tab access in the shipping extension.

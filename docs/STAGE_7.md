# ImmuneMesh · Browser setup and incident desk

The dashboard now has two distinct data sources. **Mesh activity** displays the existing signed peer lab, which uses synthetic indicators. **Incident desk** accepts individual reports from an optional browser extension on the same computer. Browser reports do not enter peer summaries or change synthetic trust scores.

**Upgrading an existing installation?** Follow the [backup and recovery guide](ACCEPTANCE_AND_RECOVERY.md) before opening the registry. The same guide includes the disposable browser acceptance check.

## Start on Windows, Linux or macOS

Use Python 3.12 and Node.js 22.4 or newer. Extract the source ZIP and open a terminal in the folder containing `package.json`. In a Python virtual environment, run the following commands.

```sh
python -m pip install -r requirements-mesh.txt
npm run build:connected
npm run mesh:dashboard
```

1. Open **http://127.0.0.1:8767/console/**. Keep the server running and use the administrator token in the terminal to unlock. Use the default port for the browser handoff.
2. In Chromium, open **chrome://extensions**, enable developer mode, then select **Load unpacked**. Select the built `artifacts/connected-extension` folder or extract the separate extension ZIP and select the folder containing its manifest. Check the extension name **ImmuneMesh — Local incident handoff**. The original `extension/` folder remains the isolated edition with network access disabled.
3. On the dashboard, select **Incidents → Pair browser**. Click the field and copy the single-use code. It expires after two minutes. Request another if necessary. Keep the console token separate.
4. Open a page you own or have permission to review. Open the extension, confirm authorization and run the existing passive inspection. If the report has page indicators, expand **Send to local incident desk**. Check the listed codes, paste the pairing code and select **Authorize and send once**. Leave the popup open for confirmation. A report without page indicators has no send control.
5. Return to the console. Open the notification or select the incident. Choose **Investigate**, review the evidence independently and choose **Resolve** when appropriate. **Reopen** starts another review cycle. If delivery was unconfirmed, check the inbox before retrying to avoid duplicates.
6. Open **Reports**. Choose seven or thirty UTC calendar days and select a day for its incidents. CSV exports one row per incident. JSON adds daily counts, categories, resolution and age metrics. Protect exports as local operational data.

For a disconnected demonstration, run `npm run test:preview` and open `artifacts/ImmuneMesh-Stage-8.html`. Select **Simulate report**, click its notification, investigate, then resolve. **Reset preview** restores the sample data. The preview has no server or live extension connection.

## Access and retention

| Role | Local permissions |
| --- | --- |
| Viewer | Read snapshots, run the fixed experiments, view and export incident summaries |
| Analyst | Viewer permissions plus incident transitions and session review labels |
| Administrator | Analyst permissions plus pairing, credentials, synthetic agents, registry administration and resource counters |

Under **Operator access**, the terminal administrator can issue or replace one token per delegated role. The token field clears after a minute. Delegations last an hour and expire on restart. Replacing or revoking a role invalidates that token, including active streams. Locking clears the tab. It does not revoke other sessions or invalidate an already issued pairing code. Use **Cancel pairing** if needed. Idle tabs lock after 15 minutes. Anyone holding a token has that role's capabilities. See [Stage 8](STAGE_8.md) for named accounts and password storage.

The console starts a loopback-only server. Use a trusted local account, keep the terminal private, and do not expose the server through a proxy or tunnel. Stop it with Ctrl+C. The dashboard launcher creates a new administrator token unless one was provided through the environment. The SQLite registry defaults to `~/.immunemesh/registry.sqlite3`. Back up an existing database with the service stopped before upgrading. Schema 3 validates agent, account and incident data together. SQLite contents are local plaintext protected by the operating system. Incident IDs, indicator codes, server times, revisions, statuses and acting roles persist. Pairing secrets and operator tokens never enter the register.

One authorized handoff creates one incident. A code authorizes one write and grants no read access. The server accepts a Chromium extension origin and an unexpired pairing code. It does not attest the extension publisher or the source page. The data may be incomplete or incorrect. No page URL, form content, cookie values, raw evidence or supplemental findings are shared. Reports from two different pages cannot be linked to a site from the dashboard alone.

The register holds 128 incidents with up to 16 recent status entries each. At capacity the next report replaces the oldest resolved incident. If all 128 are active, pairing stops until an incident is resolved. Export summaries before eviction if needed. Retained histories and exports are not a permanent audit archive. Earlier Phase 6.5 event and lab annotations remain session-only.

Reports use the server's UTC clock, current status and retained incidents created in the selected period. The median measures time from receipt through the latest resolution among currently resolved incidents. Reopened incidents count as active. Multiple codes can appear in one report. Registry health derives from observed mesh activity, consent and connection state. A missing browser report cannot establish browser health or page safety.

## Validation and release limits

```sh
npm run release:check
python -m pip install -r requirements-browser.txt
python -m playwright install chromium
npm run test:extension:browser
npm run test:browser
npm run test:console:browser
npm run test:challenge:browser
```

The release check includes local HTTP and WebSocket handoff, permissions, recovery after restart, a bounded load test, the offline UI with a DOM test double and a packaged browser adapter with a tab test double. The separate browser checks require Chromium. Native Chromium acceptance and manual loading of the optional extension remain unverified in the build environment because the browser download returned HTTP 403. Verify those steps on a supported workstation before operational use. This is a local release candidate. Public deployment, enterprise authentication and independent security certification are outside its scope.

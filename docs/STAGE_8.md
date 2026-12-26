# Stage 8 · Local release candidate

ImmuneMesh v1.2.0-rc.1 adds named operators, local incident recommendations, reviewer feedback, optional email and Slack previews, and a priority chart. Run one process on a trusted computer. The console binds to IPv4 loopback. Keep it off public networks, tunnels and reverse proxies.

## Start

If you used a previous release, stop the server and [back up your registry](ACCEPTANCE_AND_RECOVERY.md) before starting. The new server upgrades schemas 1–4 to schema 5 in a transaction. To roll back, keep your original database and run the previous version against a separate copy of that backup. Review later revocations before restoring any older registry.

Install Python 3.12 and Node.js 22.4 or later. From the extracted folder that contains package.json, use a Python virtual environment and run

```sh
python -m pip install -r requirements-mesh.txt
npm run mesh:dashboard
```

Open the URL printed in the terminal, normally http://127.0.0.1:8767/console/. Use the terminal token once to get started. Keep the terminal private. To receive a report from a browser, follow the [connected extension setup](STAGE_7.md). The default extension remains offline. To explore with sample cases, run `npm run test:preview` and open `artifacts/ImmuneMesh-10-RC1.html`. The offline file omits authentication and has no network access. Reset or reload clears changes.

## 7.4 · Accounts

Open **Operator access**, create a local user and choose the least privileged role needed. Lock the console and sign in with the new username and password. **Load accounts and history** refreshes account states and up to 200 recent access events. Disable blocks login and ends all sessions. End all sessions allows a fresh login. A named administrator cannot disable their own account. For forgotten passwords, follow the [account recovery guide](ACCOUNT_SECURITY.md). To change roles, disable the old account and issue a new identity. The current implementation supports up to 64 accounts including disabled ones.

| Access | Capabilities |
| --- | --- |
| Viewer | Read the dashboard and export reports |
| Analyst | Viewer access plus case status, priority labels and event reviews |
| Admin | Analyst access plus local accounts, browser pairing, notifications, registry and lab administration |
| Terminal token | Admin access plus issuing and revoking one temporary viewer and analyst token each |

Passwords use Argon2id with a random 16-byte salt, 19 MiB of memory, two iterations and one lane. Only two derivations may run concurrently. The service allows five login attempts per username and 30 overall per minute. By default a new login replaces all previous sessions for that name. Stage 9.2 adds optional concurrent sessions. Named sessions expire after 15 minutes of inactivity or eight hours total. The UI reports interactions up to once every 30 seconds. Polling and WebSocket updates never renew access. Locking sends a logout request. If the network fails, server expiration still applies. Restart invalidates all named and temporary sessions.

Protect the database and its backups as sensitive files. SQLite holds operator names, roles, password verifiers, account events, incident records, human priority labels and the original agent registry. Stage 9.3 encrypts authenticator seeds and stores backup code digests. Other data remains readable. Follow the [key backup guide](ACCOUNT_SECURITY.md#protect-the-registry-key). The access history is a local aid, not an independent audit service. Backups can re-enable accounts and restore previous passwords. Administrator tokens, session secrets, pairing codes and notification settings stay out of the database.

## 7.5–7.6 · Investigation and feedback

Select a report in **Incidents**. The evidence component chooses the first relevant verification step from the existing indicator catalog. The history component ranks other complete retained cases by intersection size divided by union size of indicator sets. Shared codes do not prove the same page, origin or root cause. The priority component uses a similarity-weighted nearest-neighbor classifier with at most five labeled examples and a minimum similarity of 0.5. Ties in similarity favor newer cases, then ID. It abstains below three examples or 75% agreement by weight. A partial observation or a password form using HTTP or GET overrides a learned suggestion. This advisory pipeline runs locally with no external inference service.

Select **Urgent**, **Routine** or **Clear label**. Changes immediately affect other cases and survive a restart with a persistent registry. Every update checks the case revision and the separate label version. Only the latest label is kept. Removed cases stop contributing. This small, reviewer-dependent model cannot establish exploitability or security. Reviewers may disagree or introduce bias. No model decision edits a page, closes a case, changes trust or sends a notification.

## 7.7 · Optional delivery

Administrators can expand **Share a case summary** and choose **Preview message**. By default all previews are local. A summary includes only a short case suffix, status, human priority and indicator count. A suffix is a display hint and can collide. Recipients learn those details and transport metadata if delivery is enabled.

For authorized use, supply configuration in the server process environment via a secret manager. Set `IMMUNEMESH_NOTIFICATIONS=on` and configure only the chosen destinations. Never commit secrets.

| Channel | Required settings |
| --- | --- |
| Slack | IMMUNEMESH_SLACK_WEBHOOK, an HTTPS incoming webhook on hooks.slack.com under /services/. Redirects are refused. |
| Email | IMMUNEMESH_SMTP_HOST, IMMUNEMESH_SMTP_FROM, IMMUNEMESH_SMTP_TO, IMMUNEMESH_SMTP_USER and IMMUNEMESH_SMTP_PASSWORD. Use a single recipient and authenticated implicit TLS on port 465. |

Review the text and select **Confirm and send** within 60 seconds. Confirmation is single-use and tied to the admin session, channel, case revision and label version. Each channel permits one attempt per minute. A server acknowledgment does not guarantee delivery. Check the destination before retrying after an uncertain result. No scheduled sends or automatic retries exist.

## 7.8 · Reports

Choose **Reports**, select a 7- or 30-day UTC window and click a colored count under **Review priorities**. Select a case to inspect its evidence. The matrix groups cases by current human priority and status. Daily bars count arrivals. Both export formats include human priority. The dashboard covers at most 128 retained cases. Resolved cases can be replaced when the desk fills.

## 7.9–8.0 · Verification

```sh
npm run release:check
python -m pip install -r requirements-browser.txt
python -m playwright install chromium
npm run test:console:browser
npm run test:extension:browser
npm run test:browser
npm run test:challenge:browser
npm run test:toolbar
```

The release command covers unit tests, synthetic experiments, a real local HTTP and WebSocket deployment, restart, account persistence, local load checks, a disconnected UI test double, extension packaging and a disposable handoff. The notification suite replaces both transports. Run the native tests separately with Chromium and complete the [manual toolbar procedure](ACCEPTANCE_AND_RECOVERY.md). Start the toolbar test with port 8767 free. Live notification delivery, manual toolbar behavior, independent security review and public deployment are outside the local release check.

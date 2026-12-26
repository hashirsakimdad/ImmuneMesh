# Stage 9.4 · Security monitor

Start the [local dashboard](STAGE_8.md) and unlock the console with the terminal token or sign in as a named administrator. Open **Security monitor** below the account controls. The offline HTML preview uses a fixed synthetic example. Its downloads are labeled as samples.

## Review activity

1. Check successful and rejected sign-ins over the last hour. The chart groups retained events into twelve five-minute intervals. Hover over a bar for timestamps and counts. The newest interval is on the right.
2. **Sign-in alerts** lists usernames with at least three rejected sign-ins in the last five minutes. Select a username to show all its retained rejections. Usernames can be mistyped or nonexistent. The count alone cannot establish account compromise.
3. Change either filter under **Account activity** to explore account changes, password resets, session endings and enrollment activity. Filters apply to the event list and CSV. The summary, alerts, sessions and account list always cover the whole registry.
4. Check **Active sessions** for the last recorded interaction and expiry. The list includes named sessions only. The terminal and temporary role tokens are separate. Polling does not extend a session. To contain suspicious activity after review, use **Operator access → Load accounts and history** to end another user's sessions or disable their account. Use **Account security** to manage your own sessions.
5. Review **Account protection** to find accounts without two-factor protection. Coverage counts only enabled accounts. See [authenticator setup](ACCOUNT_SECURITY.md).

## Interpret the numbers

The monitor reads the latest retained account events (200 by default) and current sessions. At capacity, the one-hour totals and sign-in alerts can undercount activity. The time window ends at the server timestamp and excludes its lower boundary. With default settings, three rejections produce an alert even if a successful sign-in occurs between them. Alerts disappear as events age out or leave the retained history. No external message or automatic account action is triggered.

Rejected sign-ins include rejected credentials and failed second-factor verification during sign-in. From Stage 9.4, unauthenticated second-factor denials have the actor `@unknown`. Earlier second-factor records cannot distinguish sign-in failures from setup errors and appear as other activity. Missing-code prompts, malformed requests, rate limits and failures during account management do not count as rejected sign-ins.

The admin-only `GET /console/api/audit` request uses the existing operator header. It accepts no query parameters. The visible dashboard refreshes the open monitor every five seconds. **Update now** requests an immediate refresh. Closing the monitor or locking the console clears its contents. Failed refreshes clear the old results and disable downloads. The server sends no usernames through the ordinary mesh stream. The current candidate stores settings and case history separately from browser observations.

## Configure an alert

In **Alert settings & retention**, choose 2–10 rejected attempts over 5, 15, 30 or 60 minutes. The sample shows what your draft would do with six fixed synthetic events. Choose whether to announce changes in alert counts for screen readers. **Use defaults** prepares the original rule. **Save settings** applies your draft to the registry. **Discard edits** reloads the current policy. A stale revision cannot overwrite another administrator's change.

Keep 100, 200 or 500 events. Lowering the limit requires confirmation and immediately discards excess oldest events, including room for the settings change itself. Raising the limit cannot recover discarded events. Cases and exports have independent lifetimes. The operator access list displays up to 200 events. The monitor uses the full selected retention limit.

## Investigate a sign-in alert

Open **Sign-in investigations**, select the alert and choose an enabled named administrator or the terminal administrator. **Open case** captures the current rule, rejection count and up to ten most recent matching event times and categories. The server checks for an active alert and prevents a second open case for the same username. Cases remain accessible after the alert expires.

Select a case to review its history, reassign it or record an outcome. Outcomes are expected activity, account secured or escalated for review. They are review records only. Protect or escalate the account separately as needed. A resolved case cannot be edited. The registry keeps 16 recent changes per case and at most 64 cases. When full, opening a new case replaces the oldest closed case. If all are open, resolve one before creating another. Only administrators can view or change this account evidence.

## Handle exports privately

- **Download filtered CSV** exports matching events with UTC timestamps, category, snapshot time and retention information. The CSV prefixes spreadsheet formula markers with an apostrophe.
- **Download full JSON** includes the entire retained event list, current sessions, roles, coverage, alerts, thresholds and investigations. Timestamps are Unix seconds. The export excludes bearer tokens, session references, password verifiers, authenticator seeds and backup codes.
- Downloads stay on your device and survive locking. Protect or remove them according to your retention rules. An administrator with database access can change local history. This report does not provide independent evidence of integrity.

Run `npm run release:check` for the core suite. The [PostgreSQL checks](STAGE_9.md) use a disposable server. Run `npm run test:console:browser` with Chromium installed for live alert, filtering, mobile layout, download and lock checks.

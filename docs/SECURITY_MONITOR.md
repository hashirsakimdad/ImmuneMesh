# Stage 9.4 · Security monitor

Start the [local dashboard](STAGE_8.md) and unlock the console with the terminal token or sign in as a named administrator. Open **Security monitor** below the account controls. The offline HTML preview uses a fixed synthetic example. Its downloads are labeled as samples.

## Review activity

1. Check successful and rejected sign-ins over the last hour. The chart groups retained events into twelve five-minute intervals. Hover over a bar for timestamps and counts. The newest interval is on the right.
2. **Sign-in alerts** lists usernames with at least three rejected sign-ins in the last five minutes. Select a username to show all its retained rejections. Usernames can be mistyped or nonexistent. The count alone cannot establish account compromise.
3. Change either filter under **Account activity** to explore account changes, password resets, session endings and enrollment activity. Filters apply to the event list and CSV. The summary, alerts, sessions and account list always cover the whole registry.
4. Check **Active sessions** for the last recorded interaction and expiry. The list includes named sessions only. The terminal and temporary role tokens are separate. Polling does not extend a session. To contain suspicious activity after review, use **Operator access → Load accounts and history** to end another user's sessions or disable their account. Use **Account security** to manage your own sessions.
5. Review **Account protection** to find accounts without two-factor protection. Coverage counts only enabled accounts. See [authenticator setup](ACCOUNT_SECURITY.md).

## Interpret the numbers

The monitor reads the latest 200 retained account events and current sessions. At capacity, the one-hour totals and five-minute alerts can undercount activity. The time window ends at the server timestamp and excludes its lower boundary. Three rejections produce an alert even if a successful sign-in occurs between them. Alerts disappear as events age out or leave the retained history. No external message or automatic account action is triggered.

Rejected sign-ins include rejected credentials and failed second-factor verification during sign-in. From Stage 9.4, unauthenticated second-factor denials have the actor `@unknown`. Earlier second-factor records cannot distinguish sign-in failures from setup errors and appear as other activity. Missing-code prompts, malformed requests, rate limits and failures during account management do not count as rejected sign-ins.

The admin-only `GET /console/api/audit` request uses the existing operator header. It accepts no query parameters. The visible dashboard refreshes the open monitor every five seconds. **Update now** requests an immediate refresh. Closing the monitor or locking the console clears its contents. Failed refreshes clear the old results and disable downloads. The server sends no usernames through the ordinary mesh stream. This stage leaves database formats unchanged.

## Handle exports privately

- **Download filtered CSV** exports matching events with UTC timestamps, category, snapshot time and retention information. The CSV prefixes spreadsheet formula markers with an apostrophe.
- **Download full JSON** includes the entire retained event list, current sessions, roles, coverage, alerts and thresholds. Timestamps are Unix seconds. The export excludes bearer tokens, session references, password verifiers, authenticator seeds and backup codes.
- Downloads stay on your device and survive locking. Protect or remove them according to your retention rules. An administrator with database access can change local history. This report does not provide independent evidence of integrity.

Run `npm run release:check` for the core suite. The [PostgreSQL checks](STAGE_9.md) use a disposable server. Run `npm run test:console:browser` with Chromium installed for live alert, filtering, mobile layout, download and lock checks.

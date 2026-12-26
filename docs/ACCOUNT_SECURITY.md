# Stage 9.2 · Account security

Run the [local dashboard](STAGE_8.md) or the [PostgreSQL edition](STAGE_9.md). Sign in with a named account. Account settings are available to viewers, analysts and administrators. The disconnected preview has no accounts or network access.

## Before upgrading

Stop the dashboard and make a verified backup. Follow the [SQLite recovery guide](ACCEPTANCE_AND_RECOVERY.md) or use PostgreSQL backup tools. Existing accounts and password verifiers carry over. Table formats stay the same. Older builds can reject new audit event names, so keep a separate pre-upgrade backup for rollback. Reverting to an older database can undo password changes and account deactivations.

## Manage access

A normal login signs out previous sessions for your username. Select **Keep my other sessions open** before signing in to allow up to four active sessions. If you reach that limit, leave the box unchecked to start a single fresh session.

Open **Account security**. Check the sign-in time, last reported interaction and expiration of each session. **Refresh sessions** updates this list. Select **Sign out** beside another session or **Sign out other sessions** to keep only this one. Use **Lock console** to end the current session. Each remote session has a short display identifier. No bearer tokens appear in the list. If a session looks unfamiliar, change your password.

**Recent account activity** shows up to 30 recent events for your account from the last 200 access events kept across the registry. An administrator can use **Operator access → Load accounts and history** to review all retained events and end every session for another user. Disabling the account also blocks future logins. The system does not track IP addresses, browser fingerprints or device locations.

## Change a password

Under **Account security**, enter the current password, then a different password of 12–128 characters twice. Choose **Change password and sign out**. A successful change rotates the Argon2id salt and verifier, records the change, invalidates any outstanding recovery code and ends every named session for that account. Sign in again with the new password. Password changes do not rotate the independent terminal or temporary role tokens.

## Recover a forgotten password

1. The terminal administrator unlocks the console using the local server token, opens **Operator access** and chooses **Load accounts and history**. A named administrator cannot issue a recovery code.
2. After verifying the operator's identity, select the enabled account and choose **Issue one-time code**. Share the code privately with that operator. Keep it out of chat logs, tickets, screenshots and source control. The field clears after 60 seconds or when the panel closes. **Cancel code** revokes it immediately.
3. The operator opens **Forgot your password?** on the sign-in page and enters their username, the code and a new password twice. After the reset, sign in again. The reset never signs anyone in automatically.

A code expires after ten minutes. A replacement invalidates the previous code. Five incorrect well-formed codes, disabling the account, an administrator ending its sessions, a successful password update or restarting the server also invalidate it. The server keeps only a digest of the code in memory. Issuing a code alone leaves existing sessions active. To contain an incident immediately, end sessions before issuing a new code.

## Limits and checks

- Login, password change and recovery redemption each have separate limits of five attempts per username and 30 overall per minute. The limits are local to the running process. Two password derivations can run at once.
- Sessions expire after 15 minutes of inactivity or eight hours total. Live streams and HTTP polling cannot keep a session open. A disconnected tab can display stale information until it reconnects or locks.
- These controls assume a trusted operating system, clock, database and terminal. The terminal token is privileged. The system has no public recovery endpoint outside the loopback service, email reset workflow, external identity provider or second factor.
- Run `npm run release:check` and `npm run test:console:browser` for the core and native dashboard checks. Follow the [PostgreSQL test instructions](STAGE_9.md) for persistent password rotation and recovery on a disposable server.

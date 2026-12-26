# Stage 9.3 · Account security

Run the [local dashboard](STAGE_8.md) or the [PostgreSQL edition](STAGE_9.md). Sign in with a named account. Account settings are available to viewers, analysts and administrators. The disconnected preview has no accounts or network access.

## Before upgrading

Stop the dashboard and make a verified backup. Follow the [SQLite recovery guide](ACCEPTANCE_AND_RECOVERY.md) or use PostgreSQL backup tools. Existing accounts and password verifiers carry over. The service upgrades SQLite to schema 5 and PostgreSQL to schema 3 in a transaction. Older builds can reject new audit event names, so keep a separate pre-upgrade backup for rollback. Reverting to an older database can undo password changes and account deactivations.

## Two-factor authentication

This optional protection applies to named operator sign-ins. The terminal token and temporary role tokens grant independent access. Protect those tokens separately. The local service assumes a trusted machine and browser.

1. Run `python -m pip install -r requirements-mesh.txt` and `npm run mesh:dashboard` for SQLite. For PostgreSQL, use the [PostgreSQL setup](STAGE_9.md). Create a named account under **Operator access** if necessary, lock the console and sign in with that account.
2. Open **Account security → Two-factor authentication**. Enter the current password and select **Set up authenticator**. Scan the QR code with an authenticator app or enter the private key manually. ImmuneMesh generates the QR locally. Keep it out of screenshots and support messages.
3. Within five minutes, enter the app's six-digit code in the same session. Choose **Verify and enable**. Closing the setup without confirming leaves protection off. **Cancel** discards the pending key on the server.
4. Save all ten backup codes in a separate secure location. Each is a single-use 32-character lowercase hexadecimal string. This is the only display of this set. It clears when the panel closes, on lock or after five minutes.
5. At the next sign-in, enter your password and a **fresh** app code or one backup code. The verification code used to enroll is spent. Wait for the next code if needed. Synchronize the system and phone clocks.

The verifier accepts six-digit TOTP codes in 30-second intervals with one interval of clock tolerance on either side. Each accepted interval must be newer than the last one. Backup codes use 128 random bits each. The server stores their SHA-256 digests. A successful sign-in commits the consumed code and access history together before issuing the session.

### Replace codes or change phones

**Replace backup codes** requires the password and a fresh authenticator code. It invalidates every previous backup. **Disable two-factor** requires the password and either a fresh authenticator code or an unused backup. Enabling, replacing codes or disabling ends every other session and cancels outstanding password recovery. If you lose the device, use one backup to sign in, a different one to disable, then enroll your new device. Keep at least two backups available. Replace them while you still have the app.

Changing or resetting a password leaves the second factor in place. There is no administrator override for a missing authenticator. If all factors are lost, the terminal administrator can disable the old identity and provision a new one. Investigate any unexpected account changes.

### Protect the registry key

The standard SQLite and PostgreSQL launchers default to `~/.immunemesh/mfa.key`. Set `IMMUNEMESH_MFA_KEY_FILE` to a private path outside the repository to override this. A persistent server started directly with `mesh.server` needs this setting for enrollment. In-memory sessions use an ephemeral key.

On first setup the service creates a random 32-byte binary key if needed. On POSIX, keep it owned by the service user with mode 0600 in a private directory. On Windows restrict the folder to the operator using OS access controls. The service encrypts each authenticator seed with AES-GCM and binds it to the account name. Other registry data remains sensitive.

Back up the key securely **separately** from the database. Never commit or share the key. Offline integrity checks and database imports validate stored records without decrypting the seeds. A registry with enrolled accounts requires the matching key at startup. Restore the key before starting a recovered database. Losing it can prevent the entire console from starting. Restoring an older database can re-enable spent backup codes or undo enrollment. Review account state and replace backup codes after rollback.

## Manage access

A normal login signs out previous sessions for your username. Select **Keep my other sessions open** before signing in to allow up to four active sessions. If you reach that limit, leave the box unchecked to start a single fresh session.

Open **Account security**. Check the sign-in time, last reported interaction and expiration of each session. **Refresh sessions** updates this list. Select **Sign out** beside another session or **Sign out other sessions** to keep only this one. Use **Lock console** to end the current session. Each remote session has a short display identifier. No bearer tokens appear in the list. If a session looks unfamiliar, change your password.

**Recent account activity** shows up to 30 recent events for your account from the retained account history (200 events by default). An administrator can use **Operator access → Load accounts and history** to review all retained events and end every session for another user. Disabling the account also blocks future logins. The system does not track IP addresses, browser fingerprints or device locations.

## Change a password

Under **Account security**, enter the current password, then a different password of 12–128 characters twice. Choose **Change password and sign out**. A successful change rotates the Argon2id salt and verifier, records the change, invalidates any outstanding recovery code and ends every named session for that account. Sign in again with the new password. Password changes do not rotate the independent terminal or temporary role tokens.

## Recover a forgotten password

1. The terminal administrator unlocks the console using the local server token, opens **Operator access** and chooses **Load accounts and history**. A named administrator cannot issue a recovery code.
2. After verifying the operator's identity, select the enabled account and choose **Issue one-time code**. Share the code privately with that operator. Keep it out of chat logs, tickets, screenshots and source control. The field clears after 60 seconds or when the panel closes. **Cancel code** revokes it immediately.
3. The operator opens **Forgot your password?** on the sign-in page and enters their username, the code and a new password twice. After the reset, sign in again. The reset never signs anyone in automatically.

A code expires after ten minutes. A replacement invalidates the previous code. Five incorrect well-formed codes, disabling the account, an administrator ending its sessions, a successful password update or restarting the server also invalidate it. The server keeps only a digest of the code in memory. Issuing a code alone leaves existing sessions active. To contain an incident immediately, end sessions before issuing a new code.

## Limits and checks

- Login, password change, authenticator management and recovery redemption each have separate limits of five attempts per username and 30 overall per minute. The limits are local to the running process. Two password derivations can run at once.
- Sessions expire after 15 minutes of inactivity or eight hours total. Live streams and HTTP polling cannot keep a session open. A disconnected tab can display stale information until it reconnects or locks.
- These controls assume a trusted operating system, clock, database and terminal. The terminal token is privileged. The system has no public recovery endpoint outside the loopback service, email reset workflow, or external identity provider.
- Run `npm run release:check` and `npm run test:console:browser` for the core and native dashboard checks. Follow the [PostgreSQL test instructions](STAGE_9.md) for persistent password rotation and recovery on a disposable server.

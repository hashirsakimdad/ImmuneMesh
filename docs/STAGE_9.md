# Stage 9.1 · PostgreSQL and service health

This milestone adds optional PostgreSQL 16 storage to the local ImmuneMesh dashboard. Existing SQLite users can keep running `npm run mesh:dashboard`. PostgreSQL uses the same operator roles, password verifiers, bounded incident history, priority labels and signed identity rules. The console still binds to 127.0.0.1 and supports one process per registry.

## Choose a backend

| Command | Storage |
| --- | --- |
| `npm run mesh:dashboard` | Local SQLite file, normally under ~/.immunemesh |
| `npm run mesh:postgres` | Local PostgreSQL selected through IMMUNEMESH_POSTGRES_DSN |
| `npm run mesh:serve` | In-memory if IMMUNEMESH_DB is unset. Requires an administrator token in the environment. |

The PostgreSQL launcher rejects a missing connection string or a simultaneous SQLite path. It never falls back to an empty SQLite registry. The database choice appears in **Agent registry**. The disconnected HTML walkthrough uses simulated data.

Stage 10 RC1 upgrades existing PostgreSQL schemas 1 and 2 to 3. Back up the database before startup. The role needs permission to add the new table. For enrolled operators, restore the matching [MFA key file](ACCOUNT_SECURITY.md#protect-the-registry-key) before launching the target. Database import does not transfer that file.

## Start a new PostgreSQL registry

Use a dedicated database and a dedicated login on a trusted local PostgreSQL 16 server. The login needs CONNECT and permission to create the immunemesh schema on first startup. It does not need superuser or CREATEDB. Keep other users from modifying this database. Use a direct session without transaction pooling. The application holds a PostgreSQL session advisory lock. A second console on the same database will refuse startup.

1. Install Python 3.12 and Node.js 22.4 or later. From the repository root run `python -m pip install -r requirements-postgres.txt` in a virtual environment.
2. Unset IMMUNEMESH_DB. Set IMMUNEMESH_POSTGRES_DSN in the server environment. An example without credentials is `host=127.0.0.1 port=5432 dbname=immunemesh user=mesh_operator`. Configure the password with a private PostgreSQL password file or a local secret manager. Keep credentials out of source control and command history. A single local Unix socket directory is also supported. The allowed connection fields are host, port, user, dbname, password and sslmode.
3. For existing SQLite data, complete the import below **before** the first launch. Starting against an empty database creates a new schema.
4. Run `npm run mesh:postgres`. Open the printed local URL and unlock with the generated terminal token or a migrated named account. Confirm **PostgreSQL registry** is shown. Keep port 8767 for the optional extension.

## Import a stopped SQLite registry

Stop the old dashboard. [Back up and verify the source](ACCEPTANCE_AND_RECOVERY.md). Use a verified schema 5 copy. Upgrade older copies with `python -m mesh.maintenance migrate SOURCE DESTINATION`. Keep the original file for rollback.

With the target DSN configured, run

```sh
python -m mesh.postgres "~/.immunemesh/recovered.sqlite3"
npm run mesh:postgres
```

Import reads the source in a read-only transaction. It creates a new schema, copies agents, incidents, user records, encrypted authenticator data, backup digests, alert policy, investigations and access history, and checks every copied row before commit. A failed check rolls back the new schema. An existing immunemesh schema is always refused. Serial values are regenerated in insertion order. Active sessions, pair codes, in-memory activity, temporary grants and publications never transfer. Verify that accounts, revocations and incidents match before accepting new activity.

The old file and the new database are independent after import. To revert before accepting new activity, stop the server and restart the SQLite launcher against the original file. Later PostgreSQL changes will not appear in SQLite. For ongoing PostgreSQL backups use database-native tools and verify restores in a separate database. The SQLite maintenance commands only operate on SQLite files.

## Service checks

| Path | Expected result |
| --- | --- |
| /health/live | HTTP 200 while the local process serves requests |
| /health/ready | HTTP 200 when the configured backend responds, otherwise HTTP 503 |

Both probes expose a single boolean and use the existing loopback host, origin and no-cache rules. A failed PostgreSQL readiness check blocks console and peer API requests and closes live streams. After connection loss, restore the database service and restart the console to acquire a fresh session and reload state. Avoid relying on the last visible dashboard snapshot while disconnected.

## Verification and limits

Run `npm run release:check` for the default suite. Run `npm run test:postgres` separately with IMMUNEMESH_TEST_POSTGRES_DSN pointing to a disposable local test service. Unlike the application role, the test role must be able to create databases. Each test uses a uniquely named database and removes only that test database. CI runs the tests on a dedicated PostgreSQL 16 service. Browser tests use the default SQLite launcher.

This alpha does not include multi-node coordination, public hosting, automatic failover or an independent security assessment. See [Stage 9.2 account security](ACCOUNT_SECURITY.md) for password rotation, recovery and session controls on both backends.

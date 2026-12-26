"""Opt-in PostgreSQL registry. One session owns the writer lock until shutdown."""
import argparse
from contextlib import closing
import os
import sqlite3

from .protocol import StorageUnavailable
from .accounts import TABLES, validate_accounts
from .incidents import Incidents
from .registry import Registry, load_agents

from .audit import POLICY_TABLES

VERSION = 3
POLICY_DDL = tuple(sql.replace("CREATE TABLE ", "CREATE TABLE immunemesh.")
                   for sql in POLICY_TABLES.values())
FACTOR_SQL = """CREATE TABLE immunemesh.console_factors (
    name TEXT PRIMARY KEY REFERENCES immunemesh.console_users(name), sealed BYTEA NOT NULL,
    last_step BIGINT NOT NULL, backups BYTEA NOT NULL)"""
LOCK_ID = 0x494D4D455348
DDL = (
    "CREATE SCHEMA immunemesh",
    "CREATE TABLE immunemesh.metadata (singleton BOOLEAN PRIMARY KEY CHECK(singleton), version INTEGER NOT NULL)",
    """CREATE TABLE immunemesh.agents (
        agent_id TEXT PRIMARY KEY, public_key BYTEA NOT NULL CHECK(octet_length(public_key)=32),
        seq BIGINT NOT NULL CHECK(seq BETWEEN 1 AND 9007199254740991),
        consent_seq BIGINT NOT NULL CHECK(consent_seq BETWEEN 0 AND seq),
        publish INTEGER NOT NULL CHECK(publish IN (0,1)),
        read INTEGER NOT NULL CHECK(read IN (0,1)),
        consent_until BIGINT NOT NULL CHECK(consent_until BETWEEN 0 AND 9007199254740991),
        revoked INTEGER NOT NULL CHECK(revoked IN (0,1)),
        CHECK(revoked=0 OR (publish=0 AND read=0 AND consent_until=0)))""",
    """CREATE TABLE immunemesh.console_incidents (
        serial BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL)""",
    """CREATE TABLE immunemesh.console_users (
        name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin','analyst','viewer')),
        enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), salt BYTEA NOT NULL CHECK(octet_length(salt)=16),
        digest BYTEA NOT NULL CHECK(octet_length(digest)=32))""",
    """CREATE TABLE immunemesh.console_audit (
        serial BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at BIGINT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, subject TEXT NOT NULL)""",
    FACTOR_SQL, *POLICY_DDL,
)


def connect(dsn):
    try:
        import psycopg
        from psycopg.conninfo import conninfo_to_dict
    except ImportError:
        raise StorageUnavailable("Install requirements-postgres.txt to enable PostgreSQL") from None
    try:
        config = conninfo_to_dict(dsn)
    except (TypeError, ValueError, psycopg.Error):
        raise ValueError("Invalid PostgreSQL configuration") from None
    host = config.get("host", "")
    if (not config.get("user") or not config.get("dbname") or not host
            or set(config) - {"host","port","user","password","dbname","sslmode"}
            or "," in host or (host != "127.0.0.1" and not host.startswith("/"))):
        raise ValueError("Use one local PostgreSQL host, database and user")
    config["hostaddr"] = host if host == "127.0.0.1" else ""
    try:
        raw = psycopg.connect(**config, autocommit=True, connect_timeout=4,
                              application_name="immunemesh",
                              options="-c search_path=pg_catalog,immunemesh,pg_temp -c statement_timeout=5000 -c lock_timeout=2000")
    except psycopg.Error:
        raise StorageUnavailable("Cannot connect to the local PostgreSQL registry") from None
    return Session(raw, psycopg.Error)


class Session:
    """Adapt the registry's fixed parameterized SQL to Psycopg's DB-API dialect."""
    def __init__(self, raw, error):
        self.raw = raw
        self.error = error

    def execute(self, sql, args=()):
        statement = "BEGIN" if sql == "BEGIN IMMEDIATE" else sql.replace("?", "%s")
        try:
            return self.raw.execute(statement, args)
        except self.error:
            raise StorageUnavailable("PostgreSQL operation failed") from None

    def executemany(self, sql, args):
        try:
            with self.raw.cursor() as cursor:
                cursor.executemany(sql.replace("?", "%s"), args)
        except self.error:
            raise StorageUnavailable("PostgreSQL batch failed") from None

    def commit(self):
        self.execute("COMMIT")

    def rollback(self):
        if not self.raw.closed:
            self.execute("ROLLBACK")

    def close(self):
        self.raw.close()


def copy_validated(source, db):
    # Copy only durable columns. Rebuild identity sequences in original order.
    for table, columns, order in (
        ("agents","agent_id,public_key,seq,consent_seq,publish,read,consent_until,revoked","agent_id"),
        ("console_incidents","id,data","serial"),
        ("console_users","name,role,enabled,salt,digest","name"),
        ("console_factors","name,sealed,last_step,backups","name"),
        ("console_policy","id,threshold,seconds,retention,announce,revision","id"),
        ("console_cases","id,data","id"),
        ("console_audit","at,actor,event,subject","serial"),
    ):
        values = source.execute(f"SELECT {columns} FROM {table} ORDER BY {order}").fetchall()
        placeholders = ",".join("?" for _ in columns.split(","))
        if values:
            db.executemany(f"INSERT INTO {table} ({columns}) VALUES ({placeholders})", values)
        actual = db.execute(f"SELECT {columns} FROM {table} ORDER BY {order}").fetchall()
        if order == "serial":
            identical = actual == values
        else:
            identical = sorted(actual) == sorted(values)
        if not identical:
            raise StorageUnavailable("Migration verification failed")


class PostgresRegistry(Registry):
    backend = "postgresql"

    def __init__(self, dsn, max_agents, *, source=None):
        db = self.connection = connect(dsn)
        try:
            if not db.execute("SELECT pg_try_advisory_lock(?)", (LOCK_ID,)).fetchone()[0]:
                raise StorageUnavailable("A server already owns this registry")
            db.execute("BEGIN")
            exists = db.execute("SELECT to_regnamespace('immunemesh') IS NOT NULL").fetchone()[0]
            if exists and source is not None:
                raise ValueError("Import requires a new target without an immunemesh schema")
            if not exists:
                for statement in DDL:
                    db.execute(statement)
                db.execute("INSERT INTO metadata VALUES (TRUE,?)", (VERSION,))
                if source is not None:
                    copy_validated(source, db)
            version = db.execute("SELECT version FROM metadata").fetchall()
            if version == [(1,)]:
                db.execute(FACTOR_SQL)
            if version in ([(1,)], [(2,)]):
                for statement in POLICY_DDL:
                    db.execute(statement)
                db.execute("UPDATE metadata SET version=?", (VERSION,))
            elif version != [(VERSION,)]:
                raise ValueError("Unsupported PostgreSQL registry schema")
            objects = db.execute("""SELECT relname,relkind FROM pg_class
                WHERE relnamespace='immunemesh'::regnamespace AND relkind NOT IN ('i','S')""").fetchall()
            expected = {"agents","metadata","console_incidents",*TABLES}
            if set(objects) != {(name,"r") for name in expected}:
                raise ValueError("Unexpected PostgreSQL registry objects")
            validate_accounts(db, TABLES, 5, False)
            self.rows = load_agents(db, max_agents)
            self.incident_rows = Incidents.load(db)
            db.commit()
        except BaseException:
            self.close()  # Also rolls back failed initialization and releases the session lock.
            raise

    def ready(self):
        return self.connection is not None and self.connection.execute(
            "SELECT version FROM immunemesh.metadata WHERE singleton").fetchone() == (VERSION,)


def import_sqlite(path, dsn):
    from .maintenance import _read, inspect
    from .server import MAX_AGENTS
    with closing(_read(path)) as source:
        summary = inspect(source)
        if summary["schema"] != 5:
            raise ValueError("First upgrade a copy to SQLite schema 5 using mesh.maintenance")
        with closing(PostgresRegistry(dsn, MAX_AGENTS, source=source)):
            return summary


def main():
    parser = argparse.ArgumentParser(description="Copy a stopped, validated SQLite v5 registry to a new PostgreSQL schema")
    parser.add_argument("source")
    args = parser.parse_args()
    try:
        result = import_sqlite(args.source, os.environ.get("IMMUNEMESH_POSTGRES_DSN", ""))
    except (StorageUnavailable, ValueError, OSError, sqlite3.Error) as exc:
        parser.exit(1, f"Import failed. {exc}\n")
    print(f"Verified {result['agents']} identities and {result['incidents']} incidents. Account and audit rows matched.")


if __name__ == "__main__":
    main()

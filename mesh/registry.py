"""Local single-process SQLite registry connection shared with the incident register.

The connection owns an exclusive lock until shutdown. Publication batches and
private keys are never written here. The database is trusted local state, not an
import format.
"""
import sqlite3
from pathlib import Path

from .protocol import agent_id, integer
from .incidents import Incidents
from .accounts import TABLES, validate_accounts

SCHEMA_VERSION = 5
AGENTS_SQL = """CREATE TABLE agents (
    agent_id TEXT PRIMARY KEY,
    public_key BLOB NOT NULL CHECK(length(public_key)=32),
    seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 9007199254740991),
    consent_seq INTEGER NOT NULL CHECK(consent_seq BETWEEN 0 AND seq),
    publish INTEGER NOT NULL CHECK(publish IN (0,1)),
    read INTEGER NOT NULL CHECK(read IN (0,1)),
    consent_until INTEGER NOT NULL CHECK(consent_until BETWEEN 0 AND 9007199254740991),
    revoked INTEGER NOT NULL CHECK(revoked IN (0,1)),
    CHECK(revoked=0 OR (publish=0 AND read=0 AND consent_until=0))
)"""
INCIDENTS_SQL = """CREATE TABLE console_incidents (
    serial INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL)"""


def schema_version(db):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version not in (0, 1, 2, 3, 4, SCHEMA_VERSION):
        raise ValueError("Unsupported registry schema")
    return version


def load_registry(db, max_agents, *, migrate=False):
    """Validate all tables before committing a schema change.

    Older v1 files may predate the incident desk. Read-only checks never add it.
    """
    version = schema_version(db)
    tables = {}
    for kind, name, sql in db.execute(
            "SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL"):
        if kind != "table" or name not in ("agents", "console_incidents", *TABLES):
            raise ValueError("Refusing unexpected registry objects")
        tables[name] = sql
    if version == 0:
        if tables or not migrate:
            raise ValueError("Refusing an unrelated or empty database")
        db.execute(AGENTS_SQL)
        tables["agents"] = AGENTS_SQL
    if "agents" not in tables or (version>=2 and "console_incidents" not in tables):
        raise ValueError("Missing registry table")
    for name, expected in (("agents",AGENTS_SQL),("console_incidents",INCIDENTS_SQL), *TABLES.items()):
        if name in tables and tables[name].split() != expected.split():
            raise ValueError("Unexpected registry schema")
    if "console_incidents" not in tables and migrate:
        db.execute(INCIDENTS_SQL)
    validate_accounts(db, tables, version, migrate)
    agents = load_agents(db, max_agents)
    incidents = Incidents.load(db) if migrate or "console_incidents" in tables else {}
    if migrate and version < SCHEMA_VERSION:
        db.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
    return agents, incidents


def load_agents(db, max_agents):
    """Apply the same identity and consent checks to every storage backend."""
    rows = db.execute("""
        SELECT agent_id, public_key, seq, consent_seq, publish, read, consent_until, revoked
        FROM agents ORDER BY agent_id LIMIT ?
    """, (max_agents + 1,)).fetchall()
    if len(rows) > max_agents:
        raise ValueError("Registry exceeds identity limit")
    agents = {}
    for name, key, seq, consent_seq, pub, read, until, rev in rows:
        if (type(key) is not bytes or len(key) != 32 or name != agent_id(key)
            or not integer(seq) or not integer(consent_seq) or not 0 <= consent_seq <= seq
            or seq == 0 or any(type(x) is not int or x not in (0, 1) for x in (pub, read, rev))
            or not integer(until) or (rev and (pub or read or until))
            or ((pub or read) and (not consent_seq or not until))):
            raise ValueError("Invalid stored agent metadata")
        agents[name] = (key, seq, consent_seq, bool(pub), bool(read), until, bool(rev))
    return agents


class Registry:
    backend = "sqlite"

    def ready(self):
        return self.connection is not None and self.connection.execute("SELECT 1").fetchone() == (1,)

    def __init__(self, path, max_agents):
        target = Path(path)
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            target.touch(mode=0o600, exist_ok=False)
        except FileExistsError:
            pass
        self.connection = sqlite3.connect(target, timeout=1, isolation_level=None,
                                          check_same_thread=False)
        try:
            self.connection.execute("PRAGMA trusted_schema=OFF")
            self.connection.execute("PRAGMA locking_mode=EXCLUSIVE")
            self.connection.execute("BEGIN EXCLUSIVE")
            self.rows, self.incident_rows = load_registry(self.connection, max_agents, migrate=True)
            self.connection.commit()
        except BaseException:
            self.connection.close()
            self.connection = None
            raise

    def save(self, name, a, new=False):
        values = (a.key, a.seq, a.consent_seq, int(a.publish), int(a.read), a.until, int(a.revoked), name)
        # Mesh serializes callers. Commit durable metadata before changing the live view.
        self.connection.execute("BEGIN IMMEDIATE")
        try:
            if new:
                self.connection.execute("""
                    INSERT INTO agents(public_key,seq,consent_seq,publish,read,consent_until,revoked,agent_id)
                    VALUES(?,?,?,?,?,?,?,?)
                """, values)
            else:
                cursor = self.connection.execute("""
                    UPDATE agents SET public_key=?,seq=?,consent_seq=?,publish=?,read=?,consent_until=?,revoked=?
                    WHERE agent_id=?
                """, values)
                if cursor.rowcount != 1:
                    raise RuntimeError("Missing durable identity")
            self.connection.commit()
        except BaseException:
            self.connection.rollback()
            raise

    def insert_batch(self, agents):
        """Atomically admit a complete synthetic demonstration."""
        values = [(a.key, a.seq, a.consent_seq, int(a.publish), int(a.read),
                   a.until, int(a.revoked), name) for name, a in agents.items()]
        self.connection.execute("BEGIN IMMEDIATE")
        try:
            self.connection.executemany("""
                INSERT INTO agents(public_key,seq,consent_seq,publish,read,consent_until,revoked,agent_id)
                VALUES(?,?,?,?,?,?,?,?)
            """, values)
            self.connection.commit()
        except BaseException:
            self.connection.rollback()
            raise

    def delete_batch(self, names):
        """Atomically remove revoked identities; any other row aborts the batch."""
        self.connection.execute("BEGIN IMMEDIATE")
        try:
            for name in names:
                cursor = self.connection.execute(
                    "DELETE FROM agents WHERE agent_id=? AND revoked=1", (name,))
                if cursor.rowcount != 1:
                    raise RuntimeError("Missing revoked identity")
            self.connection.commit()
        except BaseException:
            self.connection.rollback()
            raise

    def close(self):
        if self.connection is not None:
            self.connection.close()
            self.connection = None

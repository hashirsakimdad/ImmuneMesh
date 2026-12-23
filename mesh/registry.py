"""Local single-process SQLite storage for registry metadata only.

The connection owns an exclusive lock until shutdown. Publication batches and
private keys are never written here. The database is trusted local state, not an
import format.
"""
import sqlite3
from pathlib import Path

from .protocol import agent_id, integer


class Registry:
    def __init__(self, path, max_agents):
        target = Path(path)
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.connection = sqlite3.connect(target, timeout=1, isolation_level=None,
                                          check_same_thread=False)
        try:
            self.connection.execute("PRAGMA locking_mode=EXCLUSIVE")
            self.connection.execute("BEGIN EXCLUSIVE")
            version = self.connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                if self.connection.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' LIMIT 1"
                ).fetchone():
                    raise ValueError("Refusing to adopt an unrelated database")
                self.connection.execute("""
                    CREATE TABLE agents (
                        agent_id TEXT PRIMARY KEY,
                        public_key BLOB NOT NULL CHECK(length(public_key)=32),
                        seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 9007199254740991),
                        consent_seq INTEGER NOT NULL CHECK(consent_seq BETWEEN 0 AND seq),
                        publish INTEGER NOT NULL CHECK(publish IN (0,1)),
                        read INTEGER NOT NULL CHECK(read IN (0,1)),
                        consent_until INTEGER NOT NULL CHECK(consent_until BETWEEN 0 AND 9007199254740991),
                        revoked INTEGER NOT NULL CHECK(revoked IN (0,1)),
                        CHECK(revoked=0 OR (publish=0 AND read=0 AND consent_until=0))
                    )
                """)
                self.connection.execute("PRAGMA user_version=1")
            elif version != 1:
                raise ValueError("Unsupported registry schema")
            rows = self.connection.execute("""
                SELECT agent_id, public_key, seq, consent_seq, publish, read, consent_until, revoked
                FROM agents ORDER BY agent_id LIMIT ?
            """, (max_agents + 1,)).fetchall()
            if len(rows) > max_agents:
                raise ValueError("Registry exceeds identity limit")
            self.rows = {}
            for name, key, seq, consent_seq, pub, read, until, rev in rows:
                if (type(key) is not bytes or len(key) != 32 or name != agent_id(key)
                    or not integer(seq) or not integer(consent_seq) or not 0 <= consent_seq <= seq
                    or seq == 0 or any(type(x) is not int or x not in (0, 1) for x in (pub, read, rev))
                    or not integer(until) or (rev and (pub or read or until))
                    or ((pub or read) and (not consent_seq or not until))):
                    raise ValueError("Invalid stored agent metadata")
                self.rows[name] = (key, seq, consent_seq, bool(pub), bool(read), until, bool(rev))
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

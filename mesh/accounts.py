"""Local operator identities. Only account records and bounded access history persist."""
from collections import deque
import hmac
import secrets
import sqlite3
import threading

from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from .protocol import check, matches, integer

ROLES = ("admin", "analyst", "viewer")
NAME = r"[a-z][a-z0-9._-]{2,31}"
EVENTS = ("created", "enabled", "disabled", "revoked", "login", "denied", "logout", "expired")
TABLES = {
    "console_users": """CREATE TABLE console_users (
        name TEXT PRIMARY KEY, role TEXT NOT NULL, enabled INTEGER NOT NULL,
        salt BLOB NOT NULL, digest BLOB NOT NULL)""",
    "console_audit": """CREATE TABLE console_audit (
        serial INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
        event TEXT NOT NULL, subject TEXT NOT NULL)"""
}


def validate_accounts(db, tables, version, migrate):
    for name, sql in TABLES.items():
        if name not in tables:
            if version >= 3:
                raise ValueError("Missing account table")
            if migrate:
                db.execute(sql)
    if "console_users" in tables:
        for i, (name, role, enabled, salt, digest) in enumerate(db.execute(
                "SELECT name,role,enabled,salt,digest FROM console_users LIMIT 65")):
            if not (i < 64 and matches(name, NAME) and role in ROLES and enabled in (0, 1)
                    and type(salt) is bytes and len(salt) == 16
                    and type(digest) is bytes and len(digest) == 32):
                raise ValueError("Invalid operator")
    if "console_audit" in tables:
        for i, (at, actor, event, subject) in enumerate(db.execute(
                "SELECT at,actor,event,subject FROM console_audit LIMIT 201")):
            if not (i < 200 and integer(at) and event in EVENTS and matches(subject, NAME)
                    and (matches(actor, NAME) or actor in ("@terminal", "@unknown"))):
                raise ValueError("Invalid access history")


def derive(password, salt):
    return Argon2id(salt=salt, length=32, iterations=2, lanes=1,
                    memory_cost=19456).derive(password.encode())


class Accounts:
    def __init__(self, mesh):
        self.mesh = mesh
        if mesh.registry:
            self.db = mesh.registry.connection
        else:
            self.db = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
            validate_accounts(self.db, {}, 0, True)
        self.sessions = {}
        self.attempts = deque()
        self.work = threading.BoundedSemaphore(2)

    def close(self):
        self.sessions.clear()
        if not self.mesh.registry:
            self.db.close()

    def record(self, actor, event, subject):
        self.db.execute("INSERT INTO console_audit(at,actor,event,subject) VALUES(?,?,?,?)",
                        (int(self.mesh.clock()), actor, event, subject))
        self.db.execute("DELETE FROM console_audit WHERE serial <= (SELECT max(serial)-200 FROM console_audit)")

    def expire(self):
        now = self.mesh.clock()
        for key, (name, _, idle, cap) in list(self.sessions.items()):
            if now >= min(idle, cap):
                del self.sessions[key]
                self.record(name, "expired", name)

    def role(self, key):
        self.expire()
        if key in self.sessions:
            return self.sessions[key][1]

    def interact(self, key, logout):
        with self.mesh.lock:
            check(self.role(key), "access_denied", 403)
            name, role, _, cap = self.sessions[key]
            if logout:
                del self.sessions[key]
                self.record(name, "logout", name)
            else:
                self.sessions[key] = (name, role, self.mesh.clock()+900, cap)
            return {"ok": True}

    def drop(self, name):
        for key, session in list(self.sessions.items()):
            if session[0] == name:
                del self.sessions[key]

    def password(self, data, salt):
        value = data["password"]
        check(isinstance(value, str) and 12 <= len(value) <= 128 and value.strip()
              and not any(0xd800 <= ord(c) <= 0xdfff for c in value), "invalid_password")
        check(self.work.acquire(False), "busy", 429)
        try:
            return derive(value, salt)
        finally:
            self.work.release()

    def login(self, data):
        check(type(data) is dict and set(data) == {"name", "password"}
              and matches(data["name"], NAME), "invalid_login")
        name = data["name"]
        with self.mesh.lock:
            now = self.mesh.clock()
            while self.attempts and self.attempts[0][0] <= now-60:
                self.attempts.popleft()
            check(len(self.attempts) < 30 and sum(n == name for _, n in self.attempts) < 5,
                  "retry_later", 429)
            self.attempts.append((now, name))
            query = "SELECT role,enabled,salt,digest FROM console_users WHERE name=?"
            row = self.db.execute(query, (name,)).fetchone()
        digest = self.password(data, row[2] if row else secrets.token_bytes(16))
        with self.mesh.lock:
            if not (row and hmac.compare_digest(digest, row[3]) and row[1]
                    and self.db.execute(query, (name,)).fetchone() == row):
                self.record("@unknown", "denied", name)
                check(False, "access_denied", 403)
            self.expire()
            self.record(name, "login", name)
            self.drop(name)
            token, now = secrets.token_hex(32), self.mesh.clock()
            self.sessions[token] = (name, row[0], now+900, now+28800)
            return {"token": token, "name": name, "role": row[0]}

    def manage(self, data, key, authorize):
        with self.mesh.lock:
            authorize(key)
        if data is not None:
            check(type(data) is dict and matches(data.get("name"), NAME), "invalid_operator")
            name, action = data["name"], data.get("action")
            if action == "create":
                check(set(data) == {"action","name","password","role"} and data["role"] in ROLES,
                      "invalid_operator")
                salt = secrets.token_bytes(16)
                digest = self.password(data, salt)
            else:
                check(set(data) == {"action","name"} and action in ("enable","disable","revoke"),
                      "invalid_operator")
        with self.mesh.lock:
            authorize(key)
            actor = self.sessions[key][0] if key in self.sessions else "@terminal"
            if data is not None:
                check(actor != name, "self_change", 409)
                exists = self.db.execute("SELECT 1 FROM console_users WHERE name=?", (name,)).fetchone()
                self.db.execute("BEGIN IMMEDIATE")
                try:
                    if action == "create":
                        check(not exists and self.db.execute("SELECT count(*) FROM console_users").fetchone()[0] < 64,
                              "unavailable_operator", 409)
                        self.db.execute("INSERT INTO console_users VALUES(?,?,1,?,?)",
                                        (name, data["role"], salt, digest))
                    else:
                        check(exists, "unknown_operator", 404)
                        if action != "revoke":
                            self.db.execute("UPDATE console_users SET enabled=? WHERE name=?", (action=="enable",name))
                    self.record(actor, action+"d", name)
                    self.db.commit()
                except BaseException:
                    self.db.rollback()
                    raise
                if action in ("disable", "revoke"):
                    self.drop(name)
            self.expire()
            active = {s[0] for s in self.sessions.values()}
            return {"actor":actor,
                    "users":[dict(name=n, role=r, enabled=bool(e), active=n in active)
                             for n,r,e in self.db.execute("SELECT name,role,enabled FROM console_users ORDER BY name")],
                    "events":[dict(at=t, actor=a, event=e, subject=s) for t,a,e,s in self.db.execute(
                        "SELECT at,actor,event,subject FROM console_audit ORDER BY serial DESC LIMIT 200")]}

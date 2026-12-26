"""Local operator identities. Only account records and bounded access history persist."""
from collections import deque
from dataclasses import dataclass
import hashlib
import hmac
import secrets
import sqlite3
import threading

import pyotp
from . import cases, mfa
from .audit import POLICY_TABLES, policy

from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from .protocol import check, matches, integer

ROLES = ("admin", "analyst", "viewer")
NAME = r"[a-z][a-z0-9._-]{2,31}"
EVENTS = ("created", "enabled", "disabled", "revoked", "login", "denied", "logout", "expired",
          "recovery_issued", "recovery_cancelled", "recovery_denied", "change_denied",
          "password_changed", "password_reset", "ended_session", "ended_others",
          "mfa_enabled", "mfa_disabled", "mfa_renewed", "mfa_denied", "backup_used",
          "alert_settings", "case_opened", "case_assigned", "case_resolved")
TABLES = {
    **POLICY_TABLES,
    "console_users": """CREATE TABLE console_users (
        name TEXT PRIMARY KEY, role TEXT NOT NULL, enabled INTEGER NOT NULL,
        salt BLOB NOT NULL, digest BLOB NOT NULL)""",
    "console_factors": """CREATE TABLE console_factors (
        name TEXT PRIMARY KEY REFERENCES console_users(name), sealed BLOB NOT NULL,
        last_step INTEGER NOT NULL, backups BLOB NOT NULL)""",
    "console_audit": """CREATE TABLE console_audit (
        serial INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
        event TEXT NOT NULL, subject TEXT NOT NULL)"""
}


def validate_accounts(db, tables, version, migrate):
    for name, sql in TABLES.items():
        if name not in tables:
            if version >= (5 if name in POLICY_TABLES else 4 if name == "console_factors" else 3):
                raise ValueError("Missing account table")
            if migrate:
                db.execute(sql)
    users = set()
    if "console_users" in tables:
        for i, (name, role, enabled, salt, digest) in enumerate(db.execute(
                "SELECT name,role,enabled,salt,digest FROM console_users LIMIT 65")):
            if not (i < 64 and matches(name, NAME) and role in ROLES and enabled in (0, 1)
                    and type(salt) is bytes and len(salt) == 16
                    and type(digest) is bytes and len(digest) == 32):
                raise ValueError("Invalid operator")
            users.add(name)
    if "console_factors" in tables:
        for i, (name, sealed, step, backups) in enumerate(db.execute(
                "SELECT name,sealed,last_step,backups FROM console_factors LIMIT 65")):
            if not (i < 64 and name in users and type(sealed) is bytes and len(sealed) == 60
                    and integer(step) and type(backups) is bytes and len(backups) <= 320
                    and len(backups) % 32 == 0):
                raise ValueError("Invalid authenticator record")
    if "console_cases" in tables or migrate:
        cases.load(db)
    limit = policy(db)["historyLimit"] if "console_policy" in tables or migrate else 200
    if "console_audit" in tables:
        for i, (at, actor, event, subject) in enumerate(db.execute(
                "SELECT at,actor,event,subject FROM console_audit LIMIT ?", (limit + 1,))):
            if not (i < limit and integer(at) and event in EVENTS and matches(subject, NAME)
                    and (matches(actor, NAME) or actor in ("@terminal", "@unknown"))):
                raise ValueError("Invalid access history")


def derive(password, salt):
    return Argon2id(salt=salt, length=32, iterations=2, lanes=1,
                    memory_cost=19456).derive(password.encode())


@dataclass
class Session:
    name: str
    role: str
    ref: str
    started: float
    active: float
    pending: tuple[str, float] | None = None

    @property
    def expires(self):
        return min(self.active + 900, self.started + 28800)


@dataclass
class Recovery:
    digest: bytes
    deadline: int
    failures: int = 0


class Accounts:
    def __init__(self, mesh, mfa_key_file=None):
        self.mesh = mesh
        if mesh.registry:
            self.db = mesh.registry.connection
        else:
            self.db = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
            validate_accounts(self.db, {}, 0, True)
        self.vault = mfa.Vault(self.db, mesh.registry is not None, mfa_key_file)
        self.factor_attempts = deque()
        self.sessions = {}
        self.recoveries = {}
        self.epoch = {}
        self.change_attempts = deque()
        self.reset_attempts = deque()
        self.attempts = deque()
        self.work = threading.BoundedSemaphore(2)

    def close(self):
        self.sessions.clear()
        self.recoveries.clear()
        if not self.mesh.registry:
            self.db.close()

    def record(self, actor, event, subject):
        self.db.execute("INSERT INTO console_audit(at,actor,event,subject) VALUES(?,?,?,?)",
                        (int(self.mesh.clock()), actor, event, subject))
        self.db.execute("""DELETE FROM console_audit WHERE serial < (
            SELECT serial FROM console_audit ORDER BY serial DESC LIMIT 1 OFFSET
            (SELECT COALESCE((SELECT retention FROM console_policy WHERE id=1),200)-1))""")

    def expire(self):
        now = self.mesh.clock()
        for key, session in list(self.sessions.items()):
            if session.pending and now >= session.pending[1]:
                session.pending = None
            if now >= session.expires:
                del self.sessions[key]
                self.record(session.name, "expired", session.name)
        for name, reset in list(self.recoveries.items()):
            if now >= reset.deadline:
                del self.recoveries[name]

    def role(self, key):
        self.expire()
        if key in self.sessions:
            return self.sessions[key].role

    def named(self, key):
        check(self.role(key), "access_denied", 403)
        return self.sessions[key]

    def interact(self, key, logout):
        with self.mesh.lock:
            session = self.named(key)
            if logout:
                del self.sessions[key]
                self.record(session.name, "logout", session.name)
            else:
                session.active = self.mesh.clock()
            return {"ok": True}

    def drop(self, name, keep=None):
        # Invalidate pending logins that started before this revocation.
        self.epoch[name] = self.epoch.get(name, 0) + 1
        for key, session in list(self.sessions.items()):
            if session.name == name and key != keep:
                del self.sessions[key]

    def limit(self, queue, name):
        now = self.mesh.clock()
        while queue and queue[0][0] <= now-60:
            queue.popleft()
        check(len(queue) < 30 and sum(n == name for _, n in queue) < 5, "retry_later", 429)
        queue.append((now, name))

    def password(self, data, salt):
        value = data["password"]
        check(isinstance(value, str) and 12 <= len(value) <= 128 and value.strip()
              and not any(0xd800 <= ord(c) <= 0xdfff for c in value), "invalid_password")
        check(self.work.acquire(False), "busy", 429)
        try:
            return derive(value, salt)
        finally:
            self.work.release()

    def credentials(self, name):
        return self.db.execute("SELECT role,enabled,salt,digest FROM console_users WHERE name=?",
                               (name,)).fetchone()

    def login(self, data):
        check(type(data) is dict and set(data) - {"keepOthers","code"} == {"name", "password"}
              and matches(data.get("code",""), r"[0-9a-f]{0,32}")
              and type(data.get("keepOthers",False)) is bool and matches(data["name"], NAME),
              "invalid_login")
        name = data["name"]
        with self.mesh.lock:
            self.limit(self.attempts, name)
            epoch = self.epoch.get(name, 0)
            row = self.credentials(name)
        digest = self.password(data, row[2] if row else secrets.token_bytes(16))
        with self.mesh.lock:
            if not (row and hmac.compare_digest(digest, row[3]) and row[1]
                    and self.credentials(name) == row and epoch == self.epoch.get(name, 0)):
                self.record("@unknown", "denied", name)
                check(False, "access_denied", 403)
            self.expire()
            if data.get("keepOthers"):
                check(sum(s.name == name for s in self.sessions.values()) < 4, "session_limit", 409)
            factor = self.factor_row(name)
            if factor:
                code = data.get("code")
                check(code, "factor_required", 401)
                step, backups = self.prove(name, factor, code)
                if step is None and backups is None:
                    self.record("@unknown", "mfa_denied", name)
                    check(False, "access_denied", 403)
                self.db.execute("BEGIN IMMEDIATE")
                try:
                    if backups is not None:
                        self.db.execute("UPDATE console_factors SET backups=? WHERE name=?", (backups, name))
                        self.record(name, "backup_used", name)
                    else:
                        self.db.execute("UPDATE console_factors SET last_step=? WHERE name=?", (step, name))
                    self.record(name, "login", name)
                    self.db.commit()
                except BaseException:
                    self.db.rollback()
                    raise
            else:
                self.record(name, "login", name)
            if not data.get("keepOthers"):
                self.drop(name)
            token, now = secrets.token_hex(32), self.mesh.clock()
            self.sessions[token] = Session(name, row[0], secrets.token_hex(12), now, now)
            return {"token":token, "name":name, "role":row[0]}

    def security(self, key, data=None):
        with self.mesh.lock:
            owner = self.named(key)
            name = owner.name
            if data is not None:
                check(type(data) is dict and set(data) == {"end"} and
                      (data["end"] == "others" or matches(data["end"],r"[a-f0-9]{24}")),
                      "invalid_session")
                if data["end"] == "others":
                    self.record(name, "ended_others", name)
                    self.drop(name, keep=key)
                else:
                    target = next((k for k,s in self.sessions.items()
                                   if s.name == name and s.ref == data["end"] and k != key), None)
                    check(target, "session_changed", 409)
                    self.record(name, "ended_session", name)
                    del self.sessions[target]
            sessions = [dict(id=s.ref, current=k == key, started=int(s.started),
                             lastActive=int(s.active), expires=int(s.expires))
                        for k,s in self.sessions.items() if s.name == name]
            history = self.db.execute("""SELECT at,event FROM console_audit
                WHERE subject=? ORDER BY serial DESC LIMIT 30""",(name,)).fetchall()
            factor = self.factor_row(name)
            return {"name":name, "role":owner.role, "sessions":sessions,
                    "mfa":{"enabled":bool(factor), "available":self.vault.available,
                           "remaining":len(factor[2]) // 32 if factor else 0},
                    "events":[{"at":at,"event":event} for at,event in history]}

    def factor_row(self, name):
        return self.db.execute("SELECT sealed,last_step,backups FROM console_factors WHERE name=?",
                               (name,)).fetchone()

    def prove(self, name, factor, code):
        sealed, last, backups = factor
        step = mfa.verify_step(self.vault.open(name, sealed), code, self.mesh.clock(), last)
        return step, mfa.consume_backup(backups, code)

    def factor(self, key, data):
        fields = {"begin":{"password"}, "confirm":{"code"}, "cancel":set(),
                  "renew":{"password","code"}, "disable":{"password","code"}}
        action = data.get("action") if type(data) is dict else None
        check(isinstance(action, str) and action in fields and set(data) == fields[action] | {"action"}
              and matches(data.get("code",""), r"[0-9a-f]{0,32}"), "invalid_factor")
        with self.mesh.lock:
            session = self.named(key)
            name = session.name
            if action == "cancel":
                session.pending = None
                return {"ok": True}
            self.limit(self.factor_attempts, name)
            row = self.credentials(name)
            epoch = self.epoch.get(name, 0)
        # Password hashing runs off the registry lock. Bind the result to this exact session.
        digest = self.password(data, row[2]) if "password" in data else None
        with self.mesh.lock:
            check(self.named(key) is session and epoch == self.epoch.get(name, 0)
                  and row == self.credentials(name), "account_changed", 409)
            if digest is not None and not hmac.compare_digest(digest, row[3]):
                self.record(name, "mfa_denied", name)
                check(False, "invalid_factor")
            factor = self.factor_row(name)
            check(bool(factor) == (action in ("renew","disable")), "factor_changed", 409)
            if action in ("begin", "confirm"):
                if action == "confirm":
                    check(session.pending, "setup_expired", 409)
                try:
                    self.vault.prepare(create=True)
                except ValueError:
                    check(False, "factor_key_unavailable", 503)
            if action == "begin":
                secret = pyotp.random_base32()
                session.pending = (secret, self.mesh.clock() + 300)
                return mfa.enrollment(name, secret)
            used_backup = False
            if action == "confirm":
                secret = session.pending[0]
                step = mfa.verify_step(secret, data["code"], self.mesh.clock(), -1)
            else:
                step, remaining = self.prove(name, factor, data["code"])
                used_backup = action == "disable" and remaining is not None
            if step is None and not used_backup:
                self.record(name, "mfa_denied", name)
                check(False, "invalid_factor")
            codes = []
            self.db.execute("BEGIN IMMEDIATE")
            try:
                if action == "disable":
                    self.db.execute("DELETE FROM console_factors WHERE name=?", (name,))
                    if used_backup:
                        self.record(name, "backup_used", name)
                    event = "mfa_disabled"
                else:
                    codes, backups = mfa.new_backups()
                    if action == "confirm":
                        self.db.execute("INSERT INTO console_factors VALUES(?,?,?,?)",
                                        (name, self.vault.seal(name, secret), step, backups))
                        event = "mfa_enabled"
                    else:
                        self.db.execute("UPDATE console_factors SET last_step=?,backups=? WHERE name=?",
                                        (step, backups, name))
                        event = "mfa_renewed"
                self.record(name, event, name)
                self.db.commit()
            except BaseException:
                self.db.rollback()
                raise
            session.pending = None
            self.drop(name, keep=key)
            self.recoveries.pop(name, None)
            return {"codes":codes, "security":self.security(key)}

    def recovery(self, data):
        """Called only with the terminal capability. Never persist the raw code."""
        check(type(data) is dict and set(data) == {"name","action"}
              and matches(data["name"], NAME) and data["action"] in ("issue","cancel"),
              "invalid_recovery")
        name = data["name"]
        with self.mesh.lock:
            self.expire()
            row = self.credentials(name)
            check(row and row[1], "account_unavailable", 409)
            if data["action"] == "cancel":
                self.record("@terminal","recovery_cancelled",name)
                self.recoveries.pop(name, None)
                return {"name":name,"code":None,"expires":None}
            code = secrets.token_hex(32)
            deadline = int(self.mesh.clock()) + 600
            self.record("@terminal","recovery_issued",name)
            self.recoveries[name] = Recovery(hashlib.sha256(code.encode()).digest(), deadline)
            return {"name":name,"code":code,"expires":deadline}

    def rotate(self, data, key=None):
        """Require the current password or a one-time recovery grant. Never sign in implicitly."""
        recovery = key is None
        fields = {"name","code","password"} if recovery else {"current","password"}
        check(type(data) is dict and set(data) == fields, "invalid_change")
        with self.mesh.lock:
            self.expire()
            if recovery:
                name = data["name"]
                check(matches(name,NAME) and matches(data["code"],r"[0-9a-f]{64}"),"invalid_recovery")
                self.limit(self.reset_attempts, name)
                grant = self.recoveries.get(name)
                supplied = hashlib.sha256(data["code"].encode()).digest()
                if not grant or not hmac.compare_digest(grant.digest, supplied):
                    if grant:
                        grant.failures += 1
                        if grant.failures >= 5:
                            del self.recoveries[name]
                    self.record("@unknown","recovery_denied",name)
                    check(False,"invalid_recovery",400)
            else:
                name = self.named(key).name
                self.limit(self.change_attempts, name)
            row = self.credentials(name)
            check(row and row[1],"access_denied",403)

        # Both operations are deliberately off the shared registry lock.
        if not recovery:
            old = self.password({"password":data["current"]}, row[2])
            if not hmac.compare_digest(old, row[3]):
                with self.mesh.lock:
                    self.record(name,"change_denied",name)
                check(False,"invalid_current",400)
            check(data["current"] != data["password"],"password_unchanged")
        else:
            check(not hmac.compare_digest(self.password(data,row[2]),row[3]),"password_unchanged")
        salt = secrets.token_bytes(16)
        digest = self.password(data, salt)

        with self.mesh.lock:
            self.expire()
            if recovery:
                check(self.recoveries.get(name) is grant,"invalid_recovery",400)
            else:
                self.named(key)
            check(self.credentials(name) == row,"account_changed",409)
            self.db.execute("BEGIN IMMEDIATE")
            try:
                update = self.db.execute("""UPDATE console_users SET salt=?,digest=?
                    WHERE name=? AND enabled=1 AND digest=?""",(salt,digest,name,row[3]))
                check(update.rowcount == 1, "account_changed",409)
                self.record(name,"password_reset" if recovery else "password_changed", name)
                self.db.commit()
            except BaseException:
                self.db.rollback()
                raise
            self.drop(name)
            self.recoveries.pop(name,None)
            self.attempts = deque((t,n) for t,n in self.attempts if n != name)
            return {"ok":True}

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
            actor = self.sessions[key].name if key in self.sessions else "@terminal"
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
                    self.recoveries.pop(name,None)
            self.expire()
            active = [s.name for s in self.sessions.values()]
            return {"actor":actor,
                    "users":[dict(name=n, role=r, enabled=bool(e), active=n in active, sessions=active.count(n))
                             for n,r,e in self.db.execute("SELECT name,role,enabled FROM console_users ORDER BY name")],
                    "events":[dict(at=t, actor=a, event=e, subject=s) for t,a,e,s in self.db.execute(
                        "SELECT at,actor,event,subject FROM console_audit ORDER BY serial DESC LIMIT 200")]}

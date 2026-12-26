"""Local, bounded incident register. Call under the mesh lock."""
import hmac
import json
import secrets
import sqlite3

from .protocol import check, integer, matches, ProtocolError, StorageUnavailable, unique_json

DOM_CODES = frozenset(f"IM-{i:03}" for i in range(1, 11))
TRANSITIONS = {"open": ("investigating",), "investigating": ("resolved",), "resolved": ("open",)}
LIMIT = 128
HISTORY = 16


class Incidents:
    def __init__(self, registry):
        self.db = registry.connection if registry else None
        self.pending = None
        self.rows = registry.incident_rows if registry else {}

    @classmethod
    def load(cls, db):
        rows = {}
        for key, raw in db.execute(
                "SELECT id,data FROM console_incidents ORDER BY serial LIMIT ?", (LIMIT + 1,)):
            if type(raw) is not str or len(raw)>8192:
                raise ValueError("Invalid stored incident size")
            try:
                row = unique_json(raw.encode())
            except ProtocolError as exc:
                raise ValueError("Invalid stored incident JSON") from exc
            if len(rows) >= LIMIT or key in rows or not cls._valid(row, key):
                raise ValueError("Invalid local incident register")
            rows[key] = row
        return rows

    @staticmethod
    def _priority_valid(value):
        return (type(value) is dict and set(value) == {"label","at","role","version"}
                and value["label"] in ("urgent","routine","clear")
                and integer(value["at"]) and value["role"] in ("admin","analyst")
                and integer(value["version"]) and value["version"] > 0)

    @staticmethod
    def _valid(row, key):
        return (type(row) is dict and set(row) - {"priority"} == {"id","codes","created","revision","status","history"}
                and ("priority" not in row or Incidents._priority_valid(row["priority"]))
                and row["id"] == key and matches(key, r"[a-f0-9]{16}")
                and integer(row["created"]) and integer(row["revision"]) and row["revision"] > 0
                and type(row["codes"]) is list and 1 <= len(row["codes"]) <= 10
                and all(type(x) is str and x in DOM_CODES for x in row["codes"])
                and row["codes"] == sorted(set(row["codes"]))
                and type(row["history"]) is list and len(row["history"]) == min(row["revision"], HISTORY)
                and all(type(e) is dict and set(e) == {"at","status","role"} and integer(e["at"])
                        and e["status"] in tuple(TRANSITIONS) and e["role"] in ("browser","admin","analyst")
                        for e in row["history"]) and row["history"][-1]["status"] == row["status"])

    def pair(self, now):
        check(len(self.rows) < LIMIT or any(r["status"] == "resolved" for r in self.rows.values()),
              "incident_capacity", 409)
        self.pending = (secrets.token_hex(16), now + 120)
        return {"code":self.pending[0], "expires":self.pending[1]}

    def redeem(self, data, now):
        check(type(data) is dict and set(data) == {"code"} and matches(data["code"], r"[a-f0-9]{32}")
              and self.pending and now < self.pending[1]
              and hmac.compare_digest(self.pending[0], data["code"]), "invalid_pairing", 403)
        deadline = self.pending[1]
        self.pending = None
        return deadline

    def _commit(self, row, remove=None):
        key = row["id"]
        check(self._valid(row, key), "invalid_incident")
        if self.db is not None:
            try:
                self.db.execute("BEGIN IMMEDIATE")
                if remove:
                    self.db.execute("DELETE FROM console_incidents WHERE id=?", (remove,))
                self.db.execute("""INSERT INTO console_incidents(id,data) VALUES (?,?)
                    ON CONFLICT(id) DO UPDATE SET data=excluded.data""", (key, json.dumps(row)))
                self.db.commit()
            except (sqlite3.Error, StorageUnavailable):
                self.db.rollback()
                raise ProtocolError("incident_write_failed", 503) from None
        if remove:
            del self.rows[remove]
        self.rows[key] = row

    def receive(self, data, now):
        check(type(data) is dict and set(data) == {"authorized","codes"} and data["authorized"] is True,
              "authorization_required")
        codes = data["codes"]
        check(type(codes) is list and 1 <= len(codes) <= 10
              and all(type(x) is str and x in DOM_CODES for x in codes)
              and len(set(codes)) == len(codes), "invalid_indicators")
        remove = None
        if len(self.rows) >= LIMIT:
            remove = next((k for k,v in self.rows.items() if v["status"] == "resolved"), None)
            check(remove, "incident_capacity", 409)
        key = secrets.token_hex(8)
        check(key not in self.rows, "incident_collision", 409)
        self._commit(dict(id=key, codes=sorted(codes), created=now, revision=1, status="open",
                          history=[dict(at=now, status="open", role="browser")]), remove)
        return key

    def update(self, data, now, role):
        check(type(data) is dict and set(data) == {"id","revision","status"}
              and matches(data["id"],r"[a-f0-9]{16}") and integer(data["revision"])
              and data["status"] in tuple(TRANSITIONS), "invalid_transition")
        old = self.rows.get(data["id"])
        check(old and old["revision"] == data["revision"], "incident_changed", 409)
        check(data["status"] in TRANSITIONS[old["status"]], "invalid_transition")
        step = dict(at=now, status=data["status"], role=role)
        self._commit(old | dict(revision=old["revision"]+1,status=step["status"],
                                history=(old["history"] + [step])[-HISTORY:]))

    def label(self, data, now, role):
        check(type(data) is dict and set(data) == {"id","revision","version","label"}
              and matches(data["id"], r"[a-f0-9]{16}") and integer(data["revision"])
              and integer(data["version"]) and data["label"] in ("urgent","routine","clear"),
              "invalid_priority")
        row = self.rows.get(data["id"])
        check(row and row["revision"] == data["revision"]
              and row.get("priority", {}).get("version", 0) == data["version"],
              "incident_changed", 409)
        priority = dict(label=data["label"], role=role, at=now, version=data["version"]+1)
        self._commit(row | {"priority":priority})

    def snapshot(self, now):
        # Rows are replaced, never mutated. No pairing secrets enter snapshots.
        if self.pending and now >= self.pending[1]:
            self.pending = None
        return {"incidents":list(reversed(self.rows.values())),
                "pairUntil":self.pending[1] if self.pending else None}

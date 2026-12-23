"""Bounded, opt-in local usefulness labels; never store audit or page data."""
import json
import re
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
import os

MAX_BYTES = 131072
MAX_DAYS = 30
BASES = {"synthetic-lab", "owner-labelled"}
# Keep in parity with the browser's audit catalog (tested).
FINDING_IDS = frozenset(
    [f"IM-{i:03}" for i in range(1, 11)]
    + [f"IM-H{i:03}" for i in range(1, 11)]
    + [f"IM-C{i:03}" for i in range(1, 5)]
    + [f"IM-T{i:03}" for i in range(1, 4)]
)


def exact(value, keys):
    return type(value) is dict and set(value) == set(keys)


def validate_feedback(data):
    if (not exact(data, ("schemaVersion", "basis", "cases"))
            or type(data["schemaVersion"]) is not int or data["schemaVersion"] != 1
            or type(data["basis"]) is not str or data["basis"] not in BASES
            or type(data["cases"]) is not list or not 1 <= len(data["cases"]) <= 128):
        raise ValueError("Invalid feedback dataset")
    seen = set()
    for case in data["cases"]:
        if (not exact(case, ("caseId", "labels")) or type(case["caseId"]) is not str
                or not re.fullmatch(r"C-[0-9]{3,6}", case["caseId"])
                or case["caseId"] in seen or type(case["labels"]) is not list
                or not 1 <= len(case["labels"]) <= 27):
            raise ValueError("Invalid feedback case")
        seen.add(case["caseId"])
        ids = set()
        for label in case["labels"]:
            if (not exact(label, ("findingId", "useful"))
                    or type(label["findingId"]) is not str
                    or label["findingId"] not in FINDING_IDS or label["findingId"] in ids
                    or type(label["useful"]) is not bool):
                raise ValueError("Invalid feedback label")
            ids.add(label["findingId"])
    return data


class FeedbackStore:
    """One explicitly replaceable dataset, no identity linkage or auto-learning."""

    def __init__(self, path, *, clock=time.time):
        self.path = Path(path).expanduser()
        self.clock = clock

    @contextmanager
    def _transaction(self):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        # Explicit private mode for newly created databases. Local filesystem
        # permissions remain a responsibility of the operator on non-POSIX OSes.
        if os.name == "posix":
            fd = os.open(self.path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
            os.close(fd)
            os.chmod(self.path, 0o600)
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS feedback_snapshot (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                dataset TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            )""")
            yield db

    @staticmethod
    def _purge(db, now):
        db.execute("DELETE FROM feedback_snapshot WHERE expires_at <= ?", (now,))

    def save(self, data, days, *, authorized=False):
        if authorized is not True:
            raise PermissionError("Explicit authorization required")
        if type(days) is not int or not 1 <= days <= MAX_DAYS:
            raise ValueError("Invalid retention")
        encoded = json.dumps(validate_feedback(data), separators=(",", ":"), allow_nan=False)
        if len(encoded.encode("utf-8")) > MAX_BYTES:
            raise ValueError("Feedback too large")
        with self._transaction() as db:
            expires = int(self.clock()) + days * 86400
            db.execute("INSERT OR REPLACE INTO feedback_snapshot VALUES (1, ?, ?)", (encoded, expires))
        return {"dataset": json.loads(encoded), "expiresAt": expires}

    def load(self, *, authorized=False):
        if authorized is not True:
            raise PermissionError("Explicit authorization required")
        if not self.path.exists():
            return {"dataset": None, "expiresAt": None}
        with self._transaction() as db:
            self._purge(db, int(self.clock()))
            row = db.execute("SELECT dataset, expires_at FROM feedback_snapshot WHERE singleton=1").fetchone()
            if not row:
                return {"dataset": None, "expiresAt": None}
            return {"dataset": validate_feedback(json.loads(row[0])), "expiresAt": row[1]}

    def clear(self, *, authorized=False):
        if authorized is not True:
            raise PermissionError("Explicit authorization required")
        if self.path.exists():
            with self._transaction() as db:
                db.execute("DELETE FROM feedback_snapshot")
        return {"dataset": None, "expiresAt": None}

    def purge_expired(self):
        if self.path.exists():
            with self._transaction() as db:
                self._purge(db, int(self.clock()))

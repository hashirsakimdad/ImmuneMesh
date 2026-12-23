"""Persistent usefulness feedback lifecycle and schema parity."""
import copy
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest

from mesh.feedback_store import FeedbackStore


def labels():
    return {"schemaVersion": 1, "basis": "synthetic-lab", "cases": [
        {"caseId": f"C-{i}", "labels": [
            {"findingId": "IM-002", "useful": False},
            {"findingId": "IM-003", "useful": True}]} for i in range(100, 104)]}


class FeedbackStoreTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "feedback.sqlite3"
        self.now = 1700000000
        self.store = FeedbackStore(self.path, clock=lambda: self.now)

    def test_authorization_and_no_implicit_creation(self):
        for fn, args in [(self.store.load, ()), (self.store.save, (labels(), 7)),
                         (self.store.clear, ())]:
            with self.assertRaises(PermissionError):
                fn(*args)
        self.assertIsNone(self.store.load(authorized=True)["dataset"])
        self.assertFalse(self.path.exists())

    def test_restart_roundtrip_and_file_mode(self):
        data = labels()
        saved = self.store.save(data, 7, authorized=True)
        restored = FeedbackStore(self.path, clock=lambda: self.now).load(authorized=True)
        self.assertEqual(saved, restored)
        self.assertEqual(restored["dataset"], data)
        self.assertEqual(restored["expiresAt"], self.now + 7 * 86400)
        if os.name == "posix":
            self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        with sqlite3.connect(self.path) as db:
            columns = [c[1] for c in db.execute("PRAGMA table_info(feedback_snapshot)")]
        self.assertEqual(columns, ["singleton", "dataset", "expires_at"])

    def test_exact_expiry_and_periodic_cleanup(self):
        self.store.save(labels(), 1, authorized=True)
        self.now += 86399
        self.assertIsNotNone(self.store.load(authorized=True)["dataset"])
        self.now += 1
        self.store.purge_expired()
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM feedback_snapshot").fetchone()[0], 0)
        self.assertIsNone(self.store.load(authorized=True)["dataset"])

    def test_load_purges_after_offline_expiry(self):
        self.store.save(labels(), 1, authorized=True)
        self.now += 86401
        self.assertIsNone(FeedbackStore(self.path, clock=lambda: self.now).load(authorized=True)["dataset"])
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM feedback_snapshot").fetchone()[0], 0)

    def test_clear_is_idempotent_and_survives_restart(self):
        self.store.save(labels(), 30, authorized=True)
        for _ in range(2):
            self.assertIsNone(self.store.clear(authorized=True)["dataset"])
        self.assertIsNone(FeedbackStore(self.path, clock=lambda: self.now).load(authorized=True)["dataset"])

    def test_replacement_and_retention_are_explicit(self):
        self.store.save(labels(), 1, authorized=True)
        self.now += 42
        updated = labels()
        updated["basis"] = "owner-labelled"
        updated["cases"] = updated["cases"][:1]
        self.store.save(updated, 30, authorized=True)
        self.assertEqual(self.store.load(authorized=True), {"dataset": updated, "expiresAt": self.now + 30*86400})

    def test_invalid_inputs_do_not_replace_valid_memory(self):
        saved = self.store.save(labels(), 7, authorized=True)
        for days in [True, 0, 31, "7", 1.5]:
            with self.subTest(days=days), self.assertRaises(ValueError):
                self.store.save(labels(), days, authorized=True)
        mutations = [
            lambda d: d.update(url="https://private.test"),
            lambda d: d.update(schemaVersion=True),
            lambda d: d.update(basis=[]),
            lambda d: d["cases"].append(d["cases"][0]),
            lambda d: d["cases"][0].update(caseId="private"),
            lambda d: d["cases"][0].update(caseId="C-100\n"),
            lambda d: d["cases"][0]["labels"].append(d["cases"][0]["labels"][0]),
            lambda d: d["cases"][0]["labels"][0].update(findingId="IM-999"),
            lambda d: d["cases"][0]["labels"][0].update(useful=1),
            lambda d: d["cases"][0]["labels"][0].update(comment="private"),
            lambda d: d.update(cases=[]),
            lambda d: d.update(cases=[{"caseId": f"C-{i}", "labels": d["cases"][0]["labels"]} for i in range(100,229)]),
        ]
        for mutate in mutations:
            invalid = copy.deepcopy(labels())
            mutate(invalid)
            with self.assertRaises(ValueError):
                self.store.save(invalid, 7, authorized=True)
            self.assertEqual(self.store.load(authorized=True), saved)


"""Offline registry recovery and versioned migration using disposable files."""
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from mesh.maintenance import copy_registry, verify
from mesh.registry import AGENTS_SQL, SCHEMA_VERSION
from mesh.server import Mesh


class RegistryRecovery(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.source = self.root / 'old registry.sqlite3'
        self.copy = self.root / 'backup.sqlite3'
        self.new = self.root / 'restored.sqlite3'
        self.now = 1800000000

    def mesh(self, path):
        return Mesh(lambda:self.now,path)

    def legacy(self, with_incidents=True):
        with closing(self.mesh(self.source)) as mesh:
            first=mesh.seed_demo()
            mesh.revoke(first['agents'][0]['agentId'])
            if with_incidents:
                key=mesh.incidents.receive({'authorized':True,'codes':['IM-003']},self.now)
                mesh.incidents.update({'id':key,'revision':1,'status':'investigating'},self.now,'analyst')
            before=mesh.snapshot()
        with closing(sqlite3.connect(self.source)) as db:
            if not with_incidents:
                db.execute('DROP TABLE console_incidents')
            db.execute('PRAGMA user_version=1')
            db.commit()
        return before

    def test_backup_preserves_v1_and_restore_upgrades_without_mutating_source(self):
        before=self.legacy()
        content=self.source.read_bytes()
        self.assertEqual(copy_registry(self.source,self.copy),dict(schema=1,agents=3,incidents=1))
        backup=self.copy.read_bytes()
        self.assertEqual(copy_registry(self.copy,self.new,upgrade=True),
                         dict(schema=SCHEMA_VERSION,agents=3,incidents=1))
        self.assertEqual(self.source.read_bytes(),content)
        self.assertEqual(self.copy.read_bytes(),backup)
        if os.name=='posix':
            self.assertEqual(self.new.stat().st_mode & 0o077,0)
        with closing(self.mesh(self.new)) as mesh:
            after=mesh.snapshot()
            self.assertEqual(after['incidents'],before['incidents'])
            self.assertEqual(after['revokedAgents'],1)
            self.assertNotEqual(after['meshId'],before['meshId'])
            self.assertFalse(after['events'])
            self.assertEqual(after['activePublishingAgents'],0)

    def test_old_registry_without_incident_table_migrates_idempotently(self):
        self.legacy(False)
        self.assertEqual(verify(self.source)['schema'],1)
        for _ in range(2):
            with closing(self.mesh(self.source)) as mesh:
                self.assertEqual(len(mesh.agents),3)
                self.assertEqual(mesh.incidents.rows,{})
            self.assertEqual(verify(self.source)['schema'],SCHEMA_VERSION)

    def test_bad_legacy_agent_rolls_back_new_table_and_version(self):
        with closing(sqlite3.connect(self.source)) as db:
            db.execute(AGENTS_SQL)
            db.execute("INSERT INTO agents VALUES('bad',zeroblob(32),1,0,0,0,0,0)")
            db.execute("PRAGMA user_version=1")
            db.commit()
        with self.assertRaises(ValueError):
            self.mesh(self.source)
        with closing(sqlite3.connect(self.source)) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0],1)
            self.assertEqual(db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(),
                             [('agents',)])

    def test_malformed_history_rejected_before_schema_commit(self):
        self.legacy()
        with closing(sqlite3.connect(self.source)) as db:
            db.execute("UPDATE console_incidents SET data='{}'")
            db.commit()
        with self.assertRaises(ValueError):
            copy_registry(self.source,self.new,upgrade=True)
        with self.assertRaises(ValueError):
            self.mesh(self.source)
        with closing(sqlite3.connect(self.source)) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0],1)
        self.assertFalse(self.new.exists())

    def test_refuses_to_overwrite_or_follow_an_existing_destination(self):
        self.legacy()
        self.copy.write_text("Existing file")
        for target in (self.source,self.copy):
            with self.assertRaises(FileExistsError):
                copy_registry(self.source,target)
        self.assertEqual(self.copy.read_text(),"Existing file")
        Path(str(self.new)+'-wal').touch()
        with self.assertRaises(FileExistsError):
            copy_registry(self.source,self.new)

    def test_missing_unknown_and_corrupt_input_never_produce_output(self):
        with self.assertRaises(FileNotFoundError):
            copy_registry(self.source,self.new)
        self.assertFalse(self.source.exists())
        with closing(sqlite3.connect(self.source)) as db:
            db.execute('PRAGMA user_version=99')
        with self.assertRaises(ValueError):
            copy_registry(self.source,self.new)
        self.source.write_bytes(b'not a database')
        with self.assertRaises(sqlite3.DatabaseError):
            copy_registry(self.source,self.new)
        self.assertFalse(self.new.exists())

    def test_busy_database_and_interrupted_publish_are_safe(self):
        with closing(self.mesh(self.source)):
            with self.assertRaises(sqlite3.OperationalError):
                copy_registry(self.source,self.new)
        with patch('mesh.maintenance.os.link',side_effect=OSError('simulated write failure')):
            with self.assertRaises(OSError):
                copy_registry(self.source,self.new)
        self.assertEqual(list(self.root.iterdir()),[self.source])

    def test_missing_table_in_v2_is_not_silently_recreated(self):
        self.legacy(False)
        with closing(sqlite3.connect(self.source)) as db:
            db.execute('PRAGMA user_version=2')
        with self.assertRaises(ValueError):
            self.mesh(self.source)

    def test_schema_two_migration_preserves_incidents_and_requires_valid_operator_tables(self):
        before = self.legacy()
        with closing(sqlite3.connect(self.source)) as db:
            db.execute("DROP TABLE console_users")
            db.execute("DROP TABLE console_audit")
            db.execute("PRAGMA user_version=2")
        self.assertEqual(verify(self.source)["schema"],2)
        with closing(self.mesh(self.source)) as mesh:
            self.assertEqual(mesh.snapshot()["incidents"],before["incidents"])
        self.assertEqual(verify(self.source)["schema"],SCHEMA_VERSION)
        with closing(sqlite3.connect(self.source)) as db:
            db.execute("INSERT INTO console_users VALUES('alex','owner',1,zeroblob(16),zeroblob(32))")
            db.commit()
        with self.assertRaises(ValueError):
            verify(self.source)
        with closing(sqlite3.connect(self.source)) as db:
            db.execute("DROP TABLE console_users")
        with self.assertRaises(ValueError):
            self.mesh(self.source)

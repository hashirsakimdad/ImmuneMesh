import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from mesh.preflight import run, configuration, dependencies
from mesh.registry import Registry


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.db=self.root/"db.sqlite3"
        self.key=self.root/"mfa.key"
        self.env=dict(IMMUNEMESH_DB=str(self.db),IMMUNEMESH_MFA_KEY_FILE=str(self.key))

    def test_checks_without_creating_private_state(self):
        self.assertEqual(run(self.env)["registry"],"new")
        self.assertFalse(list(self.root.iterdir()))
        Registry(self.db,64).close()
        before=self.db.read_bytes()
        self.assertEqual(run(self.env)["registry"],"current")
        self.assertEqual(before,self.db.read_bytes())
        self.assertFalse(self.key.exists())

    def test_dangerous_configuration_rejected_before_creation(self):
        for override in (dict(IMMUNEMESH_PORT="65536"),dict(IMMUNEMESH_MFA_KEY_FILE=str(self.db)),
                         dict(IMMUNEMESH_MFA_KEY_FILE=str(self.db)+"-wal"),dict(IMMUNEMESH_ADMIN_TOKEN="short")):
            with self.assertRaises(ValueError):
                configuration(self.env|override)
        with self.assertRaises(ValueError):
            configuration(self.env|dict(IMMUNEMESH_POSTGRES_DSN="private"),True)
        with patch("mesh.preflight.metadata.version",return_value="0.1"):
            with self.assertRaisesRegex(ValueError,"pinned"):
                dependencies(False)

    @unittest.skipUnless(os.name=="posix","POSIX file modes")
    def test_links_and_public_files_refused(self):
        self.db.symlink_to(self.root/"missing")
        with self.assertRaises(ValueError):
            configuration(self.env)
        self.db.unlink()
        self.db.touch()
        self.db.chmod(0o644)
        with self.assertRaises(ValueError):
            configuration(self.env)
        self.db.chmod(0o600)
        self.key.write_bytes(os.urandom(32))
        self.key.chmod(0o644)
        with self.assertRaises(ValueError):
            configuration(self.env)

    def test_sidecar_alias_and_indirect_parent_rejected(self):
        self.key.write_bytes(os.urandom(32))
        self.key.chmod(0o600)
        other=self.root/"db.sqlite3-wal"
        os.link(self.key,other)
        with self.assertRaisesRegex(ValueError,"sidecar"):
            configuration(self.env)
        other.unlink()
        if os.name=="posix":
            folder=self.root/"alias"
            folder.symlink_to(self.root, target_is_directory=True)
            with self.assertRaisesRegex(ValueError,"symbolic"):
                configuration(self.env | {"IMMUNEMESH_DB":str(folder/"db")})

    def test_reserved_key_even_without_enrollment(self):
        from mesh.recovery import seal, publish
        Registry(self.db,64).close()
        publish(self.key,os.urandom(32))
        destination=self.root/"archive"
        with self.assertRaisesRegex(ValueError,"separate backup key"):
            seal(destination,self.key,source=self.db,mfa_file=self.key)
        self.assertFalse(destination.exists())

    def test_isolated_drill(self):
        from mesh.drill import run as drill
        with patch.dict(os.environ,self.env):
            drill()
        self.assertEqual(list(self.root.iterdir()),[])

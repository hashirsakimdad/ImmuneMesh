"""Storage checks that run without the optional PostgreSQL dependency."""
import tempfile
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN


class StorageTests(unittest.TestCase):
    def test_backend_conflict_refused_before_creating_file(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/"unused.sqlite3"
            with self.assertRaises(ValueError):
                make_app(TOKEN,database=path,postgres_dsn="unused")
            self.assertFalse(path.exists())

    def test_health_is_minimal_and_preserves_default_backends(self):
        with tempfile.TemporaryDirectory() as temp:
            for path,label in ((None,"memory"),(Path(temp)/"db.sqlite3","sqlite")):
                with TestClient(make_app(TOKEN,database=path),base_url="http://127.0.0.1") as c:
                    for name in ("live","ready"):
                        response = c.get("/health/"+name)
                        self.assertEqual(response.json(),{name:True})
                        self.assertEqual(response.headers["cache-control"],"no-store")
                        self.assertEqual(c.get("/health/"+name,headers={"origin":"https://example.invalid"}).status_code,403)
                    self.assertEqual(c.get("/console/api/snapshot",headers=ADMIN).json()["storage"],label)
                    if path:
                        c.app.state.mesh.registry.close()
                        self.assertEqual(c.get("/health/ready").status_code,503)
                        self.assertEqual(c.get("/health/live").status_code,200)

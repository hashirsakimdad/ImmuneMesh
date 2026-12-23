import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.request import urlopen
from urllib.error import HTTPError
from mesh.demo_server import DemoHandler


class DemoServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), DemoHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)

    def test_demo_and_shared_modules(self):
        for path in ("/", "/demo/", "/demo/fixture.html", "/extension/agent.js"):
            with urlopen(self.base + path) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_no_other_repository_paths(self):
        for path in ("/.git/config", "/README.md", "/extension/", "/demo/../README.md",
                     "/demo/%2e%2e/README.md", "/extension/manifest.json"):
            with self.assertRaises(HTTPError) as error:
                urlopen(self.base + path)
            self.assertEqual(error.exception.code, 404)

    def test_workspace_links_and_isolation(self):
        with urlopen(self.base + "/workspace/") as response:
            body = response.read().decode()
            self.assertIn('href="/demo/"', body)
            self.assertIn('href="http://127.0.0.1:8767/console/"', body)
            self.assertIn("default-src 'none'", body)
            self.assertNotIn("<script", body)
        with urlopen(self.base + "/demo/workspace.css") as response:
            self.assertEqual(response.status, 200)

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


class PersistentFeedbackAPITests(unittest.TestCase):
    def setUp(self):
        from mesh.demo_server import DemoServer
        from mesh.feedback_store import FeedbackStore
        from pathlib import Path
        import tempfile
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "feedback.sqlite3"
        self.token = "a" * 64
        self.server = DemoServer(("127.0.0.1", 0), FeedbackStore(self.path), self.token)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.headers = {"X-ImmuneMesh-Token": self.token, "X-ImmuneMesh-Consent": "feedback-memory"}
        self.dataset = {"schemaVersion": 1, "basis": "synthetic-lab", "cases": [
            {"caseId": "C-100", "labels": [{"findingId": "IM-003", "useful": True}]}]}

    def request(self, method="GET", *, body=None, headers=None, path="/demo/api/feedback"):
        import json
        from urllib.request import Request
        headers = dict(self.headers if headers is None else headers)
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            headers.setdefault("Content-Type", "application/json")
        try:
            response = urlopen(Request(self.base+path, data=body, headers=headers, method=method), timeout=5)
        except HTTPError as error:
            response = error
        with response:
            return response.code, json.loads(response.read()), response.headers

    def save(self, **kwargs):
        return self.request("POST", body={"dataset": self.dataset, "retentionDays": 7}, **kwargs)

    def test_explicit_save_load_delete(self):
        self.assertFalse(self.path.exists())
        code, saved, headers = self.save()
        self.assertEqual(code, 200)
        self.assertEqual(saved["dataset"], self.dataset)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIsNone(headers.get("Access-Control-Allow-Origin"))
        self.assertEqual(self.request()[1], saved)
        self.assertEqual(self.request("DELETE")[1]["dataset"], None)
        self.assertEqual(self.request()[1]["dataset"], None)

    def test_no_token_or_consent_and_cross_origin_denied(self):
        for headers in [{}, {"X-ImmuneMesh-Token": self.token},
                        {**self.headers, "X-ImmuneMesh-Token": "b"*64},
                        {**self.headers, "Origin": "http://evil.test"},
                        {**self.headers, "Host": "evil.test"},
                        {**self.headers, "Sec-Fetch-Site": "cross-site"}]:
            with self.subTest(headers=headers):
                self.assertEqual(self.request(headers=headers)[0], 403)
                self.assertEqual(self.save(headers=headers)[0], 403)
                self.assertEqual(self.request("DELETE", headers=headers)[0], 403)
        self.assertFalse(self.path.exists())

    def test_invalid_bodies_rejected_without_overwriting(self):
        saved = self.save()[1]
        headers = {**self.headers, "Content-Type": "application/json"}
        for body in [b'{"dataset":{},"retentionDays":7,"retentionDays":8}', b'not-json',
                     b'\xff', b'['*2000, b'x'*131073]:
            self.assertEqual(self.request("POST", body=body, headers=headers)[0], 400)
        self.assertEqual(self.request("POST", body={"dataset": self.dataset, "retentionDays": 31})[0], 400)
        self.assertEqual(self.request("POST", body=b"{}", headers=self.headers)[0], 400)
        self.assertEqual(self.request()[1], saved)

    def test_same_origin_and_no_static_database_exposure(self):
        self.assertEqual(self.save(headers={**self.headers, "Origin": self.base, "Sec-Fetch-Site": "same-origin"})[0], 200)
        for path in ("/feedback.sqlite3", "/demo/feedback.sqlite3", "/.immunemesh/feedback.sqlite3", "/demo/api/feedback?token="+self.token):
            with self.assertRaises(HTTPError) as error:
                urlopen(self.base + path)
            self.assertEqual(error.exception.code, 404)

    def test_catalog_parity_with_browser(self):
        import json
        import subprocess
        from mesh.feedback_store import FINDING_IDS
        result = subprocess.check_output(["node", "--input-type=module", "-e",
            "import {RULES} from './extension/agent.js'; import {EVIDENCE_RULES} from './extension/evidence.js'; console.log(JSON.stringify([...RULES,...EVIDENCE_RULES].map(x=>x.id)));"], text=True)
        self.assertEqual(FINDING_IDS, set(json.loads(result)))

    def test_persisted_labels_drive_existing_ranker(self):
        import json
        import subprocess
        from mesh.feedback_store import FeedbackStore
        self.dataset["cases"] = [{"caseId": f"C-{i}", "labels": [
            {"findingId": "IM-002", "useful": False}, {"findingId": "IM-003", "useful": True}
        ]} for i in range(100, 104)]
        self.assertEqual(self.save()[0], 200)
        restored = FeedbackStore(self.path).load(authorized=True)
        result = subprocess.run(["node", "--input-type=module", "-e", """
            import {trainFeedback} from './extension/feedback.js';
            import {readFileSync} from 'node:fs';
            const model=trainFeedback(JSON.parse(readFileSync(0,'utf8')));
            console.log(JSON.stringify(model.proposeOrder({findings:[{id:'IM-004'},{id:'IM-002'},{id:'IM-003'}]})));
        """], input=json.dumps(restored["dataset"]), text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout)["orderedIds"], ["IM-003", "IM-002", "IM-004"])


class LocalAdvisorTests(unittest.TestCase):
    def test_only_validated_plans_are_returned(self):
        import json
        from unittest.mock import patch
        from scripts.local_advisor import Advisor
        with self.assertRaises(ValueError):
            Advisor("example:cloud")
        with patch("scripts.local_advisor.HTTPConnection") as client:
            reply = client.return_value.getresponse.return_value
            reply.status = 200
            advisor = Advisor("trial:tiny")
            plan = {"intent":"why","also":"fix"}
            reply.read.return_value = json.dumps({"done":True,"message":{"content":json.dumps(plan)}}).encode()
            self.assertEqual(advisor({"question":"Why?"})["plan"], plan)
            client.assert_called_once_with("127.0.0.1", 11434, timeout=35)
            args = client.return_value.request.call_args.args
            self.assertEqual(args[:2], ("POST","/api/chat"))
            self.assertFalse(json.loads(args[2])["stream"])
            for bad in [{}, {"question":"a"*241}, {"question":"why","url":"test"}]:
                with self.assertRaises(ValueError):
                    advisor(bad)
            for bad in [dict(plan, id="IM-999"),dict(plan, also="anything")]:
                reply.read.return_value = json.dumps({"done":True,"message":{"content":json.dumps(bad)}}).encode()
                with self.assertRaises(ValueError):
                    advisor({"question":"Why?"})
            reply.status = 302
            with self.assertRaises(ValueError):
                advisor({"question":"Why?"})

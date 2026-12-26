import tempfile
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from mesh.server import make_app
from mesh.maintenance import copy_registry

KEY = "k"*48
ADMIN = {"X-Admin-Token":KEY}
BASE = "/console/api/"
PASSWORD = "local test passphrase!"


class AccountsTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name)/"registry"
        self.now = 1800000000
        self.c = self.client(self.path)

    def client(self, path):
        return TestClient(make_app(KEY, lambda:self.now, path), base_url="http://127.0.0.1")

    def tearDown(self):
        self.c.app.state.mesh.close()
        self.c.close()

    def manage(self, action, name="reader", headers=ADMIN, **kwargs):
        return self.c.post(BASE+"operators", headers=headers, json=dict(action=action,name=name,**kwargs))

    def create(self, name="reader", role="viewer"):
        self.assertEqual(self.manage("create", name, role=role,password=PASSWORD).status_code,200)

    def login(self, name="reader", password=PASSWORD):
        return self.c.post(BASE+"login", json=dict(name=name,password=password))

    def session(self, name="reader"):
        return {"X-Admin-Token":self.login(name).json()["token"]}

    def status(self, auth):
        return self.c.get(BASE+"snapshot",headers=auth).status_code

    def test_creation_role_and_redaction(self):
        self.assertEqual(self.manage("create",role="admin",password="short").status_code,400)
        self.create()
        self.assertEqual(self.manage("create",role="admin",password=PASSWORD).status_code,409)
        auth = self.session()
        self.assertEqual(self.status(auth),200)
        self.assertEqual(self.manage("enable",headers=auth).status_code,403)
        self.assertEqual(self.c.get(BASE+"operators",headers=auth).status_code,403)
        self.assertEqual(self.c.post(BASE+"demo",headers=auth,json={"userAuthorized":True}).status_code,403)
        log = self.c.get(BASE+"operators",headers=ADMIN).text
        for value in (PASSWORD, auth["X-Admin-Token"], "digest", "salt"):
            self.assertNotIn(value,log)
        self.assertIn("login",log)

    def test_disable_closes_stream_and_reenable_needs_fresh_login(self):
        self.create()
        auth = self.session()
        with self.c.websocket_connect("ws://127.0.0.1/console/stream",headers={"origin":"http://127.0.0.1"}) as ws:
            ws.send_json({"token":auth["X-Admin-Token"]})
            self.assertEqual(ws.receive_json()["role"],"viewer")
            self.assertEqual(self.manage("disable").status_code,200)
            self.assertEqual(ws.receive()["code"],1008)
        self.assertEqual(self.status(auth),403)
        self.assertEqual(self.login().status_code,403)
        self.manage("enable")
        self.assertEqual(self.status(auth),403)
        self.assertEqual(self.status(self.session()),200)

    def test_session_limits_and_no_poll_extension(self):
        self.create()
        auth = self.session()
        self.now += 899
        self.assertEqual(self.status(auth),200)
        self.now += 1
        self.assertEqual(self.status(auth),403)
        auth = self.session()
        for _ in range(35):
            self.now += 800
            self.assertEqual(self.c.post(BASE+"activity",headers=auth).status_code,200)
        self.now += 800
        self.assertEqual(self.status(auth),403)

    def test_admin_and_logout(self):
        self.create("operator","admin")
        auth = self.session("operator")
        self.assertEqual(self.manage("disable","operator",auth).status_code,409)
        self.assertEqual(self.c.post(BASE+"access",headers=auth,json=dict(action="issue",role="viewer")).status_code,403)
        self.assertEqual(self.manage("create","alice",auth,role="analyst",password=PASSWORD).status_code,200)
        old = self.session("alice")
        new = self.session("alice")
        self.assertEqual(self.status(old),403)
        self.assertEqual(self.manage("revoke","alice",auth).status_code,200)
        self.assertEqual(self.status(new),403)
        self.assertEqual(self.c.post(BASE+"logout",headers=auth).status_code,200)
        self.assertEqual(self.status(auth),403)

    def test_unknown_and_wrong_password_same_response_and_rate_limit(self):
        self.create()
        wrong = self.login(password="wrong passphrase")
        self.assertEqual(wrong.json(),self.login("missing").json())
        for _ in range(4):
            self.assertEqual(self.login(password="wrong passphrase").status_code,403)
        self.assertEqual(self.login().status_code,429)
        self.now += 60
        self.assertEqual(self.login().status_code,200)

    def test_backup_persists_salted_accounts_but_no_sessions(self):
        self.create()
        self.create("second")
        auth = self.session()
        rows = self.c.app.state.mesh.registry.connection.execute("SELECT salt,digest FROM console_users").fetchall()
        for a,b in zip(*rows):
            self.assertNotEqual(a,b)
        self.c.app.state.mesh.close()
        self.c.close()
        raw = self.path.read_bytes()
        self.assertNotIn(PASSWORD.encode(),raw)
        self.assertNotIn(auth["X-Admin-Token"].encode(),raw)
        backup = self.path.with_suffix(".bak")
        copy_registry(self.path,backup)
        self.c = self.client(backup)
        self.assertEqual(self.status(auth),403)
        self.assertEqual(self.status(self.session()),200)

    def test_human_priority_versioning_and_recovery(self):
        self.create("analyst","analyst")
        self.create()
        key = self.c.app.state.mesh.incidents.receive({"authorized":True,"codes":["IM-005"]},self.now)
        data = dict(id=key,revision=1,label="urgent",version=0)
        analyst = self.session("analyst")
        path = BASE+"priority"
        self.assertEqual(self.c.post(path,headers=self.session(),json=data).status_code,403)
        for invalid in ({"label":"bogus"},{"version":True},{"extra":"ignored"}):
            self.assertEqual(self.c.post(path,headers=analyst,json=data|invalid).status_code,400)
        reply = self.c.post(path,headers=analyst,json=data).json()["incidents"][0]
        self.assertEqual(reply["priority"]["role"],"analyst")
        self.assertEqual(self.c.post(path,headers=ADMIN,json=data).status_code,409)
        for version,label in [(1,"clear"),(2,"routine")]:
            updated = self.c.post(path,headers=analyst,json=data|dict(version=version,label=label))
            self.assertEqual(updated.status_code,200)
        self.c.app.state.mesh.close()
        self.c.close()
        self.c = self.client(self.path)
        row = self.c.get(BASE+"snapshot",headers=ADMIN).json()["incidents"][0]
        self.assertEqual(row["priority"]["label"],"routine")
        self.assertEqual(row["history"],reply["history"])
        self.assertEqual(row["revision"],1)

    def test_reject_ambiguous_and_cross_origin_authentication(self):
        self.create()
        data=dict(name="reader",password=PASSWORD)
        self.assertEqual(self.c.post(BASE+"login",headers={"Origin":"https://example.invalid"},json=data).status_code,403)
        self.assertEqual(self.c.post(BASE+"login?token=unsafe",json=data).status_code,400)
        self.assertEqual(self.c.post(BASE+"login",headers={"content-type":"application/json"},
            content='{"name":"reader","name":"other","password":"some password"}').status_code,400)
        self.assertEqual(self.c.get(BASE+"operators",headers=[("x-admin-token",KEY)]*2).status_code,403)

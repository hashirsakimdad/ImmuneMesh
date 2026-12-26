"""Security monitor operational checks against isolated data."""
from contextlib import ExitStack, closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from fastapi.testclient import TestClient
from mesh.audit import DEFAULT
from mesh.server import make_app

TOKEN = "monitor-operations-test-token-00000000"
AUTH = {"X-Admin-Token":TOKEN}
API = "/console/api/"
USER = dict(name="alice",password="isolated test account")


class Operations(unittest.TestCase):
    def setUp(self):
        self.now=1800000000
        self.root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path=self.root/"registry.sqlite3"
        self.key=self.root/"mfa.key"
        self.stack=self.enterContext(ExitStack())
        self.start()

    def start(self):
        self.stack.close()
        app=make_app(TOKEN,lambda:self.now,database=self.path,mfa_key_file=self.key)
        self.client=self.stack.enter_context(TestClient(app,base_url="http://127.0.0.1"))
        self.db=app.state.mesh.registry.connection

    def get(self):
        return self.client.get(API+"audit",headers=AUTH).json()

    def post(self,path,data,code=200,auth=AUTH):
        r=self.client.post(API+path,headers=auth,json=data)
        self.assertEqual(r.status_code,code,r.text[:120])
        return r.json()

    def save(self,settings,code=200,trim=False,auth=AUTH):
        return self.post("audit/policy",dict(policy=settings,confirmTrim=trim),code,auth)

    def test_settings_survive_upgrade_and_restart(self):
        self.stack.close()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("DROP TABLE console_policy")
            db.execute("DROP TABLE console_cases")
            db.execute("PRAGMA user_version=4")
        self.start()
        self.assertEqual(self.get()["policy"],DEFAULT)
        for _ in range(2):
            self.post("login",USER,403)
        self.now+=340
        self.assertEqual(self.get()["alerts"],[])
        updated=self.save(DEFAULT|dict(threshold=2,windowSeconds=900,announce=False))
        self.start()
        report=self.get()
        self.assertEqual(report["policy"],updated)
        self.assertEqual(report["alerts"],[dict(subject="alice",count=2)])
        self.assertEqual(report["events"][0]["event"],"alert_settings")
        self.save(DEFAULT,409)
        self.save(DEFAULT|dict(revision=updated["revision"]))
        self.assertFalse(self.get()["alerts"])

    def test_invalid_policy_and_non_administrator(self):
        for invalid in (dict(threshold=True),dict(threshold=11),dict(windowSeconds=10),
                        dict(announce=1),dict(historyLimit=0),dict(extra=True)):
            self.save(DEFAULT|invalid,400)
        self.post("operators",USER|dict(role="analyst",action="create"))
        key={"X-Admin-Token":self.post("login",USER)["token"]}
        self.save(DEFAULT,403,auth=key)
        self.post("audit/policy",dict(policy=DEFAULT),400)
        self.assertEqual(self.get()["policy"],DEFAULT)

    def test_atomic_trim_and_no_recovery_by_raising_limit(self):
        self.db.executemany("INSERT INTO console_audit(at,actor,event,subject) VALUES(?,?,?,?)",
                            [(self.now,"@unknown","denied","user"+str(i)) for i in range(150)])
        reduced=DEFAULT|dict(historyLimit=100)
        self.save(reduced,400)
        self.assertEqual(len(self.get()["events"]),150)
        self.db.execute("""CREATE TRIGGER fail BEFORE INSERT ON console_audit
                           BEGIN SELECT RAISE(ABORT,'interrupted'); END""")
        self.save(reduced,503,trim=True)
        self.db.execute("DROP TRIGGER fail")
        self.assertEqual(self.get()["policy"],DEFAULT)
        saved=self.save(reduced,trim=True)
        self.start()
        self.assertEqual(len(self.get()["events"]),100)
        self.assertEqual(self.get()["events"][-1]["subject"],"user51")
        self.save(saved|dict(historyLimit=500))
        self.assertEqual(len(self.get()["events"]),101)

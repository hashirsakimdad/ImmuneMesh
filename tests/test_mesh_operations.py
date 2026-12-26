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

    def test_investigation_tracks_evidence_owner_conflict_and_resolution(self):
        path="audit/cases"
        self.post("operators",USER|dict(role="admin",action="create"))
        auth={"X-Admin-Token":self.post("login",USER)["token"]}
        new=dict(action="open",subject="unknown",owner="alice")
        self.post(path,new,409)
        for _ in range(3):
            self.post("login",USER|dict(name="unknown"),403)
        self.post(path,new|dict(owner="ghost"),400)
        self.post(path,new|dict(count=8),400)
        case=self.post(path,new,auth=auth)
        self.assertEqual(len(case["evidence"]),3)
        self.assertEqual(case["history"][0]["actor"],"alice")
        self.post(path,new,409)
        self.now+=301
        self.assertFalse(self.get()["alerts"])
        change=dict(action="assign",id=case["id"],revision=1,owner="@terminal")
        self.post(path,change)
        self.post(path,change,409)
        self.post(path,dict(action="resolve",id=case["id"],revision=2,outcome="expected"))
        self.start()
        stored=self.get()["cases"][0]
        self.assertEqual(stored["evidence"],case["evidence"])
        self.assertEqual(stored["history"][-1]["outcome"],"expected")
        self.assertEqual(stored["revision"],3)
        self.post(path,change|dict(revision=3),409)
        self.assertNotIn("unknown",self.client.get(API+"snapshot",headers=AUTH).text)

    def test_case_mutation_is_admin_only_and_audited_atomically(self):
        self.post("operators",USER|dict(role="viewer",action="create"))
        auth={"X-Admin-Token":self.post("login",USER)["token"]}
        new=dict(action="open",subject="sample",owner="@terminal")
        self.post("audit/cases",new,403,auth)
        for _ in range(3):
            self.post("login",USER|dict(name="sample"),403)
        self.post("audit/cases",new|dict(owner="alice"),400)
        self.db.execute("""CREATE TRIGGER fail BEFORE INSERT ON console_audit
                           BEGIN SELECT RAISE(ABORT,'interrupted'); END""")
        self.post("audit/cases",new,503)
        self.assertEqual(self.get()["cases"],[])

    def test_malformed_case_rejected_on_startup(self):
        self.db.execute("INSERT INTO console_cases VALUES('bad','{}')")
        with self.assertRaisesRegex(ValueError,"Invalid investigation"):
            self.start()

    def test_protected_backup_recovery_and_wrong_keys(self):
        import pyotp
        from mesh.recovery import publish,seal,restore
        archive=self.root/"test.imbackup"
        private=self.root/"backup.key"
        target=self.root/"restored.sqlite3"
        publish(private,b"b"*32)
        self.post("operators",USER|dict(action="create",role="admin"))
        session={"X-Admin-Token":self.post("login",USER)["token"]}
        secret=self.post("mfa",dict(action="begin",password=USER["password"]),auth=session)["secret"]
        result=self.post("mfa",dict(action="confirm",code=pyotp.TOTP(secret).at(self.now)),auth=session)
        self.save(DEFAULT|dict(threshold=2))
        self.stack.close()
        with self.assertRaises(ValueError):
            seal(archive,self.key,source=self.path,mfa_file=self.key)
        seal(archive,private,source=self.path,mfa_file=self.key)
        self.assertNotIn(secret.encode(),archive.read_bytes())
        self.assertNotIn(b"SQLite format",archive.read_bytes())
        for key,mfa in [(private,None),(self.key,self.key),(private,private)]:
            with self.assertRaises(ValueError):
                restore(archive,key,target=target,mfa_file=mfa)
            self.assertFalse(target.exists())
        restore(archive,private,target=target,mfa_file=self.key)
        with self.assertRaises(FileExistsError):
            restore(archive,private,target=target,mfa_file=self.key)
        self.path=target
        self.start()
        self.assertEqual(self.get()["threshold"],2)
        self.assertEqual(self.get()["sessions"],[])
        self.post("login",USER,401)
        self.post("login",USER|dict(code=result["codes"][0]))
        tampered=bytearray(archive.read_bytes())
        tampered[-1]^=1
        archive.write_bytes(tampered)
        with self.assertRaisesRegex(ValueError,"authentication"):
            restore(archive,private,target=self.root/"bad",mfa_file=self.key)
        self.assertFalse((self.root/"bad").exists())

    def test_upgrade_copy_leaves_prior_database_intact_for_rollback(self):
        from mesh.maintenance import copy_registry,verify
        self.post("operators",USER|dict(role="admin",action="create"))
        self.stack.close()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("DROP TABLE console_policy")
            db.execute("DROP TABLE console_cases")
            db.execute("PRAGMA user_version=4")
        original=self.path
        before=original.read_bytes()
        self.path=self.root/"upgrade.sqlite3"
        copy_registry(original,self.path,upgrade=True)
        self.assertEqual(verify(self.path)["schema"],5)
        self.start()
        self.post("login",USER)
        self.save(DEFAULT|dict(threshold=4))
        self.assertEqual(original.read_bytes(),before)
        self.assertEqual(verify(original)["schema"],4)

"""Administrator monitor, scope, bounds and authentication event semantics."""
from pathlib import Path
import tempfile
import unittest
import pyotp
from fastapi.testclient import TestClient

from mesh.audit import report
from mesh.server import make_app

TOKEN = "administrator-monitor-test-token-12345"
ADMIN = {"X-Admin-Token":TOKEN}
API = "/console/api/"
USER = dict(name="reader01",password="private test password")


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.client = self.open_client()
        self.create(USER,"viewer")

    def open_client(self):
        app = make_app(TOKEN,lambda:self.now,database=self.root/"test.sqlite3",
                       mfa_key_file=self.root/"mfa.key")
        return self.enterContext(TestClient(app,base_url="http://127.0.0.1"))

    def create(self,user,role):
        r=self.client.post(API+"operators",headers=ADMIN,json=user|dict(role=role,action="create"))
        self.assertEqual(r.status_code,200)

    def login(self,user):
        return {"X-Admin-Token":self.client.post(API+"login",json=user).json()["token"]}

    def read(self,auth=ADMIN):
        r=self.client.get(API+"audit",headers=auth)
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.headers["cache-control"],"no-store")
        return r.json()

    def test_only_admin_and_no_shared_snapshot(self):
        viewer=self.login(USER)
        analyst=self.client.post(API+"access",headers=ADMIN,json=dict(role="analyst",action="issue"))
        for auth in ({}, viewer, {"X-Admin-Token":analyst.json()["token"]},
                     list(ADMIN.items())*2, ADMIN|{"Origin":"https://example.invalid"}):
            self.assertEqual(self.client.get(API+"audit",headers=auth).status_code,403)
        self.assertEqual(self.client.get(API+"audit?name=x",headers=ADMIN).status_code,400)
        self.assertEqual(self.client.post(API+"audit",headers=ADMIN,json={}).status_code,405)
        self.assertNotIn(USER["name"],self.client.get(API+"snapshot",headers=viewer).text)
        admin=USER|{"name":"admin01"}
        self.create(admin,"admin")
        key=self.login(admin)
        result=self.read(key)
        self.assertEqual([s["name"] for s in result["sessions"] if s["current"]],["admin01"])
        self.assertNotIn(key["X-Admin-Token"],str(result))

    def test_alert_threshold_scope_and_expiry(self):
        for i in range(3):
            for name in ("reader01","unknown01"):
                attempt=USER|dict(name=name,password="wrong test password")
                self.assertEqual(self.client.post(API+"login",json=attempt).status_code,403)
            self.assertEqual(len(self.read()["alerts"]),2 if i==2 else 0)
        self.now+=299
        report=self.read()
        self.assertEqual(report["summary"]["rejected"],6)
        self.assertEqual({a["subject"] for a in report["alerts"]},{"reader01","unknown01"})
        self.assertEqual(len(report["accounts"]),1)
        self.now+=1
        self.assertEqual(self.read()["alerts"],[])
        self.now+=3300
        self.assertEqual(self.read()["summary"]["rejected"],0)

    def test_factor_coverage_login_failure_and_no_sensitive_fields(self):
        key=self.login(USER)
        def factor(**body):
            return self.client.post(API+"mfa",headers=key,json=body)
        secret=factor(action="begin",password=USER["password"]).json()["secret"]
        self.assertEqual(factor(action="confirm",code="12").status_code,400)
        otp=pyotp.TOTP(secret).at(self.now)
        codes=factor(action="confirm",code=otp).json()["codes"]
        self.assertEqual(self.client.post(API+"login",json=USER|dict(code=otp)).status_code,403)
        recovery=self.client.post(API+"recovery",headers=ADMIN,json=dict(action="issue",name=USER["name"]))
        result=self.read()
        self.assertEqual(result["summary"],dict(enabled=1,protected=1,accepted=1,rejected=1))
        self.assertEqual(set(result["sessions"][0]),{"name","role","started","lastActive","expires","current"})
        for value in (secret, *codes, TOKEN, key["X-Admin-Token"], USER["password"], recovery.json()["code"]):
            self.assertNotIn(value,str(result))
        self.client.post(API+"operators",headers=ADMIN,json=dict(name=USER["name"],action="disable"))
        disabled=self.read()
        self.assertEqual(disabled["sessions"],[])
        self.assertEqual(disabled["summary"]["protected"],0)
        self.assertEqual(disabled["summary"]["enabled"],0)

    def test_expiry_and_restart_do_not_renew_sessions(self):
        self.login(USER)
        self.now+=899
        self.assertEqual(self.read()["sessions"][0]["expires"],self.now+1)
        self.now+=1
        self.assertEqual(self.read()["sessions"],[])
        self.assertEqual(self.read()["events"][0]["event"],"expired")
        self.login(USER)
        self.client.app.state.mesh.close()
        self.client=self.open_client()
        self.assertEqual(self.read()["sessions"],[])
        self.assertEqual(self.read()["summary"]["accepted"],2)

    def test_order_and_retention_cap(self):
        db=self.client.app.state.mesh.registry.connection
        db.executemany("INSERT INTO console_audit(at,actor,event,subject) VALUES(?,?,?,?)",
                       [(self.now-i,"@unknown","denied","user"+str(i)) for i in range(199)])
        self.login(USER)
        result=self.read()
        self.assertTrue(result["atCapacity"])
        self.assertEqual(len(result["events"]),result["historyLimit"])
        self.assertEqual(result["events"][0]["event"],"login")
        self.assertEqual(result["events"][-1]["subject"],"user0")

    def test_old_management_denials_and_future_records_do_not_raise_alerts(self):
        legacy=(self.now,"reader01","mfa_denied","reader01")
        future=(self.now+1,"@unknown","denied","reader01")
        result=report(self.now,[],[],[legacy,future]*4)
        self.assertEqual(result["alerts"],[])
        self.assertEqual(result["summary"]["rejected"],0)

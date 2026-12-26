"""Run only against a disposable local PostgreSQL service with CREATEDB."""
from contextlib import closing
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import httpx
import pyotp
import tempfile
import unittest
from unittest.mock import patch

if os.environ.get("IMMUNEMESH_TEST_POSTGRES_DSN"):
    from psycopg import sql
    from psycopg.conninfo import make_conninfo
from fastapi.testclient import TestClient

from mesh.server import make_app, Mesh, MAX_AGENTS
from mesh.postgres import PostgresRegistry, StorageUnavailable, connect, import_sqlite

TOKEN = "local-test-only-administrator-token-1234567"
AUTH = {"X-Admin-Token":TOKEN}
URL = "http://127.0.0.1"
CREDENTIALS = dict(name="analyst", password="only for isolated tests")
API = "/console/api/"


@unittest.skipUnless(os.environ.get("IMMUNEMESH_TEST_POSTGRES_DSN"), "Use a disposable PostgreSQL test cluster")
class PostgresTests(unittest.TestCase):
    def setUp(self):
        base = os.environ["IMMUNEMESH_TEST_POSTGRES_DSN"]
        self.now = 1800000000
        db = self.enterContext(closing(connect(base)))
        name = "immunemesh_ci_" + secrets.token_hex(8)
        ident = sql.Identifier(name)
        db.raw.execute(sql.SQL("CREATE DATABASE {}").format(ident))
        self.addCleanup(db.raw.execute,sql.SQL("DROP DATABASE {}").format(ident))
        self.dsn = make_conninfo(base, dbname=name)

    def client(self, **kwargs):
        if not kwargs:
            kwargs = dict(postgres_dsn=self.dsn)
        return TestClient(make_app(TOKEN, lambda:self.now, **kwargs),base_url=URL)

    def fixture(self,c):
        seed = c.post(API+"demo",headers=AUTH,json={"userAuthorized":True})
        self.assertEqual(seed.status_code,200)
        revoked = seed.json()["agents"][0]["agentId"]
        self.assertEqual(c.delete(API+"agents/"+revoked,headers=AUTH).status_code,200)
        operators = c.post(API+"operators", headers=AUTH, json=CREDENTIALS|dict(role="analyst",action="create"))
        self.assertEqual(operators.status_code,200)
        session = {"X-Admin-Token":c.post(API+"login",json=CREDENTIALS).json()["token"]}
        incidents = c.app.state.mesh.incidents
        for code in ("IM-005","IM-003"):
            key = incidents.receive(dict(authorized=True,codes=[code]),self.now)
        row = dict(id=key,revision=1)
        label = c.post(API+"priority",headers=session,json=row|dict(version=0,label="urgent"))
        self.assertEqual(label.status_code,200)
        result = c.post(API+"incidents",headers=session,json=row|dict(status="investigating"))
        self.assertEqual(result.status_code,200)
        return session, result.json()

    def check_recovery(self,old,previous):
        with self.client() as c:
            self.assertEqual(c.get(API+"snapshot",headers=old).status_code,403)
            auth = {"X-Admin-Token":c.post(API+"login",json=CREDENTIALS).json()["token"]}
            recovered = c.get(API+"snapshot",headers=auth).json()
            self.assertEqual(recovered["storage"],"postgresql")
            self.assertEqual(recovered["role"],"analyst")
            self.assertEqual(recovered["incidents"],previous["incidents"])
            self.assertEqual(recovered["revokedAgents"],1)
            self.assertEqual(recovered["registeredAgents"],3)
            self.assertFalse(recovered["events"])
            self.assertEqual(recovered["activePublishingAgents"],0)
            self.assertNotEqual(recovered["meshId"],previous["meshId"])
            events = c.get(API+"operators",headers=AUTH).json()["events"]
            self.assertIn("created",[e["event"] for e in events])
            self.assertNotIn(CREDENTIALS["password"],str(events))
            result = c.post(API+"purge-revoked",headers=AUTH,json=dict(userAuthorized=True))
            self.assertEqual(result.json()["registeredAgents"],2)

    def test_launcher_real_loopback_http(self):
        env = os.environ | {"IMMUNEMESH_POSTGRES_DSN":self.dsn,"IMMUNEMESH_PORT":"0",
                            "IMMUNEMESH_ADMIN_TOKEN":TOKEN,"IMMUNEMESH_NOTIFICATIONS":"off"}
        env.pop("IMMUNEMESH_DB",None)
        process = subprocess.Popen([sys.executable,"-m","mesh.dashboard_cli","--postgres"],
            stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,text=True)
        try:
            for line in process.stdout:
                if line.startswith("MESH_PORT="):
                    port = int(line.split("=")[1])
                    break
            else:
                self.fail("PostgreSQL launcher exited early")
            with httpx.Client(base_url=URL+":"+str(port),trust_env=False,timeout=4) as client:
                for _ in range(60):
                    try:
                        if client.get("/health/ready").status_code==200:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(.1)
                else:
                    self.fail("PostgreSQL launcher never became ready")
                snapshot = client.get(API+"snapshot",headers=AUTH)
                self.assertEqual(snapshot.json()["storage"],"postgresql")
                self.assertNotIn(self.dsn,snapshot.text)
                self.assertEqual(client.post(API+"demo",headers=AUTH,json={"userAuthorized":True}).status_code,200)
        finally:
            process.terminate()
            try:
                process.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()
        with closing(PostgresRegistry(self.dsn,MAX_AGENTS)) as registry:
            self.assertEqual(len(registry.rows),3)

    def test_postgres_writes_single_writer_and_restart(self):
        with self.client() as c:
            self.assertEqual(c.get("/health/ready").json(),{"ready":True})
            with self.assertRaisesRegex(StorageUnavailable,"already owns"):
                Mesh(lambda:self.now,postgres_dsn=self.dsn)
            old, previous = self.fixture(c)
        self.check_recovery(old,previous)

    def test_sqlite_import_checks_order_and_refuses_replacement(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)/"local.sqlite3"
            with self.client(database=source) as client:
                old,previous = self.fixture(client)
            before = source.read_bytes()
            self.assertEqual(import_sqlite(source,self.dsn)["incidents"],2)
            with self.assertRaisesRegex(ValueError,"new target"):
                import_sqlite(source,self.dsn)
            self.assertEqual(before,source.read_bytes())
            self.check_recovery(old,previous)

    def test_live_audit_after_enrollment_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            config = dict(postgres_dsn=self.dsn, mfa_key_file=Path(folder)/"mfa.key")
            with self.client(**config) as c:
                session, _ = self.fixture(c)
                setup = c.post(API+"mfa",headers=session,json=dict(action="begin",password=CREDENTIALS["password"]))
                code = pyotp.TOTP(setup.json()["secret"]).at(self.now)
                c.post(API+"mfa",headers=session,json=dict(action="confirm",code=code))
                for _ in range(3):
                    self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=code)).status_code,403)
                audit = c.get(API+"audit",headers=AUTH).json()
                self.assertEqual(len(audit["sessions"]),1)
                self.assertEqual(audit["summary"]["protected"],1)
                self.assertEqual(audit["alerts"],[dict(subject="analyst",count=3)])
            with self.client(**config) as c:
                restored = c.get(API+"audit",headers=AUTH).json()
                self.assertEqual(restored["sessions"],[])
                self.assertEqual(restored["events"],audit["events"])

    def test_protected_restore_and_portable_case_evidence(self):
        from mesh.recovery import publish,seal,restore
        from mesh.audit import DEFAULT
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            key,archive,mfa=root/"backup.key",root/"data.imbackup",root/"mfa.key"
            publish(key,secrets.token_bytes(32))
            with self.client(database=root/"local.sqlite3",mfa_key_file=mfa) as c:
                session,_=self.fixture(c)
                seed=c.post(API+"mfa",headers=session,json=dict(action="begin",password=CREDENTIALS["password"]))
                code=pyotp.TOTP(seed.json()["secret"]).at(self.now)
                result=c.post(API+"mfa",headers=session,json=dict(action="confirm",code=code))
                backup=result.json()["codes"][0]
            seal(archive,key,source=root/"local.sqlite3",mfa_file=mfa)
            restore(archive,key,dsn=self.dsn,mfa_file=mfa)
            with self.client(postgres_dsn=self.dsn,mfa_key_file=mfa) as c:
                self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=backup)).status_code,200)
                rule=dict(policy=DEFAULT|dict(threshold=2,historyLimit=500),confirmTrim=False)
                self.assertEqual(c.post(API+"audit/policy",headers=AUTH,json=rule).status_code,200)
                for _ in range(2):
                    c.post(API+"login",json=CREDENTIALS|dict(name="other"))
                case=c.post(API+"audit/cases",headers=AUTH,json=dict(action="open",subject="other",owner="@terminal"))
                self.assertEqual(case.status_code,200)
            second=root/"pg.imbackup"
            seal(second,key,dsn=self.dsn,mfa_file=mfa)
            with self.assertRaises(ValueError):
                restore(second,key,dsn=self.dsn,mfa_file=mfa)
            restore(second,key,target=root/"restored.sqlite3",mfa_file=mfa)
            with self.client(database=root/"restored.sqlite3",mfa_key_file=mfa) as c:
                report=c.get(API+"audit",headers=AUTH).json()
                self.assertEqual(report["historyLimit"],500)
                self.assertEqual(report["cases"],[case.json()])
                self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=backup)).status_code,403)

    def test_upgrade_version_one_keeps_named_accounts(self):
        with self.client() as c:
            old, previous = self.fixture(c)
            db = c.app.state.mesh.registry.connection
            db.execute("DROP TABLE console_cases")
            db.execute("DROP TABLE console_policy")
            db.execute("DROP TABLE console_factors")
            db.execute("UPDATE metadata SET version=1")
        self.check_recovery(old, previous)

    def test_mfa_and_replay_state_transfer_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)/"registry.sqlite3"
            key = Path(folder)/"mfa.key"
            with self.client(database=source, mfa_key_file=key) as c:
                session, _ = self.fixture(c)
                setup = c.post(API+"mfa", headers=session, json=dict(action="begin",password=CREDENTIALS["password"]))
                otp = pyotp.TOTP(setup.json()["secret"])
                code = otp.at(self.now)
                result = c.post(API+"mfa", headers=session, json=dict(action="confirm",code=code))
                backups = result.json()["codes"]
                self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=backups[0])).status_code,200)
            import_sqlite(source,self.dsn)
            with self.assertRaisesRegex(ValueError, "MFA"):
                self.client()
            with self.client(postgres_dsn=self.dsn, mfa_key_file=key) as c:
                for used in (code,backups[0]):
                    self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=used)).status_code,403)
                self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=backups[1])).status_code,200)
                self.now += 30
                self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=otp.at(self.now))).status_code,200)
            with self.client(postgres_dsn=self.dsn, mfa_key_file=key) as c:
                for used in (otp.at(self.now),backups[1]):
                    self.assertEqual(c.post(API+"login",json=CREDENTIALS|dict(code=used)).status_code,403)

    def test_failed_verification_rolls_back_entire_import(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)/"local.sqlite3"
            with self.client(database=source) as client:
                self.fixture(client)
            with patch("mesh.postgres.load_agents",side_effect=ValueError("interrupted")):
                with self.assertRaisesRegex(ValueError,"interrupted"):
                    import_sqlite(source,self.dsn)
            self.assertEqual(import_sqlite(source,self.dsn)["agents"],3)

    def test_lost_connection_refuses_stale_snapshot_and_closes_stream(self):
        with self.client() as c:
            with c.websocket_connect("ws://127.0.0.1/console/stream",headers={"origin":URL}) as ws:
                ws.send_json({"token":TOKEN})
                self.assertEqual(ws.receive_json()["storage"],"postgresql")
                c.app.state.mesh.registry.connection.close()
                self.assertEqual(ws.receive()["code"],1011)
            self.assertEqual(c.get("/health/live").status_code,200)
            self.assertEqual(c.get("/health/ready").status_code,503)
            unavailable = c.get(API+"snapshot",headers=AUTH)
            self.assertEqual(unavailable.status_code,503)
            self.assertEqual(unavailable.json(),{"error":"storage_unavailable"})

    def test_transaction_rollback_does_not_partially_remove_revoked_rows(self):
        with self.client() as c:
            _,state = self.fixture(c)
            revoked = next(a["agentId"] for a in state["agents"] if a["revoked"])
            with self.assertRaises(RuntimeError):
                c.app.state.mesh.registry.delete_batch([revoked,"absent"])
        with closing(PostgresRegistry(self.dsn,MAX_AGENTS)) as registry:
            self.assertIn(revoked,registry.rows)
            registry.connection.execute("UPDATE metadata SET version=99")
        with self.assertRaisesRegex(ValueError,"Unsupported"):
            PostgresRegistry(self.dsn,MAX_AGENTS)

    def test_dsn_errors_do_not_expose_credentials(self):
        for dsn in ("host=untrusted.invalid dbname=x user=u password=secret",
                    "postgresql://user:secret@127.0.0.1/db?unknown_value=1",
                    "host=127.0.0.1 dbname=test user=user password=secret options=x",
                    "postgresql://u:secret@127.0.0.1:1/db"):
            with self.assertRaises((StorageUnavailable,ValueError)) as error:
                connect(dsn)
            self.assertNotIn("secret",str(error.exception))

    def test_password_rotation_and_recovery_persist_across_restarts(self):
        updated = CREDENTIALS | {"password":"PostgreSQL replacement password"}
        final = CREDENTIALS | {"password":"PostgreSQL recovered password"}
        with self.client() as c:
            old, _ = self.fixture(c)
            result = c.post(API+"change-password",headers=old,json={
                "current":CREDENTIALS["password"],"password":updated["password"]})
            self.assertEqual(result.status_code,200)
            self.assertEqual(c.get(API+"security",headers=old).status_code,403)
        with self.client() as c:
            current = {"X-Admin-Token":c.post(API+"login",json=updated).json()["token"]}
            code = c.post(API+"recovery",headers=AUTH,json={"name":"analyst","action":"issue"}).json()["code"]
            result = c.post(API+"reset-password",json=final|{"code":code})
            self.assertEqual(result.status_code,200)
            self.assertEqual(c.get(API+"snapshot",headers=current).status_code,403)
        with self.client() as c:
            auth = {"X-Admin-Token":c.post(API+"login",json=final).json()["token"]}
            history = c.get(API+"security",headers=auth)
            self.assertIn("password_reset",history.text)
            self.assertIn("password_changed",history.text)
            self.assertNotIn(code,history.text)
            self.assertEqual(c.post(API+"login",json=updated).status_code,403)

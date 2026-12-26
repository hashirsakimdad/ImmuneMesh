"""Account two-factor behavior through the real console routes and persistent registry."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from pathlib import Path
import os
import sqlite3
import tempfile
import unittest

from fastapi.testclient import TestClient
import pyotp
from mesh.server import make_app

TOKEN = "local-terminal-test-token-0123456789"
ADMIN = {"X-Admin-Token":TOKEN}
API = "/console/api/"
USER = {"name":"reader01", "password":"isolated test password"}


class FactorTests(unittest.TestCase):
    def setUp(self):
        self.now = 1800000010
        base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.key, self.db = base/"private"/"mfa.key", base/"db.sqlite3"
        self.server = self.enterContext(ExitStack())
        self.restart()
        self.client.post(API+"operators", headers=ADMIN, json=USER | dict(action="create", role="viewer"))
        self.auth = self.login()

    def restart(self):
        self.server.close()
        app = make_app(TOKEN, lambda:self.now, database=self.db, mfa_key_file=self.key)
        self.client = self.server.enter_context(TestClient(app, base_url="http://127.0.0.1"))

    def login(self, **kwargs):
        result = self.client.post(API+"login", json=USER | kwargs)
        self.assertEqual(result.status_code, 200)
        return {"X-Admin-Token":result.json()["token"]}

    def factor(self, action, status=200, auth=None, **data):
        response = self.client.post(API+"mfa", headers=auth or self.auth, json=dict(action=action, **data))
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return response.json()

    def begin(self):
        result = self.factor("begin", password=USER["password"])
        self.assertTrue(all(len(row)==len(result["matrix"]) for row in result["matrix"]))
        self.otp = pyotp.TOTP(result["secret"])
        return self.otp.at(self.now)

    def enable(self):
        result = self.factor("confirm", code=self.begin())
        self.assertEqual(len(set(result["codes"])), 10)
        self.assertEqual(result["security"]["mfa"], dict(available=True, enabled=True, remaining=10))
        return result["codes"]

    def test_setup_is_session_bound_and_expires(self):
        other = self.login(keepOthers=True)
        self.factor("begin", 403, auth=ADMIN, password=USER["password"])
        self.factor("begin", 400, password="incorrect test password")
        self.assertFalse(self.key.exists())
        code = self.begin()
        self.factor("confirm", 409, auth=other, code=code)
        self.factor("confirm", 400, code="12345")
        self.now += 300
        self.factor("confirm", 409, code=self.otp.at(self.now))
        self.begin()
        self.factor("cancel")
        self.factor("confirm", 409, code=self.otp.at(self.now))
        self.login()

    def test_activation_revokes_sessions_and_persists_without_disclosing_credentials(self):
        other = self.login(keepOthers=True)
        codes = self.enable()
        self.assertEqual(self.client.get(API+"snapshot", headers=other).status_code, 403)
        if os.name == "posix":
            self.assertEqual(self.key.stat().st_mode & 0o777, 0o600)
        visible = "".join(self.client.get(API+route, headers=auth).text for route,auth in (
            ("security", self.auth), ("snapshot", self.auth), ("operators", ADMIN)))
        self.assertIn("mfa_enabled", visible)
        self.restart()
        for secret in [self.otp.secret, *codes]:
            self.assertNotIn(secret, visible)
            self.assertNotIn(secret.encode(), self.db.read_bytes())
        self.assertNotIn(self.key.read_bytes(), self.db.read_bytes())
        self.assertEqual(self.client.post(API+"login", json=USER).status_code, 401)
        self.assertEqual(self.client.post(API+"login", json=USER | dict(code=self.otp.at(self.now))).status_code,403)
        self.now += 30
        self.login(code=self.otp.at(self.now))
        self.restart()
        self.assertEqual(self.client.post(API+"login", json=USER | dict(code=self.otp.at(self.now))).status_code,403)

    def test_single_use_backups_survive_concurrency_and_restart(self):
        code = self.enable()[0]
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _:self.client.post(API+"login", json=USER | dict(code=code)),range(2)))
        self.assertEqual(sorted(r.status_code for r in results), [200,403])
        self.restart()
        self.assertEqual(self.client.post(API+"login", json=USER | dict(code=code)).status_code,403)
        self.now += 30
        info = self.client.get(API+"security", headers=self.login(code=self.otp.at(self.now))).json()
        self.assertEqual(info["mfa"]["remaining"], 9)
        self.assertIn("backup_used", str(info["events"]))

    def test_replacement_needs_fresh_totp_and_disable_accepts_unused_backup(self):
        old = self.enable()
        self.now += 61
        password = USER["password"]
        self.factor("renew", 400, password=password, code=old[0])
        current = self.otp.at(self.now)
        codes = self.factor("renew", password=password, code=current)["codes"]
        self.assertEqual(self.client.post(API+"login", json=USER | dict(code=old[0])).status_code,403)
        self.factor("disable", 400, password=password, code=current)
        self.factor("disable", 400, password="another invalid password", code=codes[0])
        self.factor("disable", password=password, code=codes[0])
        self.login()

    def test_password_recovery_does_not_bypass_authenticator(self):
        codes = self.enable()
        reset = self.client.post(API+"recovery", headers=ADMIN, json=dict(name=USER["name"],action="issue"))
        password = "changed test password"
        result = self.client.post(API+"reset-password", json=USER | dict(password=password, code=reset.json()["code"]))
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.client.post(API+"login", json=USER | dict(password=password)).status_code,401)
        self.login(password=password,code=codes[0])

    def test_factor_limits_and_time_window(self):
        self.enable()
        for _ in range(3):
            self.factor("disable",400,password=USER["password"],code="12")
        self.factor("disable",429,password=USER["password"],code="12")
        self.now += 90
        for delta in [-60,60]:
            bad = USER | dict(code=self.otp.at(self.now+delta))
            self.assertEqual(self.client.post(API+"login",json=bad).status_code,403)
        self.login(code=self.otp.at(self.now-30))
        self.login(code=self.otp.at(self.now+30))

    def test_audit_failure_rolls_back_code_consumption(self):
        code = self.enable()[0]
        db = self.client.app.state.mesh.registry.connection
        db.execute("""CREATE TRIGGER deny_login BEFORE INSERT ON console_audit
            WHEN NEW.event='login' BEGIN SELECT RAISE(ABORT,'simulate failure'); END""")
        self.assertEqual(self.client.post(API+"login",json=USER | dict(code=code)).status_code,503)
        db.execute("DROP TRIGGER deny_login")
        self.login(code=code)

    def test_key_change_between_setup_and_confirmation_is_rejected(self):
        code = self.begin()
        self.key.write_bytes(os.urandom(32))
        self.factor("confirm",503,code=code)
        self.assertFalse(self.client.get(API+"security",headers=self.auth).json()["mfa"]["enabled"])

    def test_missing_or_incorrect_key_never_silently_replaces_existing_key(self):
        self.enable()
        self.server.close()
        key = self.key.read_bytes()
        self.key.unlink()
        with self.assertRaisesRegex(ValueError,"MFA"):
            make_app(TOKEN,database=self.db,mfa_key_file=self.key)
        self.assertFalse(self.key.exists())
        self.key.write_bytes(os.urandom(32))
        self.key.chmod(0o600)
        with self.assertRaisesRegex(ValueError,"authenticate MFA"):
            make_app(TOKEN,database=self.db,mfa_key_file=self.key)
        self.key.write_bytes(key)
        self.restart()

    def test_upgrade_schema_three_and_reject_missing_table_afterwards(self):
        self.server.close()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("DROP TABLE console_factors")
            db.execute("PRAGMA user_version=3")
        self.restart()
        self.auth = self.login()
        self.enable()
        self.server.close()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("DROP TABLE console_factors")
        with self.assertRaisesRegex(ValueError, "Missing account table"):
            make_app(TOKEN, database=self.db, mfa_key_file=self.key)

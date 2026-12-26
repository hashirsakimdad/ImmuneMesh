"""Credential lifecycle checks against a disposable persistent registry."""
from concurrent.futures import ThreadPoolExecutor
import secrets
import sqlite3
import tempfile
import threading
from pathlib import Path
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from mesh import accounts
from mesh.server import make_app
from mesh.protocol import ProtocolError

BASE = "/console/api/"
URL = "http://127.0.0.1"
OLD = "old local credential"
NEW = "new local credential"
ADMIN = {"X-Admin-Token":secrets.token_hex(32)}


class Security(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(tmp)/"registry.sqlite3"
        self.now = 1800000000
        self.c = self.client()
        self.create("alex")

    def client(self):
        app = make_app(ADMIN["X-Admin-Token"],lambda:self.now,self.path)
        return self.enterContext(TestClient(app,base_url=URL))

    def create(self,name,role="viewer"):
        r = self.post("operators",ADMIN,action="create",name=name,role=role,password=OLD)
        self.assertEqual(r.status_code,200)

    def post(self,path,auth=None,**data):
        return self.c.post(BASE+path,headers=auth,json=data)

    def login(self,name="alex",password=OLD,keep=False):
        r = self.post("login",name=name,password=password,keepOthers=keep)
        self.assertEqual(r.status_code,200)
        return {"X-Admin-Token":r.json()["token"]}

    def session(self,auth):
        return self.c.get(BASE+"security",headers=auth)

    def code(self):
        r = self.post("recovery",ADMIN,name="alex",action="issue")
        self.assertEqual(r.json()["expires"],self.now+600)
        return r.json()["code"]

    def reset(self,code,new=NEW):
        return self.post("reset-password",name="alex",code=code,password=new)

    def test_personal_session_and_history_isolation(self):
        self.create("other")
        first,second = self.login(),self.login(keep=True)
        other = self.login("other")
        result = self.session(second)
        self.assertNotIn("other",result.text)
        self.assertNotIn(first["X-Admin-Token"],result.text)
        self.assertNotIn(second["X-Admin-Token"],result.text)
        self.assertNotIn(OLD,result.text)
        one,two = result.json()["sessions"]
        self.assertFalse(one["current"])
        self.assertTrue(two["current"])
        self.assertEqual(one["expires"],self.now+900)
        self.assertEqual(self.post("security",other,end=one["id"]).status_code,409)
        self.assertEqual(self.post("security",second,end=two["id"]).status_code,409)
        self.assertEqual(self.post("security",second,end=one["id"]).status_code,200)
        self.assertEqual(self.session(first).status_code,403)
        self.assertEqual(self.session(other).status_code,200)
        self.assertEqual(self.session(second).json()["events"][0]["event"],"ended_session")
        self.assertEqual(self.session(ADMIN).status_code,403)

    def test_session_cap_and_end_others(self):
        active = [self.login(keep=True) for _ in range(4)]
        self.assertEqual(self.post("login",name="alex",password=OLD,keepOthers=True).status_code,409)
        result = self.post("security",active[-1],end="others")
        self.assertEqual(len(result.json()["sessions"]),1)
        for key in active[:-1]:
            self.assertEqual(self.session(key).status_code,403)
        self.assertEqual(self.session(active[-1]).status_code,200)

    def test_rotation_ends_sessions_clears_pending_code_and_closes_stream(self):
        first,second = self.login(),self.login(keep=True)
        code = self.code()
        with self.c.websocket_connect("ws://127.0.0.1/console/stream",headers={"origin":URL}) as ws:
            ws.send_json({"token":first["X-Admin-Token"]})
            self.assertEqual(ws.receive_json()["role"],"viewer")
            for current,password in (("wrong password",NEW),(OLD,OLD),(OLD,"short")):
                self.assertEqual(self.post("change-password",second,current=current,password=password).status_code,400)
            result = self.post("change-password",second,current=OLD,password=NEW)
            self.assertEqual(result.json(),{"ok":True})
            self.assertEqual(ws.receive()["code"],1008)
        for key in (first,second):
            self.assertEqual(self.session(key).status_code,403)
        self.assertEqual(self.reset(code,"a third passphrase").status_code,400)
        self.assertEqual(self.post("login",name="alex",password=OLD).status_code,403)
        self.assertEqual(self.session(self.login(password=NEW)).status_code,200)

    def test_recovery_only_terminal_and_only_for_enabled_accounts(self):
        self.create("other","admin")
        for auth in (None,self.login(),self.login("other")):
            self.assertEqual(self.post("recovery",auth,name="alex",action="issue").status_code,403)
        code = self.code()
        self.post("operators",ADMIN,action="disable",name="alex")
        self.assertEqual(self.post("recovery",ADMIN,name="alex",action="issue").status_code,409)
        self.post("operators",ADMIN,action="enable",name="alex")
        self.assertEqual(self.reset(code).status_code,400)
        self.assertEqual(self.session(self.login()).status_code,200)

    def test_recovery_is_scoped_cancellable_expiring_and_single_use(self):
        auth = self.login()
        first,second = self.code(),self.code()
        self.assertNotEqual(first,second)
        self.assertEqual(self.reset(first).status_code,400)
        self.assertEqual(self.post("reset-password",name="other",code=second,password=NEW).status_code,400)
        self.post("recovery",ADMIN,name="alex",action="cancel")
        self.assertEqual(self.reset(second).status_code,400)
        old = self.code()
        self.now += 600
        self.assertEqual(self.reset(old).status_code,400)
        code = self.code()
        self.assertEqual(self.reset(code).status_code,200)
        self.assertEqual(self.reset(code,"test password 3").status_code,400)
        self.assertEqual(self.session(auth).status_code,403)
        self.assertEqual(self.post("login",name="alex",password=OLD).status_code,403)
        log = self.session(self.login(password=NEW)).text
        self.assertIn("password_reset",log)
        self.assertNotIn(code,log)
        self.assertNotIn(code,self.c.get(BASE+"operators",headers=ADMIN).text)

    def test_reset_and_change_throttles_are_independent_and_bounded(self):
        auth = self.login()
        code = self.code()
        for _ in range(5):
            self.assertEqual(self.reset("f"*64).status_code,400)
            self.assertEqual(self.post("change-password",auth,current="incorrect old pass",password=NEW).status_code,400)
        self.assertEqual(self.reset(code).status_code,429)
        self.assertEqual(self.post("change-password",auth,current=OLD,password=NEW).status_code,429)
        self.now += 61
        self.assertEqual(self.reset(code).status_code,400)
        self.assertEqual(self.post("change-password",auth,current=OLD,password=NEW).status_code,200)

    def test_recovery_is_ephemeral_and_password_change_is_durable(self):
        self.assertEqual(self.reset(self.code()).status_code,200)
        code = self.code()
        self.c.app.state.mesh.close()
        self.c.close()
        raw = self.path.read_bytes()
        for value in (code,OLD,NEW):
            self.assertNotIn(value.encode(),raw)
        self.c = self.client()
        self.assertEqual(self.reset(code,"another test password").status_code,400)
        self.assertEqual(self.session(self.login(password=NEW)).status_code,200)

    def test_failed_audit_write_rolls_back_password_and_keeps_session(self):
        auth = self.login()
        with patch.object(accounts.Accounts,"record",side_effect=sqlite3.OperationalError("fault")):
            result = self.post("change-password",auth,current=OLD,password=NEW)
            self.assertEqual(result.status_code,503)
        self.assertEqual(self.session(auth).status_code,200)
        self.assertEqual(self.session(self.login()).status_code,200)

    def test_duplicate_headers_bad_shape_and_origins(self):
        auth = self.login()
        r = self.c.post(BASE+"change-password",headers=list(auth.items())*2,json={"current":OLD,"password":NEW})
        self.assertEqual(r.status_code,403)
        self.assertEqual(self.post("change-password",auth,name="other",current=OLD,password=NEW).status_code,400)
        self.assertEqual(self.post("login",name="alex",password=OLD,keepOthers=1).status_code,400)
        self.assertEqual(self.post("reset-password",{"Origin":"https://example.invalid"},name="alex",
                                   code=self.code(),password=NEW).status_code,403)
        self.assertEqual(self.post("security?extra=x",auth,end="others").status_code,400)
        self.assertEqual(self.post("security",auth,end=[]).status_code,400)

    def test_concurrent_redemptions_exactly_one_commits(self):
        mesh = self.c.app.state.mesh
        target = accounts.Accounts(mesh)
        code = target.recovery({"action":"issue","name":"alex"})["code"]
        barrier = threading.Barrier(2,timeout=15)
        original = target.password
        def synchronized(data,salt):
            barrier.wait()
            return original(data,salt)
        def reset(password):
            try:
                target.rotate(dict(name="alex",code=code,password=password))
                return True
            except ProtocolError:
                return False
        with patch.object(target,"password",side_effect=synchronized), ThreadPoolExecutor(max_workers=2) as workers:
            self.assertEqual(sum(workers.map(reset,[NEW,"other test password"])),1)

import tempfile
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from mesh.server import make_app
from mesh.protocol import ProtocolError
from mesh.incidents import LIMIT, HISTORY
from test_mesh import TOKEN, ADMIN

BASE = "http://127.0.0.1"
ORIGIN = {"origin":"chrome-extension://" + "a"*32}
REPORT = {"authorized":True,"codes":["IM-003","IM-001"]}


class Inbox(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "local.sqlite3"
        self.now = 1800000000
        self.start()

    def start(self):
        app = make_app(TOKEN, lambda:self.now, self.db)
        self.mesh = app.state.mesh
        self.c = TestClient(app,base_url=BASE)
        self.addCleanup(self.mesh.close)
        self.addCleanup(self.c.close)

    def pair(self):
        return self.c.post("/console/api/pair",headers=ADMIN,json={"enable":True}).json()["code"]

    def socket(self):
        return self.c.websocket_connect("ws://127.0.0.1/console/handoff",headers=ORIGIN)

    def send(self, code):
        with self.socket() as ws:
            ws.send_json({"code":code})
            self.assertEqual(ws.receive_json(),{"ready":True})
            ws.send_json(REPORT)
            self.assertEqual(ws.receive_json(),{"accepted":True})

    def test_single_use_and_isolation(self):
        self.assertEqual(self.c.post("/console/api/pair",json={"enable":True}).status_code,403)
        key = self.pair()
        self.assertNotIn(key,str(self.mesh.snapshot()))
        self.send(key)
        with self.assertRaises(WebSocketDisconnect):
            self.send(key)
        self.assertFalse(self.mesh.snapshot()["events"])
        self.assertEqual(len(self.mesh.snapshot()["incidents"]),1)
        self.assertNotIn("incidents",self.mesh._aggregate(self.now))
        self.assertNotIn(key.encode(),self.db.read_bytes())

    def test_expiry_rotation_and_origin(self):
        with self.assertRaises(WebSocketDisconnect):
            with self.c.websocket_connect("ws://127.0.0.1/console/handoff",headers={"origin":BASE}):
                self.fail()
        old,key = self.pair(),self.pair()
        with self.assertRaises(WebSocketDisconnect):
            self.send(old)
        self.now += 120
        with self.assertRaises(WebSocketDisconnect):
            self.send(key)
        key = self.pair()
        self.c.post("/console/api/pair",headers=ADMIN,json={"enable":False})
        with self.assertRaises(WebSocketDisconnect):
            self.send(key)

    def test_strict_report_boundary(self):
        for bad in ({"url":"private"},{"authorized":1},{"codes":["IM-H003"]},{"codes":[]},
                    {"codes":[{}]},{"codes":["IM-001"]*2}):
            code=self.pair()
            with self.socket() as ws:
                ws.send_json({"code":code})
                self.assertTrue(ws.receive_json()["ready"])
                ws.send_json(REPORT|bad)
                self.assertEqual(ws.receive()["code"],1008)
        self.assertFalse(self.mesh.snapshot()["incidents"])

    def test_history_and_concurrent_edit(self):
        self.send(self.pair())
        incident = self.mesh.snapshot()["incidents"][0]
        body = dict(id=incident["id"],status="investigating",revision=1)
        def change(data,headers=ADMIN):
            return self.c.post("/console/api/incidents",headers=headers,json=data)
        self.assertEqual(change(body,{}).status_code,403)
        self.assertEqual(change(body|{"status":"resolved"}).status_code,400)
        self.assertEqual(change(body).status_code,200)
        self.assertEqual(change(body).status_code,409)
        self.assertEqual(change(body|{"revision":2,"status":"resolved"}).status_code,200)
        self.mesh.close()
        self.start()
        item = self.mesh.snapshot()["incidents"][0]
        self.assertEqual([e["status"] for e in item["history"]],["open","investigating","resolved"])
        self.assertEqual(change(body|{"revision":3,"status":"open"}).status_code,200)

    def test_failed_storage_keeps_original_revision(self):
        store = self.mesh.incidents
        key = store.receive(REPORT,self.now)
        store.db.execute("PRAGMA query_only=ON")
        with self.assertRaises(ProtocolError) as ctx:
            store.update(dict(id=key,status="investigating",revision=1),self.now,"admin")
        self.assertEqual(ctx.exception.status,503)
        self.assertEqual(store.rows[key]["revision"],1)

    def test_pairing_deadline_checked_at_delivery(self):
        code = self.pair()
        with self.socket() as ws:
            ws.send_json({"code":code})
            self.assertTrue(ws.receive_json()["ready"])
            self.now += 120
            ws.send_json(REPORT)
            self.assertEqual(ws.receive()["code"],1008)
        self.assertFalse(self.mesh.snapshot()["incidents"])

    def test_capacity_keeps_active_work(self):
        store = self.mesh.incidents
        ids=[store.receive(REPORT,self.now) for _ in range(LIMIT)]
        with self.assertRaises(ProtocolError):
            store.receive(REPORT,self.now)
        self.assertEqual(self.c.post("/console/api/pair",headers=ADMIN,json={"enable":True}).status_code,409)
        for i,action in enumerate(["investigating","resolved","open"]*6+["investigating","resolved"],1):
            store.update(dict(id=ids[1],status=action,revision=i),self.now,"admin")
        self.assertEqual(len(store.rows[ids[1]]["history"]),HISTORY)
        store.receive(REPORT,self.now)
        self.assertIn(ids[0],store.rows)
        self.assertNotIn(ids[1],store.rows)

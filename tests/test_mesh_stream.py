import unittest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from mesh.server import make_app
from test_mesh import Signer, TOKEN

class Streams(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        app = make_app(TOKEN, lambda: self.now)
        self.client = TestClient(app, base_url="http://127.0.0.1")
        self.mesh = app.state.mesh
        self.peer = Signer(self.mesh.mesh_id, lambda: self.now)
        self.mesh.command("register", self.peer.registration())
        self.grant()

    def grant(self, read=True):
        self.mesh.command("consent", self.peer.sign("consent", dict(
            publish=True, read=read, until=self.now+30)))
        self.epoch = self.peer.seq

    def sign(self, kind="subscribe"):
        return self.peer.sign(kind, {"consentSeq":self.epoch})

    def connect(self):
        return self.client.websocket_connect("ws://127.0.0.1/v1/stream")

    def denied(self, auth):
        with self.connect() as ws:
            ws.send_json(auth)
            self.assertEqual(ws.receive()["code"],1008)

    def test_replay_and_purpose(self):
        self.denied(self.sign("read"))
        auth = self.sign()
        with self.connect() as ws:
            ws.send_json(auth)
            self.assertNotIn("agents",ws.receive_json())
        self.denied(auth)

    def test_denied_scope(self):
        self.grant(False)
        self.denied(self.sign())

    def test_expiry(self):
        with self.connect() as ws:
            ws.send_json(self.sign())
            ws.receive_json()
            self.now += 30
            self.assertEqual(ws.receive()["code"],1008)

    def test_epoch_change(self):
        with self.connect() as ws:
            ws.send_json(self.sign())
            ws.receive_json()
            self.grant()
            self.assertEqual(ws.receive()["code"],1008)

    def test_revocation(self):
        with self.connect() as ws:
            ws.send_json(self.sign())
            ws.receive_json()
            self.mesh.revoke(self.peer.name)
            self.assertEqual(ws.receive()["code"],1008)

    def test_origins(self):
        for path, origin in [("/console/stream","http://evil.invalid"),("/v1/stream","http://testserver")]:
            with self.assertRaises(WebSocketDisconnect):
                with self.client.websocket_connect("ws://127.0.0.1"+path,headers={"origin":origin}):
                    self.fail()

    def test_read_only(self):
        with self.connect() as ws:
            ws.send_json(self.sign())
            ws.receive_json()
            ws.send_json({})
            self.assertEqual(ws.receive()["code"],1008)

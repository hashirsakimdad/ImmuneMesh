"""Operator activity must reflect committed operations only."""
import unittest

from fastapi.testclient import TestClient
from mesh.server import make_app
from test_mesh import Signer, TOKEN


class ActivityTests(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        app = make_app(TOKEN, lambda: self.now)
        self.mesh = app.state.mesh
        self.client = TestClient(app, base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)
        self.peer = Signer(self.mesh.mesh_id, lambda: self.now)

    def grant(self):
        self.mesh.command("register", self.peer.registration())
        self.mesh.command("consent", self.peer.sign("consent", dict(
            publish=True, read=True, until=self.now+300)))

    def test_demo_order_expiry_and_privacy(self):
        demo = self.mesh.seed_demo()
        self.assertEqual([e["kind"] for e in demo["events"]],
                         ["register", "consent", "publish"]*2 + ["register", "consent", "read"])
        self.assertEqual([e["id"] for e in demo["events"]], list(range(1,10)))
        for e in demo["events"]:
            self.assertEqual(set(e), {"at", "id", "agentId", "kind"})
        self.assertEqual(sorted(demo["agentStatus"].values()), ["active", "active", "idle"])
        self.now += 121
        s = self.mesh.snapshot()
        self.assertEqual([e["kind"] for e in s["events"][9:]], ["publication-expired"]*2)
        self.assertEqual(s["events"][-1]["at"], self.now-1)
        self.assertEqual(set(s["agentStatus"].values()), {"idle"})
        self.assertEqual(s, self.mesh.snapshot())
        self.now += 180
        self.assertEqual([e["kind"] for e in self.mesh.snapshot()["events"][11:]], ["consent-expired"]*3)

    def test_revoke_cancels_expiries_and_is_idempotent(self):
        self.grant()
        self.mesh.command("publish", self.peer.sign("publish", dict(
            consentSeq=2, basis="synthetic-lab", indicatorIds=["IM-003"])))
        self.mesh.revoke(self.peer.name)
        self.mesh.revoke(self.peer.name)
        self.now += 500
        s = self.mesh.snapshot()
        self.assertEqual(s["agentStatus"][self.peer.name], "revoked")
        self.assertEqual([e["kind"] for e in s["events"]], ["register","consent","publish","revoke"])

    def test_operator_only_and_bounded(self):
        self.grant()
        for _ in range(140):
            response = self.mesh.command("read", self.peer.sign("read", {"consentSeq":2}))
        self.assertNotIn("events", response)
        self.assertNotIn("agentStatus", response)
        self.assertEqual(self.client.get("/console/api/snapshot").status_code,403)
        with self.client.websocket_connect("ws://127.0.0.1/console/stream",
                headers={"origin":"http://127.0.0.1"}) as ws:
            ws.send_json({"token": TOKEN})
            s = ws.receive_json()
            self.assertEqual([e["id"] for e in s["events"]],list(range(15,143)))

    def test_real_peer_stream_last_close_and_recovery(self):
        self.grant()
        def connect():
            return self.client.websocket_connect("ws://127.0.0.1/v1/stream")
        def subscribe(ws):
            ws.send_json(self.peer.sign("subscribe", {"consentSeq":2}))
            result = ws.receive_json()
            self.assertNotIn("events",result)
            self.assertNotIn("agentStatus",result)
        with connect() as first:
            subscribe(first)
            with connect() as second:
                subscribe(second)
            self.assertEqual(self.mesh.snapshot()["agentStatus"][self.peer.name], "active")
        s = self.mesh.snapshot()
        self.assertEqual(s["agentStatus"][self.peer.name], "disconnected")
        self.assertEqual([e["kind"] for e in s["events"]][-3:], ["subscribe","subscribe","disconnect"])
        self.mesh.command("read", self.peer.sign("read", {"consentSeq":2}))
        self.assertEqual(self.mesh.snapshot()["agentStatus"][self.peer.name], "idle")

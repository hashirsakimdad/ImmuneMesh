import unittest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from mesh.resources import Resources
from mesh.server import make_app

TOKEN = "a" * 40

class ResourceTests(unittest.TestCase):
    def test_slots_release_on_error(self):
        r = Resources(1, 1)
        with self.assertRaises(RuntimeError):
            with r.slot("http") as ok:
                self.assertTrue(ok)
                with r.slot("http") as other:
                    self.assertFalse(other)
                raise RuntimeError()
        self.assertEqual(r.snapshot()["http"], dict(limit=1, active=0, peak=1, admitted=1, rejected=1))

    def test_http_limit_and_admin_metrics(self):
        app = make_app(TOKEN, http_limit=1)
        with TestClient(app, base_url="http://localhost") as c:
            with app.state.resources.slot("http"):
                self.assertEqual(c.get("/v1/info").status_code, 503)
            self.assertEqual(c.get("/console/api/resources").status_code, 403)
            data = c.get("/console/api/resources", headers={"x-admin-token": TOKEN}).json()
            self.assertEqual(data["http"]["rejected"], 1)

    def test_stream_capacity_and_recovery(self):
        app = make_app(TOKEN, stream_limit=1)
        with TestClient(app, base_url="http://localhost") as c:
            headers = {"origin": "http://localhost"}
            with c.websocket_connect("ws://localhost/console/stream", headers=headers) as ws:
                ws.send_json({"token": TOKEN})
                ws.receive_json()
                with self.assertRaises(WebSocketDisconnect):
                    with c.websocket_connect("ws://localhost/console/stream", headers=headers):
                        pass
            with c.websocket_connect("ws://localhost/console/stream", headers=headers) as ws:
                ws.send_json({"token": TOKEN})
                ws.receive_json()
            self.assertEqual(app.state.resources.snapshot()["stream"]["rejected"], 1)

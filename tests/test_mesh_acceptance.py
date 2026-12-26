import unittest
from fastapi.testclient import TestClient
from mesh.acceptance import complete, test_app as guided_app
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN


class GuidedAcceptance(unittest.TestCase):
    def test_fixture_never_exposed_on_regular_console(self):
        with TestClient(make_app(TOKEN),base_url="http://127.0.0.1") as client:
            self.assertEqual(client.get("/console/fixture").status_code,404)

    def test_expected_journey_only(self):
        app=guided_app(TOKEN)
        self.assertIsNone(app.state.mesh.registry)
        with TestClient(app,base_url="http://127.0.0.1") as client:
            page=client.get("/console/fixture")
            self.assertEqual(page.status_code,200)
            self.assertNotIn(TOKEN,page.text)
            self.assertNotIn("<script",page.text)
            self.assertFalse(complete(app.state.mesh.snapshot()))
            code=client.post("/console/api/pair",json={"enable":True},headers=ADMIN).json()["code"]
            with client.websocket_connect("ws://127.0.0.1/console/handoff",
                                          headers={"origin":"chrome-extension://"+"b"*32}) as ws:
                ws.send_json({"code":code})
                self.assertTrue(ws.receive_json()["ready"])
                ws.send_json({"authorized":True,"codes":["IM-001"]})
                self.assertTrue(ws.receive_json()["accepted"])
            item=app.state.mesh.snapshot()["incidents"][0]
            for rev,step in enumerate(("investigating","resolved"),1):
                self.assertFalse(complete(app.state.mesh.snapshot()))
                client.post("/console/api/incidents",headers=ADMIN,
                            json={"id":item["id"],"revision":rev,"status":step}).raise_for_status()
            state=app.state.mesh.snapshot()
            self.assertTrue(complete(state))
            self.assertFalse(complete({"incidents":[state["incidents"][0]|{"codes":["IM-002"]}]}))
            self.assertFalse(complete({"incidents":state["incidents"]*2}))

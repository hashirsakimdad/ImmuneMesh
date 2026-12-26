import unittest
from fastapi.testclient import TestClient
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN


class AccessTests(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        self.app = make_app(TOKEN,lambda:self.now)
        self.c = TestClient(self.app,base_url="http://127.0.0.1")
        self.addCleanup(self.c.close)

    def issue(self, role="viewer", action="issue"):
        r=self.c.post("/console/api/access",headers=ADMIN,json=dict(role=role,action=action))
        self.assertEqual(r.status_code,200)
        return {"X-Admin-Token":r.json()["token"]}

    def test_readers_cannot_administer(self):
        for role in ("viewer","analyst"):
            auth=self.issue(role)
            snapshot=self.c.get("/console/api/snapshot",headers=auth).json()
            self.assertEqual(snapshot["role"],role)
            self.assertNotIn(auth["X-Admin-Token"],str(snapshot))
            for path in ("access","demo","pair"):
                self.assertEqual(self.c.post("/console/api/"+path,headers=auth,json={}).status_code,403)
            self.assertEqual(self.c.delete("/console/api/agents/unknown",headers=auth).status_code,403)
            self.assertEqual(self.c.post("/v1/register",headers=auth,json={}).status_code,403)
            self.assertEqual(self.c.get("/console/api/trust",headers=auth).status_code,200)

    def test_analyst_only_and_attribution(self):
        mesh=self.app.state.mesh
        key=mesh.incidents.receive({"authorized":True,"codes":["IM-005"]},self.now)
        change=dict(id=key,status="investigating",revision=1)
        review=dict(meshId=mesh.mesh_id,target="case:false-majority:H01",status="flagged")
        for path,data in [("reviews",review),("incidents",change)]:
            url="/console/api/"+path
            self.assertEqual(self.c.post(url,json=data,headers=self.issue()).status_code,403)
            result=self.c.post(url,json=data,headers=self.issue("analyst")).json()
            self.assertEqual(result["role"],"analyst")
        self.assertEqual(result["incidents"][0]["history"][-1]["role"],"analyst")

    def test_replacement_expiry_and_stream_revocation(self):
        first=self.issue()
        second=self.issue()
        self.assertEqual(self.c.get("/console/api/snapshot",headers=first).status_code,403)
        with self.c.websocket_connect("ws://127.0.0.1/console/stream",headers={"Origin":"http://127.0.0.1"}) as ws:
            ws.send_json({"token":second["X-Admin-Token"]})
            self.assertEqual(ws.receive_json()["role"],"viewer")
            self.issue(action="revoke")
            self.assertEqual(ws.receive()["code"],1008)
        analyst=self.issue("analyst")
        self.now+=3600
        self.assertEqual(self.c.get("/console/api/snapshot",headers=analyst).status_code,403)
        self.assertEqual(self.c.get("/console/api/snapshot",headers=ADMIN).status_code,200)

    def test_role_validation_and_duplicate_tokens(self):
        for role in ("admin","",{},True):
            r=self.c.post("/console/api/access",headers=ADMIN,json=dict(role=role,action="issue"))
            self.assertEqual(r.status_code,400)
        r=self.c.get("/console/api/snapshot",headers=[("x-admin-token",TOKEN)]*2)
        self.assertEqual(r.status_code,403)

    def test_ambiguous_origin_is_rejected(self):
        headers=[("origin","http://127.0.0.1"),("origin","http://localhost"),("x-admin-token",TOKEN)]
        self.assertEqual(self.c.get("/console/api/snapshot",headers=headers).status_code,400)

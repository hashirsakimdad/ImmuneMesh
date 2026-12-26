"""Actual HTTP smoke test for the local console and persistent restart.

Uses a disposable database, a random loopback port and a random admin token.
Does not require Chromium or access external networks.
"""
import os
from contextlib import closing
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time

import httpx
import json
from websockets.sync.client import connect as websocket_connect

ROOT = Path(__file__).resolve().parents[1]


def run_server(db, token):
    return subprocess.Popen([sys.executable, "-m", "mesh.server"], cwd=ROOT,
        env=os.environ | {"IMMUNEMESH_NOTIFICATIONS":"off","IMMUNEMESH_DB":str(db),"IMMUNEMESH_PORT":"0","IMMUNEMESH_ADMIN_TOKEN":token},
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def stop(process):
    process.terminate()
    try:
        process.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.communicate()


def connect(process):
    line = process.stdout.readline().strip()
    assert line.startswith("MESH_PORT="), "Server did not report its bound port"
    base = "http://127.0.0.1:" + line.split("=",1)[1]
    client = httpx.Client(base_url=base, trust_env=False, timeout=5)
    for _ in range(40):
        try:
            if client.get("/v1/info").status_code == 200:
                return client, base
        except httpx.TransportError:
            time.sleep(.1)
    client.close()
    raise RuntimeError("Local server startup failed")


def check():
    with tempfile.TemporaryDirectory() as temp:
        db = Path(temp) / "registry.sqlite3"
        token = secrets.token_hex(32)
        first = run_server(db, token)
        try:
            client, base = connect(first)
            with closing(client):
                auth = {"X-Admin-Token": token, "Origin":base, "Sec-Fetch-Site":"same-origin"}
                for path in ("/console/", "/console/dashboard.css", "/console/dashboard.js", "/console/decisions.js",
                             "/console/incidents.js", "/console/reports.js"):
                    r = client.get(path)
                    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
                    assert token not in r.text
                assert client.get("/console/api/snapshot").status_code == 403
                assert client.get("/v1/info",headers={"Origin":base}).status_code == 403
                url = base.replace("http:", "ws:") + "/console/stream"
                with websocket_connect(url, origin=base, proxy=None) as socket:
                    socket.send(json.dumps({"token":token}))
                    assert json.loads(socket.recv(timeout=3))["registeredAgents"] == 0
                    demo = client.post("/console/api/demo", headers=auth, json={"userAuthorized":True})
                    demo.raise_for_status()
                    update = json.loads(socket.recv(timeout=3))
                    assert update["registeredAgents"] == 3
                    assert update["events"] == demo.json()["events"]
                    assert len(update["events"]) == 9 and update["events"][-1]["kind"] == "read"
                    assert sorted(update["agentStatus"].values()) == ["active", "active", "idle"]
                    print("PASS: real operator WebSocket seed update")
                    assert update["decisionEvidence"]["9"]["grant"] == 2
                    for action in ("flagged", "clear"):
                        review = {"meshId":update["meshId"], "target":"event:9", "status":action}
                        result = client.post("/console/api/reviews", headers=auth, json=review)
                        result.raise_for_status()
                        frame = json.loads(socket.recv(timeout=3))
                        assert frame["reviews"] == ({"event:9":"flagged"} if action == "flagged" else {})
                        assert frame["events"] == update["events"]
                    print("PASS: real operator WebSocket review and undo without new events")
                    pair = client.post("/console/api/pair",headers=auth,json={"enable":True}).json()
                    extension = "chrome-extension://" + "a"*32
                    with websocket_connect(url.replace("/stream","/handoff"), origin=extension, proxy=None) as bridge:
                        bridge.send(json.dumps({"code":pair["code"]}))
                        assert bridge.recv(timeout=3) == '{"ready":true}'
                        bridge.send(json.dumps({"codes":["IM-003"],"authorized":True}))
                        assert bridge.recv(timeout=3) == '{"accepted":true}'
                    for _ in range(3):
                        frame = json.loads(socket.recv(timeout=3))
                        assert pair["code"] not in str(frame)
                        if frame["incidents"]:
                            break
                    item=frame["incidents"][0]
                    assert item["codes"] == ["IM-003"] and frame["events"] == update["events"]
                    def delegate(role):
                        result=client.post("/console/api/access",headers=auth,json={"action":"issue","role":role})
                        result.raise_for_status()
                        return auth | {"X-Admin-Token":result.json()["token"]}
                    viewer, analyst = delegate("viewer"),delegate("analyst")
                    action = {"id":item["id"],"status":"investigating","revision":1}
                    endpoint = "/console/api/incidents"
                    assert client.post(endpoint,headers=viewer,json=action).status_code == 403
                    changed=client.post(endpoint,headers=analyst,json=action)
                    changed.raise_for_status()
                    frame=json.loads(socket.recv(timeout=3))
                    assert frame["incidents"] == changed.json()["incidents"]
                    assert frame["incidents"][0]["history"][-1]["role"] == "analyst"
                    print("PASS: local extension protocol, live notification, viewer restriction and analyst update.")
                credentials = {"name":"case.reviewer", "password":secrets.token_urlsafe(20)}
                created = client.post("/console/api/operators",headers=auth,
                    json=credentials|{"action":"create","role":"analyst"})
                created.raise_for_status()
                assert credentials["password"] not in created.text
                result = client.post("/console/api/login",json=credentials)
                result.raise_for_status()
                user = {"X-Admin-Token":result.json()["token"]}
                row = changed.json()["incidents"][0]
                case = {"id":row["id"],"revision":row["revision"],"version":0}
                changed = client.post("/console/api/priority",headers=user,json=case|{"label":"urgent"})
                changed.raise_for_status()
                case["version"] = 1
                preview = case|{"channel":"email"}
                assert client.post("/console/api/notify",headers=user,json=preview).status_code==403
                message = client.post("/console/api/notify",headers=auth,json=preview).json()
                assert message["confirmation"] is None and "urgent" in message["message"]
                assert "IM-003" not in message["message"]
                print("PASS: named login, analyst priority, admin-only redacted preview and disabled delivery.")
                s = demo.json()
                assert (s["registeredAgents"], s["activePublishingAgents"]) == (3, 2)
                assert client.get("/console/api/trust").status_code == 403
                trust = client.get("/console/api/trust", headers=auth)
                trust.raise_for_status()
                outcomes = {case["scenarioId"]:case for case in trust.json()["scenarios"]}
                assert outcomes["false-majority"]["weighted"]["correct"] == 12
                assert outcomes["behavior-shift"]["weighted"]["incorrect"] == 12
                assert outcomes["sparse-history"]["weighted"]["abstained"] == 12
                explanation = client.get("/console/api/trust?explain=1", headers=auth)
                explanation.raise_for_status()
                assert sum(len(scenario["decisions"]) for scenario in explanation.json()["scenarios"]) == 36
                assert explanation.json()["scenarios"][0]["decisions"][0]["trace"]["weighted"]["no"] == "17/9"
                after_trust = client.get("/console/api/snapshot",headers=auth).json()
                assert after_trust["agents"] == s["agents"]
                print("PASS: actual HTTP trust evaluation, admin authentication and registry isolation.")
                assert client.get("/console/api/memory").status_code == 403
                memory = client.get("/console/api/memory",headers=auth)
                memory.raise_for_status()
                temporal = {case["scenarioId"]:case for case in memory.json()["scenarios"]}
                assert temporal["shift-recovery"]["adaptive"]["correct"] == 21
                assert temporal["feedback-gap"]["adaptive"]["abstained"] == 15
                assert temporal["noisy-stable"]["driftAlerts"] == 1
                assert client.get("/console/api/snapshot",headers=auth).json()["agents"] == s["agents"]
                print("PASS: actual HTTP memory evaluation, authentication and registry isolation.")


                name = next(a["agentId"] for a in s["agents"] if a["publishing"])
                r = client.delete("/console/api/agents/" + name, headers=auth)
                r.raise_for_status()
                assert (r.json()["revokedAgents"],r.json()["activePublishingAgents"]) == (1,1)
                assert r.json()["events"][-1]["kind"] == "revoke"
                assert r.json()["agentStatus"][name] == "revoked"
                old_mesh = s["meshId"]
                print("PASS: real HTTP assets, authentication, synthetic seed, and revocation.")
        finally:
            stop(first)
        second = run_server(db, token)
        try:
            client, base = connect(second)
            with closing(client):
                r = client.get("/console/api/snapshot",headers={"X-Admin-Token":token})
                r.raise_for_status()
                s = r.json()
                assert s["meshId"] != old_mesh
                assert (s["registeredAgents"],s["revokedAgents"],s["activePublishingAgents"]) == (3,1,0)
                assert not s["indicators"] and not s["events"]
                assert s["incidents"] == changed.json()["incidents"]
                assert client.get("/console/api/snapshot",headers={"X-Admin-Token":analyst["X-Admin-Token"]}).status_code == 403
                assert client.get("/console/api/snapshot",headers=user).status_code == 403
                login = client.post("/console/api/login",json=credentials).json()
                assert login["role"]=="analyst" and login["token"]!=user["X-Admin-Token"]
                assert s["incidents"][0]["priority"]["label"]=="urgent"
                print("PASS: accounts and priority survived restart, previous session rejected.")
                print("PASS: incidents survived restart and temporary access expired.")
                print("PASS: registry survived real process restart; live publications cleared.")
        finally:
            stop(second)


if __name__ == "__main__":
    check()

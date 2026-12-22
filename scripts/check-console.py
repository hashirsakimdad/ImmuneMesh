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
        env=os.environ | {"IMMUNEMESH_DB":str(db),"IMMUNEMESH_PORT":"0","IMMUNEMESH_ADMIN_TOKEN":token},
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
                for path in ("/console/", "/console/dashboard.css", "/console/dashboard.js"):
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
                    assert json.loads(socket.recv(timeout=3))["registeredAgents"] == 3
                    print("PASS: real operator WebSocket seed update")
                s = demo.json()
                assert (s["registeredAgents"], s["activePublishingAgents"]) == (3, 2)
                assert client.get("/console/api/trust").status_code == 403
                trust = client.get("/console/api/trust", headers=auth)
                trust.raise_for_status()
                outcomes = {case["scenarioId"]:case for case in trust.json()["scenarios"]}
                assert outcomes["false-majority"]["weighted"]["correct"] == 12
                assert outcomes["behavior-shift"]["weighted"]["incorrect"] == 12
                assert outcomes["sparse-history"]["weighted"]["abstained"] == 12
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
                assert not s["indicators"]
                print("PASS: registry survived real process restart; live publications cleared.")
        finally:
            stop(second)


if __name__ == "__main__":
    check()

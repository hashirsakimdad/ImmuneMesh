"""Bounded loopback acceptance check; starts its own disposable service.
No target argument, external requests, or production data.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import statistics
import subprocess
import sys
import tempfile
import time

import httpx
from websockets.exceptions import InvalidStatus
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[1]


def run():
    with tempfile.TemporaryDirectory() as temp, ExitStack() as stack:
        token = secrets.token_hex(32)
        log = Path(temp) / "server.log"
        output = stack.enter_context(log.open("w"))
        process = subprocess.Popen(
            [sys.executable, "-m", "mesh.server"], cwd=ROOT,
            env=os.environ | {"IMMUNEMESH_DB": str(Path(temp) / "registry.sqlite3"),
                              "IMMUNEMESH_PORT": "0", "IMMUNEMESH_ADMIN_TOKEN": token},
            stdout=output, stderr=output)
        try:
            # Allow cold Python imports on constrained runners before measuring load.
            for _ in range(900):
                if process.poll() is not None:
                    raise RuntimeError("Disposable server exited")
                lines = log.read_text().splitlines()
                if lines and lines[0].startswith("MESH_PORT="):
                    base = "http://127.0.0.1:" + lines[0].split("=", 1)[1]
                    break
                time.sleep(.05)
            else:
                raise RuntimeError("Disposable server did not report port")
            with httpx.Client(base_url=base, trust_env=False, timeout=3) as client:
                for _ in range(100):
                    try:
                        if client.get("/v1/info").status_code == 200:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(.05)
                else:
                    raise RuntimeError("Disposable server did not become ready")
                auth = {"X-Admin-Token": token}
                client.post("/console/api/demo", headers=auth,
                            json={"userAuthorized": True}).raise_for_status()
                url = base.replace("http:", "ws:") + "/console/stream"

                # Exercise the browser inbox while the register is non-empty.
                for _ in range(12):
                    pair = client.post("/console/api/pair",headers=auth,json={"enable":True}).json()
                    with connect(url.replace("/stream","/handoff"),origin="chrome-extension://"+"a"*32,
                                 proxy=None,open_timeout=3) as ws:
                        ws.send(json.dumps({"code":pair["code"]}))
                        assert json.loads(ws.recv(timeout=3)) == {"ready":True}
                        ws.send(json.dumps({"authorized":True,"codes":["IM-001","IM-005"]}))
                        assert json.loads(ws.recv(timeout=3)) == {"accepted":True}

                def stream():
                    ws = connect(url, origin=base, proxy=None, open_timeout=3, close_timeout=2)
                    try:
                        ws.send(json.dumps({"token": token}))
                        assert json.loads(ws.recv(timeout=3))["registeredAgents"] == 3
                    except BaseException:
                        ws.close()
                        raise
                    return ws

                with ExitStack() as streams:
                    for _ in range(16):
                        streams.enter_context(stream())
                    try:
                        with connect(url, origin=base, proxy=None, open_timeout=3, close_timeout=2):
                            raise AssertionError("Excess stream admitted")
                    except InvalidStatus as error:
                        assert error.response.status_code == 403
                    stats = client.get("/console/api/resources", headers=auth).json()
                    assert stats["stream"]["active"] == stats["stream"]["limit"] == 16
                    assert stats["stream"]["rejected"] == 1

                    def worker(_):
                        latencies = []
                        with httpx.Client(base_url=base, trust_env=False, timeout=5) as peer:
                            for _ in range(12):
                                start = time.perf_counter()
                                response = peer.get("/console/api/snapshot", headers=auth)
                                latencies.append((time.perf_counter() - start) * 1000)
                                assert response.status_code == 200
                                assert response.json()["activePublishingAgents"] == 2
                                assert len(response.json()["incidents"]) == 12
                        return latencies

                    start = time.perf_counter()
                    with ThreadPoolExecutor(max_workers=8) as pool:
                        latencies = sorted(t for batch in pool.map(worker, range(8)) for t in batch)
                    elapsed = time.perf_counter() - start
                    peak = client.get("/console/api/resources", headers=auth).json()["http"]["peak"]
                    assert 1 <= peak <= 32
                for _ in range(50):
                    stats = client.get("/console/api/resources", headers=auth).json()
                    if stats["stream"]["active"] == 0:
                        break
                    time.sleep(.1)
                else:
                    raise AssertionError("Stream slots did not recover")
                with stream():
                    pass
                return {"basis": "synthetic-local-disposable-service",
                        "incident_reports": 12, "http_workers": 8, "http_requests": len(latencies),
                        "http_successes": len(latencies),
                        "http_requests_per_second": round(len(latencies) / elapsed, 2),
                        "http_median_ms": round(statistics.median(latencies), 3),
                        "http_p95_ms": round(latencies[91], 3),
                        "http_peak_handlers": peak, "stream_limit": 16,
                        "excess_stream_rejected": True, "stream_recovery": True,
                        "limitations": "Single host, fixed read workload, SQLite-backed demo; no public targets."}
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))

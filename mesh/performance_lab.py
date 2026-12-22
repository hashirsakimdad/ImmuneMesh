"""Bounded, offline synthetic registry benchmark; no external targets."""
import base64
import json
import statistics
import time
import tracemalloc
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from .server import Mesh, MAX_AGENTS
from .protocol import agent_id, signed_bytes

def encode(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")

def run():
    results = []
    for count in (1, 16, MAX_AGENTS):
        mesh = Mesh(time.time)
        tracemalloc.start()
        started = time.perf_counter()
        for _ in range(count):
            key = Ed25519PrivateKey.generate()
            public = key.public_key().public_bytes_raw()
            name = agent_id(public)
            for seq, kind, payload in (
                (1, "register", {"publicKey": encode(public)}),
                (2, "consent", {"publish": True, "read": True, "until": int(time.time()) + 300}),
                (3, "publish", {"consentSeq": 2, "basis": "synthetic-lab", "indicatorIds": ["IM-003"]}),
            ):
                now = int(time.time())
                c = dict(version=1, meshId=mesh.mesh_id, type=kind, agentId=name,
                         seq=seq, issuedAt=now, expiresAt=now+60, payload=payload)
                c["signature"] = encode(key.sign(signed_bytes(c)))
                mesh.command(kind, c)
        elapsed = time.perf_counter() - started
        latencies = []
        for _ in range(100):
            start = time.perf_counter_ns()
            snapshot = mesh.snapshot()
            latencies.append((time.perf_counter_ns() - start)/1e6)
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        assert snapshot["activePublishingAgents"] == count
        results.append(dict(agents=count, signed_commands=3*count,
                            setup_commands_per_second=round(3*count/elapsed, 1),
                            snapshot_median_ms=round(statistics.median(latencies), 3),
                            snapshot_p95_ms=round(sorted(latencies)[94], 3),
                            python_peak_bytes=peak))
        mesh.close()
    return {"basis": "synthetic-in-process-memory", "results": results,
            "limitations": "Sequential, includes signing; Python allocations only; excludes HTTP, SQLite and browser."}

if __name__ == "__main__":
    print(json.dumps(run(), indent=2))

"""In-memory, loopback-only synthetic mesh HTTP service; not a production server."""
import hmac
import os
import secrets
import socket
import threading
import time
from collections import Counter
from dataclasses import dataclass

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .protocol import ProtocolError, check, decode, matches, unique_json, validate, verify

MAX_BODY = 4096
MAX_AGENTS = 64


@dataclass
class Agent:
    key: bytes
    seq: int
    consent_seq: int = 0
    publish: bool = False
    read: bool = False
    until: int = 0
    revoked: bool = False
    indicators: tuple = ()
    publication_until: int = 0


class Mesh:
    def __init__(self, clock):
        self.clock = clock
        self.mesh_id = secrets.token_hex(16)
        self.agents = {}
        self.lock = threading.RLock()

    def command(self, kind, raw):
        with self.lock:
            now = int(self.clock())
            c = validate(raw, kind, self.mesh_id, now)
            name, p, seq = c["agentId"], c["payload"], c["seq"]
            a = self.agents.get(name)
            if kind == "register":
                key = decode(p["publicKey"], 32)
                verify(c, key)
                check(a is None, "identity_already_registered", 409)
                check(len(self.agents) < MAX_AGENTS, "registry_full", 429)
                self.agents[name] = Agent(key, seq)
                return {"status": "registered", "agentId": name}
            check(a is not None and not a.revoked, "unknown_or_revoked_agent", 403)
            verify(c, a.key)
            check(seq > a.seq, "replay_or_out_of_order", 409)
            if kind == "consent":
                a.consent_seq = seq
                a.publish, a.read, a.until = p["publish"], p["read"], p["until"]
                a.indicators, a.publication_until = (), 0
                result = {"status": "consent_updated", "consentSeq": seq}
            else:
                check(now < a.until and p["consentSeq"] == a.consent_seq,
                      "consent_required_or_stale", 403)
                if kind == "publish":
                    check(a.publish, "publish_consent_required", 403)
                    a.indicators = tuple(p["indicatorIds"])
                    a.publication_until = min(a.until, now + 120)
                    result = {"status": "accepted", "indicatorCount": len(a.indicators)}
                else:
                    check(a.read, "read_consent_required", 403)
                    counts, active = Counter(), 0
                    for peer in self.agents.values():
                        if not peer.revoked and peer.publish and now < min(peer.until, peer.publication_until):
                            counts.update(peer.indicators)
                            active += 1
                    result = {
                        "basis": "synthetic-lab",
                        "interpretation": "Counts of registered identities, not verified incidents or independent peers.",
                        "activePublishingAgents": active,
                        "indicators": [{"indicatorId": i, "agents": counts[i]} for i in sorted(counts)],
                    }
            a.seq = seq
            return result

    def revoke(self, name):
        with self.lock:
            check(matches(name, r"a-[a-f0-9]{64}"), "invalid_agent")
            a = self.agents.get(name)
            check(a is not None, "unknown_agent", 404)
            a.revoked = True
            a.publish, a.read, a.until = False, False, 0
            a.indicators, a.publication_until = (), 0
            return {"status": "revoked"}


def make_app(admin_token, clock=time.time):
    if not isinstance(admin_token, str) or len(admin_token) < 32 or not admin_token.isascii():
        raise ValueError("A fresh, randomly generated ASCII admin token of at least 32 characters is required")
    mesh = Mesh(clock)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    app.state.mesh = mesh

    @app.exception_handler(ProtocolError)
    async def protocol_error(request, exc):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.middleware("http")
    async def local_only(request, call_next):
        if "origin" in request.headers:
            return JSONResponse({"error": "browser_origin_not_allowed"}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def admin(request):
        # ASCII bytes avoid exceptions from user-controlled header characters.
        supplied = request.headers.get("x-admin-token", "").encode("latin-1")
        check(hmac.compare_digest(supplied, admin_token.encode("ascii")), "admin_required", 403)

    async def body(request):
        check(request.headers.get("content-type", "").lower() == "application/json", "json_required", 415)
        data = bytearray()
        async for chunk in request.stream():
            check(len(data) + len(chunk) <= MAX_BODY, "body_too_large", 413)
            data.extend(chunk)
        return unique_json(data)

    @app.get("/v1/info")
    def info():
        return {"version": 1, "meshId": mesh.mesh_id, "basis": "synthetic-lab",
                "maxAgents": MAX_AGENTS, "commandTtlSeconds": 60,
                "consentTtlSeconds": 600, "publicationTtlSeconds": 120}

    @app.post("/v1/register")
    async def register(request: Request):
        admin(request)
        return mesh.command("register", await body(request))

    @app.post("/v1/consent")
    async def consent(request: Request):
        return mesh.command("consent", await body(request))

    @app.post("/v1/publish")
    async def publish(request: Request):
        return mesh.command("publish", await body(request))

    @app.post("/v1/summary")
    async def summary(request: Request):
        return mesh.command("read", await body(request))

    @app.delete("/v1/agents/{agent_id}")
    def revoke(agent_id: str, request: Request):
        admin(request)
        return mesh.revoke(agent_id)

    return app


def main():
    import uvicorn
    app = make_app(os.environ.get("IMMUNEMESH_ADMIN_TOKEN"))
    port = int(os.environ.get("IMMUNEMESH_PORT", "8767"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
        sock.listen()
        print(f"MESH_PORT={sock.getsockname()[1]}", flush=True)
        config = uvicorn.Config(app, host="127.0.0.1", port=sock.getsockname()[1],
                               access_log=False, log_level="warning", proxy_headers=False)
        uvicorn.Server(config).run(sockets=[sock])


if __name__ == "__main__":
    main()

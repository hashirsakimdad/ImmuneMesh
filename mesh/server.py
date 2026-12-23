"""Loopback-only synthetic mesh HTTP service and operator console."""
import asyncio
import base64
import hmac
import os
import secrets
import socket
import sqlite3
import threading
import time
from collections import Counter
from dataclasses import dataclass, replace
from contextlib import asynccontextmanager
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, FileResponse, RedirectResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .protocol import ProtocolError, agent_id, check, decode, matches, signed_bytes, unique_json, validate, verify
from .registry import Registry
from .streams import install_streams
from .resources import Resources
from .trust_lab import run_lab
from .memory_lab import run_memory_lab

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
    def __init__(self, clock, database=None):
        self.clock = clock
        self.mesh_id = secrets.token_hex(16)
        self.lock = threading.RLock()
        # Purged identities stay barred until restart, when a new mesh ID
        # invalidates every command they signed.
        self.purged = set()
        self.registry = Registry(database, MAX_AGENTS) if database is not None else None
        self.agents = {name: Agent(*row) for name, row in self.registry.rows.items()} if self.registry else {}

    def close(self):
        with self.lock:
            if self.registry:
                self.registry.close()

    def _save(self, name, a, new=False):
        if self.registry:
            try:
                self.registry.save(name, a, new)
            except (sqlite3.Error, RuntimeError):
                raise ProtocolError("registry_write_failed", 503) from None
        self.agents[name] = a

    def _aggregate(self, now):
        counts, active = Counter(), 0
        for peer in self.agents.values():
            if not peer.revoked and peer.publish and now < min(peer.until, peer.publication_until):
                counts.update(peer.indicators)
                active += 1
        return {
            "basis": "synthetic-lab",
            "interpretation": "Counts of registered identities, not verified incidents or independent peers.",
            "activePublishingAgents": active,
            "indicators": [{"indicatorId": i, "agents": counts[i]} for i in sorted(counts)],
        }

    def command(self, kind, raw):
        with self.lock:
            now = int(self.clock())
            c = validate(raw, kind, self.mesh_id, now)
            name, p, seq = c["agentId"], c["payload"], c["seq"]
            a = self.agents.get(name)
            if kind == "register":
                key = decode(p["publicKey"], 32)
                verify(c, key)
                check(a is None and name not in self.purged, "identity_already_registered", 409)
                check(len(self.agents) < MAX_AGENTS, "registry_full", 429)
                self._save(name, Agent(key, seq), new=True)
                return {"status": "registered", "agentId": name}
            check(a is not None and not a.revoked, "unknown_or_revoked_agent", 403)
            verify(c, a.key)
            check(seq > a.seq, "replay_or_out_of_order", 409)
            # Work on a copy: a failed durable commit must not mutate live state.
            a = replace(a, seq=seq)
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
                    result = self._aggregate(now)
            self._save(name, a)
            return result

    def revoke(self, name):
        with self.lock:
            check(matches(name, r"a-[a-f0-9]{64}"), "invalid_agent")
            a = self.agents.get(name)
            check(a is not None, "unknown_agent", 404)
            self._save(name, replace(a, revoked=True, publish=False, read=False, until=0,
                                     indicators=(), publication_until=0))
            return {"status": "revoked"}

    def purge_revoked(self):
        """Administrator-triggered removal of revoked identities to free slots."""
        with self.lock:
            names = [name for name, a in self.agents.items() if a.revoked]
            if self.registry:
                try:
                    self.registry.delete_batch(names)
                except (sqlite3.Error, RuntimeError):
                    raise ProtocolError("registry_write_failed", 503) from None
            for name in names:
                del self.agents[name]
            self.purged.update(names)
            return self.snapshot()

    def snapshot(self):
        """Administrator-only view; no raw keys or per-agent indicator content."""
        with self.lock:
            now = int(self.clock())
            rows = []
            for name, a in sorted(self.agents.items()):
                live = not a.revoked and now < a.until
                active = live and a.publish and now < a.publication_until
                rows.append({
                    "agentId": name, "revoked": a.revoked,
                    "publishConsent": live and a.publish, "readConsent": live and a.read,
                    "consentUntil": a.until if live and (a.publish or a.read) else None,
                    "publishing": active, "publicationUntil": a.publication_until if active else None,
                    "lastSequence": a.seq,
                })
            return self._aggregate(now) | {
                "meshId": self.mesh_id, "storage": "sqlite" if self.registry else "memory",
                "serverTime": now, "maxAgents": MAX_AGENTS,
                "registeredAgents": len(rows),
                "revokedAgents": sum(r["revoked"] for r in rows),
                "consentedAgents": sum(r["publishConsent"] or r["readConsent"] for r in rows),
                "agents": rows,
            }

    def seed_demo(self):
        """Explicit administrator-triggered synthetic peers; private keys discarded."""
        with self.lock:
            check(len(self.agents) <= MAX_AGENTS - 3, "registry_full", 429)
            # Stage through the exact peer validation path before committing all
            # three identities together; no partial demo survives a write error.
            staged = Mesh(self.clock)
            staged.mesh_id = self.mesh_id
            staged.agents = dict(self.agents)
            for ids in (["IM-003", "IM-H003"], ["IM-003", "IM-C001"], []):
                key = Ed25519PrivateKey.generate()
                pub = key.public_key().public_bytes_raw()
                name = agent_id(pub)

                def signed(kind, seq, payload):
                    now = int(self.clock())
                    c = dict(version=1, meshId=self.mesh_id, type=kind, agentId=name,
                             seq=seq, issuedAt=now, expiresAt=now+60, payload=payload)
                    c["signature"] = base64.urlsafe_b64encode(key.sign(signed_bytes(c))).decode().rstrip("=")
                    return c

                staged.command("register", signed("register", 1, {
                    "publicKey": base64.urlsafe_b64encode(pub).decode().rstrip("=")}))
                staged.command("consent", signed("consent", 2, {
                    "publish": bool(ids), "read": not ids, "until": int(self.clock())+300}))
                if ids:
                    staged.command("publish", signed("publish", 3, {
                        "consentSeq": 2, "basis": "synthetic-lab", "indicatorIds": ids}))
                else:
                    staged.command("read", signed("read", 3, {"consentSeq": 2}))
            new_agents = {name: a for name, a in staged.agents.items() if name not in self.agents}
            if self.registry:
                try:
                    self.registry.insert_batch(new_agents)
                except (sqlite3.Error, RuntimeError):
                    raise ProtocolError("registry_write_failed", 503) from None
            self.agents.update(new_agents)
            return self.snapshot()


def make_app(admin_token, clock=time.time, database=None, *, http_limit=32, stream_limit=16):
    if not matches(admin_token, r"[!-~]{32,256}"):
        raise ValueError("A fresh, randomly generated visible ASCII admin token (32–256 characters) is required")
    mesh = Mesh(clock, database)

    @asynccontextmanager
    async def lifespan(app):
        try:
            yield
        finally:
            mesh.close()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    app.state.mesh = mesh
    resources = Resources(http_limit, stream_limit)
    app.state.resources = resources
    install_streams(app, mesh, admin_token, resources)

    @app.exception_handler(ProtocolError)
    async def protocol_error(request, exc):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.middleware("http")
    async def local_only(request, call_next):
        # Signed peer endpoints remain browser-inaccessible. Only the operator
        # console accepts an exact same-origin browser request, and still needs
        # the explicit admin header. Never enable CORS.
        origin = request.headers.get("origin")
        console = request.url.path.startswith("/console/")
        expected = "http://" + request.headers.get("host", "")
        if origin is not None and (not console or origin != expected):
            return JSONResponse({"error": "browser_origin_not_allowed"}, status_code=403)
        if console and request.headers.get("sec-fetch-site") not in (None, "same-origin", "none"):
            return JSONResponse({"error": "browser_origin_not_allowed"}, status_code=403)
        with resources.slot("http") as accepted:
            if not accepted:
                return JSONResponse({"error": "capacity_exceeded"}, status_code=503, headers={"Retry-After": "1", "Cache-Control": "no-store"})
            response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
            "img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        )
        return response

    def admin(request):
        # ASCII bytes avoid exceptions from user-controlled header characters.
        supplied = request.headers.get("x-admin-token", "").encode("latin-1")
        check(hmac.compare_digest(supplied, admin_token.encode("ascii")), "admin_required", 403)

    async def body(request):
        check(request.headers.get("content-type", "").lower() == "application/json", "json_required", 415)
        data = bytearray()
        try:
            async with asyncio.timeout(5):
                async for chunk in request.stream():
                    check(len(data) + len(chunk) <= MAX_BODY, "body_too_large", 413)
                    data.extend(chunk)
        except TimeoutError:
            raise ProtocolError("body_timeout", 408) from None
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

    @app.get("/")
    def home():
        return RedirectResponse("/console/")

    assets = Path(__file__).resolve().parent / "dashboard"

    @app.get("/console/")
    def dashboard():
        return FileResponse(assets / "index.html", media_type="text/html")

    @app.get("/console/dashboard.css")
    def dashboard_css():
        return FileResponse(assets / "dashboard.css", media_type="text/css")

    @app.get("/console/dashboard.js")
    def dashboard_js():
        return FileResponse(assets / "dashboard.js", media_type="text/javascript")

    @app.get("/console/api/snapshot")
    def console_snapshot(request: Request):
        admin(request)
        return mesh.snapshot()

    @app.get("/console/api/resources")
    def console_resources(request: Request):
        admin(request)
        return resources.snapshot()

    @app.get("/console/api/trust")
    def console_trust(request: Request):
        admin(request)
        # Pure bounded experiment; never reads or writes live mesh state.
        check(not request.query_params, "unsupported_trust_input", 400)
        return run_lab()

    @app.get("/console/api/memory")
    def console_memory(request: Request):
        admin(request)
        check(not request.query_params, "unsupported_memory_input", 400)
        return run_memory_lab()

    @app.post("/console/api/demo")
    async def console_demo(request: Request):
        admin(request)
        data = await body(request)
        check(type(data) is dict and set(data) == {"userAuthorized"} and data["userAuthorized"] is True,
              "explicit_synthetic_authorization_required", 400)
        return mesh.seed_demo()

    @app.post("/console/api/purge-revoked")
    async def console_purge(request: Request):
        admin(request)
        data = await body(request)
        check(type(data) is dict and set(data) == {"userAuthorized"} and data["userAuthorized"] is True,
              "explicit_purge_authorization_required", 400)
        return mesh.purge_revoked()

    @app.delete("/console/api/agents/{agent_id}")
    def console_revoke(agent_id: str, request: Request):
        admin(request)
        mesh.revoke(agent_id)
        return mesh.snapshot()

    return app


def bind_loopback(sock, port):
    # Allow an immediate restart while old connections sit in TIME_WAIT. On
    # Windows the same option would let another process take over the port.
    if os.name == "posix":
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", port))


def main():
    import uvicorn
    # The test simulator omits a database so each run remains disposable.
    database = os.environ.get("IMMUNEMESH_DB") or None
    app = make_app(os.environ.get("IMMUNEMESH_ADMIN_TOKEN"), database=database)
    port = int(os.environ.get("IMMUNEMESH_PORT", "8767"))
    with socket.socket() as sock:
        bind_loopback(sock, port)
        sock.listen()
        print(f"MESH_PORT={sock.getsockname()[1]}", flush=True)
        print(f"Console: http://127.0.0.1:{sock.getsockname()[1]}/console/", flush=True)
        config = uvicorn.Config(app, host="127.0.0.1", port=sock.getsockname()[1],
                               ws_max_size=4096, ws_max_queue=4, ws_per_message_deflate=False, access_log=False, log_level="warning", proxy_headers=False)
        try:
            uvicorn.Server(config).run(sockets=[sock])
        finally:
            app.state.mesh.close()


if __name__ == "__main__":
    main()

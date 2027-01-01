"""Loopback mesh service, operator console and opt-in local incident register."""
import asyncio
import base64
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

from .protocol import StorageUnavailable, ProtocolError, agent_id, check, decode, matches, signed_bytes, unique_json, validate, verify
from .registry import Registry
from .incidents import Incidents
from .bridge import install_bridge
from . import audit, cases
from .access import Access
from .notifications import Notifications
from .activity import Activity
from .streams import install_streams
from .resources import Resources
from .trust_lab import REVIEW_CASES, run_lab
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
    def __init__(self, clock, database=None, *, postgres_dsn=None):
        self.clock = clock
        self.mesh_id = secrets.token_hex(16)
        self.lock = threading.RLock()
        # Purged identities stay barred until restart, when a new mesh ID
        # invalidates every command they signed.
        self.purged = set()
        if postgres_dsn is not None:
            if database is not None:
                raise ValueError("Select exactly one persistent backend")
            from .postgres import PostgresRegistry
            self.registry = PostgresRegistry(postgres_dsn, MAX_AGENTS)
        else:
            self.registry = Registry(database, MAX_AGENTS) if database is not None else None
        self.storage = self.registry.backend if self.registry else "memory"
        self.agents = {name: Agent(*row) for name, row in self.registry.rows.items()} if self.registry else {}
        try:
            self.incidents = Incidents(self.registry)
        except Exception:
            self.close()
            raise
        self.activity = Activity(self.agents, int(clock()))

    def close(self):
        with self.lock:
            if self.registry:
                self.registry.close()

    def ready(self):
        with self.lock:
            try:
                return self.registry is None or self.registry.ready()
            except (sqlite3.Error, StorageUnavailable):
                return False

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
                self.activity.committed(name, kind, now, self.agents[name])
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
            self.activity.committed(name, kind, now, a)
            return result

    def revoke(self, name):
        with self.lock:
            check(matches(name, r"a-[a-f0-9]{64}"), "invalid_agent")
            a = self.agents.get(name)
            check(a is not None, "unknown_agent", 404)
            self._save(name, replace(a, revoked=True, publish=False, read=False, until=0,
                                     indicators=(), publication_until=0))
            if not a.revoked:
                self.activity.committed(name, "revoke", int(self.clock()), self.agents[name])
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

    def snapshot(self, role="admin"):
        """Authorized console view; no raw keys or per-agent indicator content."""
        with self.lock:
            now = int(self.clock())
            self.activity.expire(now)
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
            return self._aggregate(now) | self.incidents.snapshot(now) | {
                "role":role, "meshId": self.mesh_id, "storage": self.storage,
                "serverTime": now, "maxAgents": MAX_AGENTS,
                "registeredAgents": len(rows),
                "revokedAgents": sum(r["revoked"] for r in rows),
                "consentedAgents": sum(r["publishConsent"] or r["readConsent"] for r in rows),
                "agents": rows,
                "events": [event.copy() for event in self.activity.events],
                "decisionEvidence": {k: v.copy() for k, v in self.activity.evidence.items()},
                "reviews": self.activity.reviews.copy(),
                "agentStatus": {r["agentId"]: self.activity.status(r) for r in rows},
            }

    def review(self, data, role="admin"):
        """Bounded operator annotations, kept separate from commands and votes."""
        check(type(data) is dict and set(data) == {"meshId", "target", "status"}
              and all(type(v) is str for v in data.values())
              and data["status"] in ("reviewed", "flagged", "clear"), "invalid_review")
        with self.lock:
            self.activity.expire(int(self.clock()))
            target = data["target"]
            check(data["meshId"] == self.mesh_id and
                  (target in REVIEW_CASES or any(target == f"event:{e['id']}" for e in self.activity.events)),
                  "review_target_unavailable", 409)
            if data["status"] == "clear":
                self.activity.reviews.pop(target, None)
            else:
                self.activity.reviews[target] = data["status"]
            return self.snapshot(role)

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
            for event in staged.activity.events:
                name = event["agentId"]
                self.activity.committed(name, event["kind"], event["at"], new_agents[name],
                                        captured=staged.activity.evidence.get(str(event["id"])))
            return self.snapshot()


def make_app(admin_token, clock=time.time, database=None, *, http_limit=32, stream_limit=16, postgres_dsn=None, mfa_key_file=None):
    if not matches(admin_token, r"[!-~]{32,256}"):
        raise ValueError("A fresh, randomly generated visible ASCII admin token (32–256 characters) is required")
    mesh = Mesh(clock, database, postgres_dsn=postgres_dsn)

    @asynccontextmanager
    async def lifespan(app):
        try:
            yield
        finally:
            access.accounts.close()
            mesh.close()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    app.state.mesh = mesh
    resources = Resources(http_limit, stream_limit)
    app.state.resources = resources
    try:
        access = Access(admin_token, mesh, mfa_key_file)
    except BaseException:
        mesh.close()
        raise
    notifications = Notifications(mesh, access)
    install_streams(app, mesh, access, resources)
    install_bridge(app, mesh, resources)

    @app.exception_handler(ProtocolError)
    async def protocol_error(request, exc):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.exception_handler(StorageUnavailable)
    @app.exception_handler(sqlite3.Error)
    async def database_error(request, exc):
        return JSONResponse({"error":"storage_unavailable"}, status_code=503)

    @app.get("/health/live")
    def live():
        return {"live":True}

    @app.get("/health/ready")
    def ready():
        ok = mesh.ready()
        return JSONResponse({"ready":ok}, status_code=200 if ok else 503)

    @app.middleware("http")
    async def local_only(request, call_next):
        # Signed peer endpoints remain browser-inaccessible. Only the operator
        # console accepts an exact same-origin browser request, and still needs
        # the explicit admin header. Never enable CORS.
        if any(len(request.headers.getlist(h)) > 1 for h in ("origin","host","sec-fetch-site")):
            return JSONResponse({"error":"ambiguous_request"}, status_code=400)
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
            if (mesh.storage == "postgresql" and request.url.path.startswith(("/v1/", "/console/api/"))
                    and not await asyncio.to_thread(mesh.ready)):
                response = JSONResponse({"error":"storage_unavailable"}, status_code=503)
            else:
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

    readers = ("admin", "analyst", "viewer")
    reviewers = ("admin", "analyst")

    def authorize(request, roles=("admin",)):
        supplied = request.headers.getlist("x-admin-token")
        check(len(supplied) == 1, "admin_required", 403)
        return access.authorize(supplied[0], roles)

    @app.post("/console/api/login")
    async def login(request: Request):
        check(not request.query_params, "invalid_login")
        return await asyncio.to_thread(access.accounts.login, await body(request))

    @app.post("/console/api/recovery")
    async def recovery(request: Request):
        authorize(request)
        check(secrets.compare_digest(request.headers["x-admin-token"], access.admin),
              "terminal_required", 403)
        check(not request.query_params, "invalid_recovery")
        return access.accounts.recovery(await body(request))

    @app.post("/console/api/reset-password")
    async def reset_password(request: Request):
        check(not request.query_params, "invalid_recovery")
        return await asyncio.to_thread(access.accounts.rotate, await body(request))

    @app.post("/console/api/change-password")
    async def change_password(request: Request):
        authorize(request, readers)
        check(not request.query_params, "invalid_change")
        return await asyncio.to_thread(access.accounts.rotate, await body(request),
                                       request.headers["x-admin-token"])

    @app.post("/console/api/mfa")
    async def mfa(request: Request):
        authorize(request, readers)
        check(not request.query_params, "invalid_factor")
        return await asyncio.to_thread(access.accounts.factor, request.headers["x-admin-token"],
                                       await body(request))

    @app.get("/console/api/security")
    @app.post("/console/api/security")
    async def security(request: Request):
        authorize(request, readers)
        check(not request.query_params, "invalid_session")
        data = None
        if request.method == "POST":
            data = await body(request)
            check(type(data) is dict, "invalid_session")
        return access.accounts.security(request.headers["x-admin-token"], data)

    @app.post("/console/api/logout")
    @app.post("/console/api/activity")
    def session(request: Request):
        authorize(request, readers)
        check(not request.query_params, "invalid_session")
        return access.accounts.interact(request.headers["x-admin-token"],
                                        request.url.path.endswith("/logout"))

    @app.post("/console/api/audit/cases")
    async def investigation(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_case")
        return await asyncio.to_thread(cases.update, access, request.headers["x-admin-token"], await body(request))

    @app.post("/console/api/audit/policy")
    async def alert_policy(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_policy")
        return await asyncio.to_thread(audit.configure, access, request.headers["x-admin-token"], await body(request))

    @app.get("/console/api/audit")
    def security_monitor(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_audit")
        return audit.snapshot(access, request.headers["x-admin-token"])

    @app.get("/console/api/operators")
    @app.post("/console/api/operators")
    async def operators(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_operator")
        data = None
        if request.method == "POST":
            data = await body(request)
            check(type(data) is dict, "invalid_operator")
        return await asyncio.to_thread(access.accounts.manage, data,
                                       request.headers["x-admin-token"], access.authorize)

    @app.post("/console/api/access")
    async def delegate(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_delegation")
        check(secrets.compare_digest(request.headers["x-admin-token"], access.admin),
              "terminal_required", 403)
        return access.manage(await body(request))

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
        authorize(request)
        data = await body(request)
        with mesh.lock:
            authorize(request)
            return mesh.command("register", data)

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
        with mesh.lock:
            authorize(request)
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

    @app.get("/console/decisions.js")
    def decisions_js():
        return FileResponse(assets / "decisions.js", media_type="text/javascript")

    @app.get("/console/audit.js")
    def audit_js():
        return FileResponse(assets / "audit.js", media_type="text/javascript")

    @app.get("/console/reports.js")
    def reports_js():
        return FileResponse(assets / "reports.js", media_type="text/javascript")

    @app.get("/console/explanations.js")
    def explanations_js():
        return FileResponse(assets.parents[1] / "extension" / "explanations.js", media_type="text/javascript")

    @app.get("/console/incidents.js")
    def incidents_js():
        return FileResponse(assets / "incidents.js", media_type="text/javascript")

    @app.post("/console/api/pair")
    async def pair(request: Request):
        authorize(request)
        data = await body(request)
        check(not request.query_params and type(data) is dict and set(data) == {"enable"}
              and type(data["enable"]) is bool, "invalid_pairing")
        with mesh.lock:
            authorize(request)
            if data["enable"]:
                return mesh.incidents.pair(int(clock()))
            mesh.incidents.pending = None
            return {"code":None,"expires":None}

    @app.post("/console/api/incidents")
    async def change_incident(request: Request):
        authorize(request, reviewers)
        check(not request.query_params, "invalid_transition")
        data = await body(request)
        with mesh.lock:
            role = authorize(request, reviewers)
            mesh.incidents.update(data, int(clock()), role)
            return mesh.snapshot(role)

    @app.post("/console/api/notify")
    async def notify(request: Request):
        authorize(request)
        check(not request.query_params, "invalid_notification")
        data = await body(request)
        return await asyncio.to_thread(notifications.handle, data, request.headers["x-admin-token"])

    @app.post("/console/api/priority")
    async def label_incident(request: Request):
        authorize(request, reviewers)
        check(not request.query_params, "invalid_priority")
        data = await body(request)
        with mesh.lock:
            role = authorize(request, reviewers)
            mesh.incidents.label(data, int(clock()), role)
            return mesh.snapshot(role)

    @app.post("/console/api/reviews")
    async def review(request: Request):
        authorize(request, reviewers)
        check(not request.query_params, "invalid_review")
        data = await body(request)
        with mesh.lock:
            return mesh.review(data, authorize(request, reviewers))

    @app.get("/console/api/snapshot")
    def console_snapshot(request: Request):
        return mesh.snapshot(authorize(request, readers))

    @app.get("/console/api/resources")
    def console_resources(request: Request):
        authorize(request)
        return resources.snapshot()

    @app.get("/console/api/trust")
    def console_trust(request: Request):
        authorize(request, readers)
        # Pure bounded experiment; never reads or writes live mesh state.
        params = request.query_params.multi_items()
        check(not params or params == [("explain", "1")], "unsupported_trust_input", 400)
        return run_lab(explain=bool(params))

    @app.get("/console/api/memory")
    def console_memory(request: Request):
        authorize(request, readers)
        check(not request.query_params, "unsupported_memory_input", 400)
        return run_memory_lab()

    @app.post("/console/api/demo")
    async def console_demo(request: Request):
        authorize(request)
        data = await body(request)
        check(type(data) is dict and set(data) == {"userAuthorized"} and data["userAuthorized"] is True,
              "explicit_synthetic_authorization_required", 400)
        with mesh.lock:
            authorize(request)
            return mesh.seed_demo()

    @app.post("/console/api/purge-revoked")
    async def console_purge(request: Request):
        authorize(request)
        data = await body(request)
        check(type(data) is dict and set(data) == {"userAuthorized"} and data["userAuthorized"] is True,
              "explicit_purge_authorization_required", 400)
        with mesh.lock:
            authorize(request)
            return mesh.purge_revoked()

    @app.delete("/console/api/agents/{agent_id}")
    def console_revoke(agent_id: str, request: Request):
        with mesh.lock:
            authorize(request)
            mesh.revoke(agent_id)
            return mesh.snapshot()

    return app


def bind_loopback(sock, port):
    # Allow an immediate restart while old connections sit in TIME_WAIT. On
    # Windows the same option would let another process take over the port.
    if os.name == "posix":
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(("127.0.0.1", port))


def main(*, postgres_dsn=None):
    import uvicorn
    # The test simulator omits a database so each run remains disposable.
    database = os.environ.get("IMMUNEMESH_DB") or None
    app = make_app(os.environ.get("IMMUNEMESH_ADMIN_TOKEN"), database=database, postgres_dsn=postgres_dsn,
                   mfa_key_file=os.environ.get("IMMUNEMESH_MFA_KEY_FILE"))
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

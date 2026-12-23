"""Persistent registry and authenticated operator console integration."""
import os
import socket
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from mesh.server import Agent, bind_loopback, make_app, MAX_AGENTS
from mesh.protocol import agent_id
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from test_mesh import Signer, TOKEN, ADMIN

BASE = "http://127.0.0.1"
ORIGIN = {"Origin":BASE, "Sec-Fetch-Site":"same-origin"}
AUTH = ADMIN | ORIGIN


class ConsoleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "registry.sqlite3"
        self.now = 1_800_000_000
        self.open()

    def open(self):
        self.app = make_app(TOKEN, lambda: self.now, database=self.path)
        self.client = TestClient(self.app, base_url=BASE)
        self.addCleanup(self.app.state.mesh.close)
        self.addCleanup(self.client.close)

    def restart(self):
        self.client.close()
        self.app.state.mesh.close()
        self.open()

    def snapshot(self, status=200, headers=AUTH):
        r = self.client.get("/console/api/snapshot", headers=headers)
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    def demo(self, status=200, payload=None, headers=AUTH):
        r = self.client.post("/console/api/demo", json=payload if payload is not None else {"userAuthorized":True}, headers=headers)
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    def sign(self, peer, kind, data, status=200):
        path = "summary" if kind == "read" else kind
        r = self.client.post("/v1/" + path, json=peer.sign(kind, data), headers=ADMIN if kind == "register" else {})
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    def new(self):
        peer = Signer(self.app.state.mesh.mesh_id, lambda: self.now)
        self.sign(peer, "register", {"publicKey":peer.pub})
        return peer

    def test_console_assets_local_csp_no_secrets(self):
        for path, mime in [("/console/", "text/html"), ("/console/dashboard.css","text/css"), ("/console/dashboard.js","text/javascript")]:
            r = self.client.get(path)
            self.assertEqual(r.status_code, 200)
            self.assertIn(mime, r.headers["content-type"])
            self.assertIn("frame-ancestors 'none'", r.headers["content-security-policy"])
            self.assertEqual(r.headers["cache-control"], "no-store")
            self.assertNotIn(TOKEN, r.text)
        self.assertIn("Create demo agents", self.client.get("/console/").text)
        self.assertNotIn("localStorage", self.client.get("/console/dashboard.js").text)

    def test_operator_endpoints_admin_only(self):
        self.snapshot(403, {})
        self.demo(403, headers=ORIGIN)
        self.assertEqual(self.client.delete("/console/api/agents/a-" + "0"*64, headers=ORIGIN).status_code,403)
        self.snapshot(403, AUTH | {"X-Admin-Token":"wrong"})
        self.assertEqual(self.snapshot()["registeredAgents"],0)

    def test_cross_origin_and_signed_api_boundary(self):
        self.snapshot(403, ADMIN | {"Origin":"http://example.invalid"})
        self.demo(403, headers=ADMIN | {"Origin":"null"})
        self.demo(403, headers=ADMIN | {"Sec-Fetch-Site":"cross-site"})
        self.assertEqual(self.client.get("/v1/info", headers=ORIGIN).status_code,403)
        self.assertEqual(self.client.get("/console/api/snapshot", headers=ADMIN | {"Host":"example.invalid"}).status_code,400)
        r = self.client.options("/console/api/demo", headers={"Origin":"http://example.invalid", "Access-Control-Request-Method":"POST"})
        self.assertNotIn("access-control-allow-origin", r.headers)
        self.assertEqual(self.snapshot()["registeredAgents"],0)

    def test_demo_explicit_confirmation_strict_payload(self):
        for bad in [False, {"userAuthorized":False}, {"userAuthorized":1},
                    {"userAuthorized":True, "url":"https://example.invalid"}, {}]:
            self.demo(400,bad)
        self.assertEqual(self.snapshot()["registeredAgents"],0)

    def test_demo_summary_filters_private_fields_and_revocation(self):
        s = self.demo()
        self.assertEqual(s["storage"],"sqlite")
        self.assertEqual(s["registeredAgents"],3)
        self.assertEqual(s["consentedAgents"],3)
        self.assertEqual(s["activePublishingAgents"],2)
        self.assertEqual(s["indicators"],[{"indicatorId":"IM-003","agents":2},{"indicatorId":"IM-C001","agents":1},{"indicatorId":"IM-H003","agents":1}])
        self.assertEqual(set(s["agents"][0]), {"agentId","revoked","publishConsent","readConsent","consentUntil","publishing","publicationUntil","lastSequence"})
        name = next(a["agentId"] for a in s["agents"] if a["publishing"])
        r = self.client.delete("/console/api/agents/" + name, headers=AUTH)
        self.assertEqual(r.status_code,200)
        result = r.json()
        self.assertEqual(result["activePublishingAgents"],1)
        self.assertEqual(result["revokedAgents"],1)
        self.assertEqual(result["consentedAgents"],2)

    def test_expiry_in_live_snapshot(self):
        self.demo()
        self.now += 120
        self.assertEqual(self.snapshot()["activePublishingAgents"],0)
        self.assertEqual(self.snapshot()["consentedAgents"],3)
        self.now += 180
        s = self.snapshot()
        self.assertEqual(s["consentedAgents"],0)
        self.assertTrue(all(a["consentUntil"] is None and a["publicationUntil"] is None for a in s["agents"]))

    def test_restart_preserves_identity_consent_sequence_and_revocation_not_batch(self):
        s = self.demo()
        name = next(a["agentId"] for a in s["agents"] if a["publishing"])
        self.client.delete("/console/api/agents/" + name, headers=AUTH)
        before = self.snapshot()
        self.restart()
        after = self.snapshot()
        self.assertNotEqual(before["meshId"], after["meshId"])
        self.assertEqual(after["registeredAgents"],3)
        self.assertEqual(after["consentedAgents"],2)
        self.assertEqual(after["revokedAgents"],1)
        self.assertEqual(after["activePublishingAgents"],0)
        self.assertEqual(after["indicators"],[])
        for old,new in zip(before["agents"],after["agents"]):
            self.assertEqual(old["agentId"], new["agentId"])
            self.assertEqual(old["lastSequence"],new["lastSequence"])
            self.assertEqual(old["consentUntil"],new["consentUntil"])
            self.assertEqual(old["revoked"],new["revoked"])
        self.now += 300
        self.assertEqual(self.snapshot()["consentedAgents"],0)

    def test_restart_rejects_old_mesh_replay_and_stale_sequence(self):
        peer = self.new()
        old = peer.sign("consent", {"publish":True,"read":True,"until":self.now+300})
        self.assertEqual(self.client.post("/v1/consent",json=old).status_code,200)
        self.restart()
        self.assertEqual(self.client.post("/v1/consent",json=old).status_code,403)
        peer.mesh = self.app.state.mesh.mesh_id
        replay = peer.sign("read", {"consentSeq":2}, seq=2)
        self.assertEqual(self.client.post("/v1/summary",json=replay).status_code,409)
        self.sign(peer,"read",{"consentSeq":2})

    def test_restart_keeps_revoked_tombstone(self):
        peer = self.new()
        self.client.delete("/console/api/agents/" + peer.name, headers=AUTH)
        self.restart()
        peer.mesh = self.app.state.mesh.mesh_id
        self.sign(peer,"register",{"publicKey":peer.pub},409)
        self.sign(peer,"consent",{"publish":True,"read":True,"until":self.now+300},403)

    def test_failed_commit_is_not_visible_and_demo_is_atomic(self):
        peer = self.new()
        before = self.snapshot()
        with patch.object(self.app.state.mesh.registry,"save",side_effect=sqlite3.OperationalError("test disk failure")):
            self.sign(peer,"consent",{"publish":True,"read":True,"until":self.now+300},503)
        self.assertEqual(self.snapshot(),before)
        with patch.object(self.app.state.mesh.registry,"insert_batch",side_effect=sqlite3.OperationalError("test disk failure")):
            self.demo(503)
        self.assertEqual(self.snapshot(),before)
        self.restart()
        self.assertEqual(self.snapshot()["registeredAgents"],1)

    def test_sqlite_batch_rolls_back_after_partial_insert(self):
        existing = self.new()
        key = Ed25519PrivateKey.generate().public_key().public_bytes_raw()
        with self.assertRaises(sqlite3.IntegrityError):
            self.app.state.mesh.registry.insert_batch({
                agent_id(key): Agent(key, 1),
                existing.name: self.app.state.mesh.agents[existing.name],
            })
        self.restart()
        self.assertEqual(self.snapshot()["registeredAgents"],1)

    def test_database_lease_rejects_second_instance(self):
        with self.assertRaises(sqlite3.OperationalError):
            make_app(TOKEN, lambda:self.now, database=self.path)

    def test_registry_stores_metadata_only(self):
        self.demo()
        self.app.state.mesh.close()
        with sqlite3.connect(self.path) as db:
            fields = [r[1] for r in db.execute("PRAGMA table_info(agents)")]
            self.assertEqual(fields,["agent_id","public_key","seq","consent_seq","publish","read","consent_until","revoked"])
            self.assertEqual(db.execute("SELECT COUNT(*) FROM agents").fetchone()[0],3)
        self.assertNotIn(TOKEN.encode(), self.path.read_bytes())
        self.assertNotIn(b"IM-003", self.path.read_bytes())

    def test_faulty_or_unrelated_schema_fails_closed(self):
        other = Path(self.tmp.name) / "other.sqlite3"
        with sqlite3.connect(other) as db:
            db.execute("CREATE TABLE unrelated (value TEXT)")
        with self.assertRaises(ValueError):
            make_app(TOKEN, lambda:self.now, database=other)

    def test_capacity_precheck_does_not_partially_seed(self):
        for _ in range(MAX_AGENTS-2):
            self.new()
        self.demo(429)
        self.assertEqual(self.snapshot()["registeredAgents"],MAX_AGENTS-2)

    def purge(self, status=200, payload=None, headers=AUTH):
        r = self.client.post("/console/api/purge-revoked", headers=headers,
                             json={"userAuthorized":True} if payload is None else payload)
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    def test_purge_reclaims_only_revoked_slots(self):
        peers = [self.new() for _ in range(MAX_AGENTS)]
        self.demo(429)
        for peer in peers[:3]:
            self.app.state.mesh.revoke(peer.name)
        self.demo(429)
        self.assertEqual(self.purge()["registeredAgents"], MAX_AGENTS-3)
        self.assertEqual(self.demo()["registeredAgents"], MAX_AGENTS)
        # A purged key stays barred while its old commands could still be valid.
        self.app.state.mesh.revoke(peers[3].name)
        self.purge()
        self.sign(peers[0], "register", {"publicKey":peers[0].pub}, 409)
        self.restart()
        s = self.snapshot()
        self.assertEqual((s["registeredAgents"], s["revokedAgents"]), (MAX_AGENTS-1, 0))

    def test_purge_requires_admin_and_exact_authorization(self):
        peer = self.new()
        self.app.state.mesh.revoke(peer.name)
        self.purge(403, headers=ORIGIN)
        for payload in ({}, {"userAuthorized":False}, {"userAuthorized":True,"x":1}):
            self.purge(400, payload)
        self.assertEqual(self.snapshot()["registeredAgents"], 1)

    def test_purge_write_failure_leaves_state(self):
        peer = self.new()
        self.app.state.mesh.revoke(peer.name)
        with patch.object(self.app.state.mesh.registry, "delete_batch", side_effect=sqlite3.OperationalError):
            self.purge(503)
        self.assertEqual(self.snapshot()["revokedAgents"], 1)
        live = self.new()
        with self.assertRaises(RuntimeError):
            self.app.state.mesh.registry.delete_batch([peer.name, live.name])
        self.restart()
        self.assertEqual(self.snapshot()["registeredAgents"], 2)

    @unittest.skipUnless(os.name == "posix", "SO_REUSEADDR is only set on POSIX")
    def test_port_can_be_rebound_after_open_connection(self):
        with socket.socket() as first:
            bind_loopback(first, 0)
            first.listen()
            port = first.getsockname()[1]
            client = socket.create_connection(("127.0.0.1", port))
            first.accept()[0].close()  # Server closes first, leaving TIME_WAIT.
            client.close()
        with socket.socket() as second:
            bind_loopback(second, port)


if __name__ == "__main__":
    unittest.main()

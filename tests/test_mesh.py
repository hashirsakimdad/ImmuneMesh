"""Independent Python signer and adversarial tests for the local mesh HTTP protocol."""
import base64
import concurrent.futures
import json
import unittest

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

from mesh.protocol import INDICATORS, agent_id
from mesh.server import make_app, MAX_AGENTS

TOKEN = "test-only-admin-token-0123456789abcdef"
ADMIN = {"X-Admin-Token": TOKEN}
FIELDS = {"register": ["publicKey"], "consent": ["publish", "read", "until"],
          "publish": ["consentSeq", "basis", "indicatorIds"], "subscribe": ["consentSeq"], "read": ["consentSeq"]}


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


class Signer:
    def __init__(self, mesh, clock):
        self.mesh, self.clock = mesh, clock
        self.key = Ed25519PrivateKey.generate()
        pub = self.key.public_key().public_bytes_raw()
        self.name, self.pub = agent_id(pub), b64(pub)
        self.seq = 0

    def sign(self, kind, p, **overrides):
        self.seq += 1
        now = self.clock()
        c = dict(version=1, meshId=self.mesh, type=kind, agentId=self.name, seq=self.seq,
                 issuedAt=now, expiresAt=now+60, payload=p) | overrides
        body = [c[k] for k in ["version", "meshId", "type", "agentId", "seq", "issuedAt", "expiresAt"]]
        body.append([c["payload"][k] for k in FIELDS[kind]])
        c["signature"] = b64(self.key.sign(json.dumps(body, separators=(",", ":")).encode()))
        return c

    def registration(self, **kw):
        return self.sign("register", {"publicKey": self.pub}, **kw)


class MeshTests(unittest.TestCase):
    def setUp(self):
        self.now = 1_800_000_000
        self.app = make_app(TOKEN, lambda: self.now)
        self.client = TestClient(self.app, base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)
        self.mesh = self.client.get("/v1/info").json()["meshId"]
        self.a = self.new()
        self.b = self.new()

    def new(self, registered=True):
        peer = Signer(self.mesh, lambda: self.now)
        if registered:
            self.post("register", peer.registration(), admin=True)
        return peer

    def post(self, path, signed, status=200, admin=False):
        r = self.client.post("/v1/" + path, json=signed, headers=ADMIN if admin else {})
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    def consent(self, peer, publish=True, read=True, ttl=300):
        signed = peer.sign("consent", {"publish": publish, "read": read,
                                      "until": self.now + (ttl if publish or read else 0)})
        return self.post("consent", signed)["consentSeq"]

    def publication(self, peer, epoch, ids=None, **kw):
        return peer.sign("publish", {"consentSeq": epoch, "basis": "synthetic-lab",
                                     "indicatorIds": ["IM-003"] if ids is None else ids}, **kw)

    def summary(self, peer, epoch, status=200):
        return self.post("summary", peer.sign("read", {"consentSeq": epoch}), status)

    def test_registration_admin_and_identity(self):
        c = self.new(False)
        self.post("register", c.registration(), 403)
        self.post("register", c.registration(agentId=self.a.name), 403, admin=True)
        self.post("register", c.registration(), admin=True)
        self.post("register", c.registration(), 409, admin=True)

    def test_unknown_agent_cannot_join_through_consent(self):
        c = self.new(False)
        self.post("consent", c.sign("consent", {"publish": True, "read": True, "until": self.now + 60}), 403)

    def test_tampering_rejected_without_consuming_sequence(self):
        e = self.consent(self.a)
        c = self.publication(self.a, e)
        bad = dict(c, payload=dict(c["payload"], indicatorIds=["IM-004"]))
        self.post("publish", bad, 403)
        self.post("publish", c)
        self.assertEqual(self.summary(self.a, e)["indicators"], [{"indicatorId":"IM-003","agents":1}])

    def test_forged_signature(self):
        e = self.consent(self.a)
        forged = self.publication(self.b, e, agentId=self.a.name)
        self.post("publish", forged, 403)

    def test_wrong_mesh(self):
        e = self.consent(self.a)
        self.post("publish", self.publication(self.a, e, meshId="f"*32), 403)

    def test_expiration_future_and_long_ttl(self):
        e = self.consent(self.a)
        for overrides in [
            dict(issuedAt=self.now-60, expiresAt=self.now),
            dict(issuedAt=self.now+6, expiresAt=self.now+60),
            dict(expiresAt=self.now+61),
        ]:
            self.post("publish", self.publication(self.a, e, **overrides), 403)

    def test_replay_and_out_of_order(self):
        e = self.consent(self.a)
        first = self.publication(self.a, e)
        second = self.publication(self.a, e)
        self.post("publish", second)
        self.post("publish", second, 409)
        self.post("publish", first, 409)

    def test_no_consent(self):
        self.post("publish", self.publication(self.a, 1), 403)
        self.summary(self.a, 1, 403)

    def test_independent_scopes(self):
        a = self.consent(self.a, True, False)
        b = self.consent(self.b, False, True)
        self.post("publish", self.publication(self.a, a))
        self.summary(self.a, a, 403)
        self.post("publish", self.publication(self.b, b), 403)
        self.assertEqual(self.summary(self.b, b)["activePublishingAgents"], 1)

    def test_consent_epoch_and_regrant(self):
        old = self.consent(self.a)
        pending = self.publication(self.a, old)
        revoked = self.consent(self.a, False, False)
        self.assertGreater(revoked, pending["seq"])
        e = self.consent(self.a)
        self.post("publish", pending, 409)
        self.post("publish", self.publication(self.a, old), 403)
        self.post("publish", self.publication(self.a, e))

    def test_expired_consent(self):
        e = self.consent(self.a, ttl=2)
        self.now += 2
        self.post("publish", self.publication(self.a, e), 403)
        self.summary(self.a, e, 403)

    def test_expired_publication(self):
        e = self.consent(self.a)
        self.post("publish", self.publication(self.a, e))
        self.now += 120
        self.assertEqual(self.summary(self.a, e)["indicators"], [])

    def test_count_unique_identities_and_latest_batch_only(self):
        a, b = self.consent(self.a), self.consent(self.b)
        self.post("publish", self.publication(self.a, a, ["IM-003", "IM-004"]))
        self.post("publish", self.publication(self.b, b))
        self.post("publish", self.publication(self.a, a))
        result = self.summary(self.b, b)
        self.assertEqual(result["activePublishingAgents"], 2)
        self.assertEqual(result["indicators"], [{"indicatorId": "IM-003", "agents": 2}])
        self.assertNotIn(self.a.name, json.dumps(result))
        self.assertNotIn(self.b.name, json.dumps(result))

    def test_withdrawal_immediately_removes_contribution(self):
        a, b = self.consent(self.a), self.consent(self.b)
        self.post("publish", self.publication(self.a, a))
        self.consent(self.a, False, False)
        self.assertEqual(self.summary(self.b, b)["activePublishingAgents"], 0)

    def test_admin_revoke_and_tombstone(self):
        a, b = self.consent(self.a), self.consent(self.b)
        self.post("publish", self.publication(self.a, a))
        path = "/v1/agents/" + self.a.name
        self.assertEqual(self.client.delete(path).status_code, 403)
        self.assertEqual(self.client.delete(path, headers=ADMIN).status_code, 200)
        self.assertEqual(self.summary(self.b, b)["indicators"], [])
        self.post("publish", self.publication(self.a, a), 403)
        self.post("register", self.a.registration(), 409, admin=True)

    def test_reject_unknown_or_noncanonical_indicators(self):
        e = self.consent(self.a)
        for ids in [[], ["IM-NOT-REAL"], ["IM-003", "IM-003"], ["IM-004", "IM-003"],
                    [1], [{"url":"local.invalid"}], ["IM-003"]*28]:
            self.post("publish", self.publication(self.a, e, ids), 400)

    def test_reject_extra_fields_and_non_synthetic_basis(self):
        e = self.consent(self.a)
        c = self.publication(self.a, e)
        self.post("publish", c | {"url": "https://example.invalid"}, 400)
        self.post("publish", c | {"payload": c["payload"] | {"site": "example.invalid"}}, 400)
        self.post("publish", c | {"payload": c["payload"] | {"basis": "live"}}, 400)
        self.post("publish", c)

    def test_boolean_version_and_sequence_rejected(self):
        e = self.consent(self.a)
        self.post("publish", self.publication(self.a, e, version=True), 400)
        self.post("publish", self.publication(self.a, e, seq=True), 400)

    def test_noncanonical_signature_rejected(self):
        e = self.consent(self.a)
        c = self.publication(self.a, e)
        self.post("publish", c | {"signature": c["signature"] + "=="}, 400)
        self.post("publish", c | {"signature": "!" * 86}, 400)

    def test_origin_host_content_type_and_body_limits(self):
        self.assertEqual(self.client.get("/v1/info", headers={"Origin":"https://example.invalid"}).status_code, 403)
        self.assertEqual(self.client.get("/v1/info", headers={"Host":"example.invalid"}).status_code, 400)
        self.assertEqual(self.client.post("/v1/publish", content="{}").status_code, 415)
        headers = {"Content-Type": "application/json"}
        self.assertEqual(self.client.post("/v1/publish", headers=headers, content=b" "*4097).status_code, 413)
        self.assertEqual(self.client.post("/v1/publish", headers=headers, content='{"x":1,"x":2}').status_code, 400)
        self.assertEqual(self.client.post("/v1/publish", headers=headers, content='{"x":NaN}').status_code, 400)
        self.assertEqual(self.client.get("/v1/info").headers["cache-control"], "no-store")

    def test_registry_bound(self):
        for _ in range(MAX_AGENTS - 2):
            self.new()
        overflow = self.new(False)
        self.post("register", overflow.registration(), 429, admin=True)

    def test_concurrent_replay_accepted_at_most_once(self):
        e = self.consent(self.a)
        c = self.publication(self.a, e)
        def send(_):
            with TestClient(self.app, base_url="http://127.0.0.1") as client:
                return client.post("/v1/publish", json=c).status_code
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(send, range(4))), [200, 409, 409, 409])

    def test_registry_restarts_as_new_mesh(self):
        app = make_app(TOKEN, lambda: self.now)
        self.assertNotEqual(app.state.mesh.mesh_id, self.mesh)
        self.assertEqual(app.state.mesh.agents, {})

    def test_catalog_has_expected_size(self):
        self.assertEqual(len(INDICATORS), 27)

    def test_invalid_admin_token_configuration(self):
        for bad in [None, "", "short", "é"*32]:
            with self.assertRaises(ValueError):
                make_app(bad)


if __name__ == "__main__":
    unittest.main()

"""Phase 6.5 operator evidence and annotation boundaries."""
from fractions import Fraction
from pathlib import Path
import runpy
import unittest

from fastapi.testclient import TestClient
from mesh.server import make_app
from mesh.trust_lab import run_lab
from test_mesh import ADMIN, TOKEN, Signer

AUTH = ADMIN | {"Origin":"http://127.0.0.1","Sec-Fetch-Site":"same-origin"}


class Decisions(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        app = make_app(TOKEN, lambda:self.now)
        self.client = TestClient(app, base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)
        self.mesh = app.state.mesh

    def mark(self, target="event:1", status="reviewed", headers=AUTH, **other):
        data = dict(meshId=self.mesh.mesh_id, target=target, status=status) | other
        return self.client.post("/console/api/reviews",headers=headers,json=data)

    def test_operation_evidence_uses_original_grant_and_sequence(self):
        s = self.mesh.seed_demo()
        evidence = s["decisionEvidence"]
        self.assertEqual([evidence[str(i)]["sequence"] for i in range(1,10)], [1,2,3]*3)
        self.assertEqual(evidence["3"],dict(authority="signed",sequence=3,grant=2,
                         until=self.now+300,expires=self.now+120))
        self.assertEqual(evidence["9"],dict(authority="signed",sequence=3,grant=2,until=self.now+300))
        self.mesh.revoke(s["events"][2]["agentId"])
        now = self.mesh.snapshot()["decisionEvidence"]
        self.assertEqual(now["10"],dict(authority="operator"))
        self.assertEqual(now["3"],evidence["3"])
        self.assertNotIn("indicator",str(now).lower())

    def test_invalid_or_stale_reviews_never_write(self):
        start = self.mesh.seed_demo()
        self.assertEqual(self.mark(headers={}).status_code,403)
        self.assertEqual(self.mark(headers=AUTH | {"Origin":"http://example.invalid"}).status_code,403)
        for data in (dict(status="approve"),dict(status=1),dict(notes="private"),dict(target=[])):
            self.assertEqual(self.mark(**data).status_code,400)
        for data in (dict(target="event:0"),dict(target="event:10"),dict(meshId="old"),
                     dict(target="case:sparse-history:H99")):
            self.assertEqual(self.mark(**data).status_code,409)
        self.assertEqual(self.mesh.snapshot(),start)

    def test_reviews_change_only_session_annotations(self):
        s = self.mesh.seed_demo()
        result = self.mark().json()
        self.assertEqual(result,s | {"reviews":{"event:1":"reviewed"}})
        case = "case:behavior-shift:H01"
        self.assertEqual(self.mark(case,"flagged").json()["reviews"][case],"flagged")
        self.assertEqual(self.mark(status="clear").json(),s | {"reviews":{case:"flagged"}})
        self.assertEqual(self.mark(case,"clear").json(),s)
        self.assertEqual(self.client.get('/v1/reviews',headers=ADMIN).status_code,404)

    def test_bounded_evidence_excludes_peer_data_and_evicts_reviews(self):
        peer = Signer(self.mesh.mesh_id, lambda:self.now)
        self.mesh.command("register",peer.registration())
        self.mesh.command("consent",peer.sign("consent",dict(publish=False,read=True,until=self.now+300)))
        self.mark()
        for _ in range(130):
            summary = self.mesh.command("read",peer.sign("read",dict(consentSeq=2)))
        self.assertNotIn("reviews",summary)
        self.assertNotIn("decisionEvidence",summary)
        latest = self.mesh.snapshot()
        self.assertEqual(set(latest["decisionEvidence"]),{str(e["id"]) for e in latest["events"]})
        self.assertEqual(latest["reviews"],{})
        self.assertEqual(self.mark().status_code,409)

    def test_explanations_reproduce_every_vote_and_keep_benchmark_unchanged(self):
        path = '/console/api/trust?explain=1'
        self.assertEqual(self.client.get(path).status_code,403)
        self.assertEqual(self.client.get(path+'&explain=1',headers=AUTH).status_code,400)
        report = self.client.get(path,headers=AUTH).json()
        minimum = report['policy']['minimumVotingIdentities']
        outcomes = set()
        for scenario in report["scenarios"]:
            scores = {a["agentId"]:a for a in scenario["scores"]}
            for a in scores.values():
                self.assertTrue(a.pop('sourcePolicy'))
            for case in scenario["decisions"]:
                trace = case.pop("trace")
                self.assertEqual(len(trace["votes"]),len(scores))
                for vote in trace["votes"]:
                    score = scores[vote["agentId"]]
                    eligible = score["eligible"] and vote["verdict"] is not None
                    self.assertEqual(vote["weight"] is not None, eligible)
                    if eligible:
                        self.assertEqual(Fraction(vote["weight"]),Fraction(score["correct"]+1,score["observations"]+2))
                for method in ("majority","weighted"):
                    detail = trace[method]
                    voters = [v for v in trace["votes"] if v["verdict"] is not None
                              and (method=="majority" or v["weight"])]
                    self.assertEqual(len(voters),detail["support"])
                    yes,no = [sum((Fraction(v["weight"]) if method=="weighted" else 1)
                                  for v in voters if v["verdict"] == flag) for flag in (True,False)]
                    self.assertEqual((yes,no),(Fraction(detail["yes"]),Fraction(detail["no"])))
                    expected = None if len(voters)<minimum or yes==no else yes>no
                    self.assertEqual(expected,case[method])
                    outcomes.add(detail["reason"])
        self.assertTrue({"present","absent","insufficient-support"} <= outcomes)
        self.assertEqual(report,run_lab())


class OfflinePreview(unittest.TestCase):
    def test_preview_embeds_the_decision_ui_without_service_or_credentials(self):
        builder = Path(__file__).resolve().parents[1] / "scripts" / "build-dashboard-preview.py"
        page = runpy.run_path(str(builder))["build"]()
        markup, script = page.split("<script>")
        for name in ("case-select", "event-flagged", "voter-select", "decision-evidence"):
            self.assertEqual(markup.count(f'id="{name}"'), 1)
        self.assertIn("Demo reviews clear on reset or reload.", markup)
        self.assertIn("Simulate two publishers and one observer", markup)
        self.assertNotIn('id="token"', markup)
        self.assertNotIn("/console/", page)
        self.assertIn("function createDecisionInspector(", script)
        self.assertEqual(script.count('"trace":'), 36)

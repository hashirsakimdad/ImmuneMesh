"""Fixture reputation, leakage prevention, and operator-boundary tests."""
import json
import unittest
from dataclasses import replace
from fractions import Fraction
from pathlib import Path

from fastapi.testclient import TestClient

from mesh.trust import Claim, Case, calibrate, evaluate, MAX_CLAIMS
from mesh.trust_lab import CALIBRATION, HELDOUT, run_lab
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN


AGENTS = ("sim-a", "sim-b")
CASES = CALIBRATION[:10]


def accurate(agents=AGENTS, cases=CASES):
    return tuple(Claim(a, c.case_id, c.truth) for a in agents for c in cases)


class TrustModelTests(unittest.TestCase):
    def test_score_beta_prior_and_exact_weight(self):
        rows, weights = calibrate(AGENTS, CASES, accurate())
        self.assertEqual([r["scorePercent"] for r in rows], [91.7, 91.7])
        self.assertEqual(weights, {"sim-a":Fraction(11,12), "sim-b":Fraction(11,12)})
        self.assertTrue(all(r["eligible"] for r in rows))

    def test_cold_start_has_neutral_score_but_no_vote(self):
        rows, weights = calibrate(AGENTS, CASES, ())
        self.assertEqual(weights, {})
        self.assertEqual(rows[0]["scorePercent"],50.0)
        self.assertEqual(rows[0]["observations"],0)
        self.assertEqual(rows[0]["falsePositiveRate"],None)
        self.assertEqual(rows[0]["falseNegativeRate"],None)
        self.assertIn("insufficient-history", rows[0]["exclusionReasons"])

    def test_score_at_threshold_is_eligible_below_threshold_not(self):
        claims = tuple(Claim(a, c.case_id, not c.truth if i >= (8 if a == "sim-a" else 7) else c.truth)
                       for a in AGENTS for i,c in enumerate(CASES))
        rows, weights = calibrate(AGENTS, CASES, claims)
        self.assertEqual(rows[0]["scorePercent"],75.0)
        self.assertEqual(weights, {"sim-a":Fraction(3,4)})
        self.assertIn("below-score-threshold",rows[1]["exclusionReasons"])

    def test_abstentions_not_true_negatives_and_class_coverage_gate(self):
        positives = tuple(c for c in CALIBRATION if c.truth)
        rows, weights = calibrate(AGENTS, CALIBRATION, accurate(AGENTS, positives))
        self.assertEqual(weights,{})
        self.assertEqual(rows[0]["observations"],8)
        self.assertEqual(rows[0]["trueNegative"],0)
        self.assertEqual(rows[0]["unscoredCases"],8)
        self.assertIsNone(rows[0]["falsePositiveRate"])
        self.assertIn("insufficient-class-coverage",rows[0]["exclusionReasons"])

    def test_false_positive_and_false_negative_count(self):
        claims = tuple(Claim(a,c.case_id,not c.truth if a=="sim-a" else c.truth) for a in AGENTS for c in CASES)
        rows, weights = calibrate(AGENTS,CASES,claims)
        self.assertEqual((rows[0]["falsePositive"],rows[0]["falseNegative"]),(5,5))
        self.assertEqual(rows[0]["falsePositiveRate"],1.0)
        self.assertEqual(rows[0]["falseNegativeRate"],1.0)
        self.assertNotIn("sim-a",weights)

    def test_identical_repeats_do_not_amplify_or_change_scores(self):
        base=accurate()
        r1,w1=calibrate(AGENTS,CASES,base)
        r2,w2=calibrate(AGENTS,CASES,base*4)
        self.assertEqual(w1,w2)
        for left,right in zip(r1,r2):
            self.assertEqual(left | {"duplicateClaims":30},right)

    def test_conflicting_claims_excluded_regardless_of_order(self):
        base=accurate()+(Claim("sim-a",CASES[0].case_id,not CASES[0].truth),)
        r,w=calibrate(AGENTS,CASES,base)
        self.assertEqual((r,w),calibrate(tuple(reversed(AGENTS)),tuple(reversed(CASES)),tuple(reversed(base))))
        self.assertEqual(r[0]["conflictingCases"],1)
        self.assertEqual(r[0]["observations"],9)
        self.assertNotIn("sim-a",w)
        self.assertIn("conflicting-history",r[0]["exclusionReasons"])

    def test_invalid_cases_and_claims_fail_closed(self):
        valid=Claim("sim-a",CASES[0].case_id,True)
        for bad_cases,bad_claims in [
            (CASES+(CASES[0],),()),
            ((Case("C01","UNKNOWN",True),),()),
            ((Case("C01","IM-003",1),),()),
            (CASES,(replace(valid,agent_id="sim-unknown"),)),
            (CASES,(replace(valid,case_id="MISSING"),)),
            (CASES,(replace(valid,verdict=1),)),
            (CASES,(valid,)*(MAX_CLAIMS+1)),
        ]:
            with self.subTest(cases=len(bad_cases),claims=len(bad_claims)):
                with self.assertRaises(ValueError):
                    calibrate(AGENTS,bad_cases,bad_claims)
        for agents in [("sim-a","sim-a"),(),("a-real-key",)]:
            with self.assertRaises(ValueError):
                calibrate(agents,CASES,())

    def test_disjoint_splits_required(self):
        with self.assertRaisesRegex(ValueError,"overlap"):
            evaluate(AGENTS,CASES,accurate(),CASES,accurate())

    def test_heldout_labels_do_not_change_weights_or_votes(self):
        claims=accurate(AGENTS,HELDOUT)
        actual=evaluate(AGENTS,CASES,accurate(),HELDOUT,claims)
        flipped=evaluate(AGENTS,CASES,accurate(),tuple(replace(c,truth=not c.truth) for c in HELDOUT),claims)
        self.assertEqual(actual["scores"],flipped["scores"])
        self.assertEqual([(d["majority"],d["weighted"]) for d in actual["decisions"]],
                         [(d["majority"],d["weighted"]) for d in flipped["decisions"]])
        self.assertEqual(actual["weighted"]["correct"],12)
        self.assertEqual(flipped["weighted"]["incorrect"],12)

    def test_tie_and_one_identity_abstain(self):
        c=HELDOUT[0]
        for claims in [(Claim("sim-a",c.case_id,True),Claim("sim-b",c.case_id,False)),
                       (Claim("sim-a",c.case_id,True),), ()]:
            outcome=evaluate(AGENTS,CASES,accurate(),(c,),claims)
            for key in ["baseline","weighted"]:
                self.assertEqual(outcome[key]["abstained"],1)
                self.assertEqual(outcome[key]["coverage"],0.0)
                self.assertIsNone(outcome[key]["accuracyOnDecided"])

    def test_heldout_repeat_and_conflict_are_not_extra_support(self):
        c=HELDOUT[0]
        a=Claim("sim-a",c.case_id,True)
        b=Claim("sim-b",c.case_id,False)
        outcome=evaluate(AGENTS,CASES,accurate(),(c,),(a,)*20+(b,))
        self.assertEqual(outcome["heldoutDiagnostics"]["duplicateClaims"],19)
        self.assertEqual(outcome["weighted"]["abstained"],1)
        outcome=evaluate(AGENTS,CASES,accurate(),(c,),(a,b,replace(a,verdict=False)))
        self.assertEqual(outcome["heldoutDiagnostics"]["conflictingCases"],1)
        self.assertEqual(outcome["weighted"]["abstained"],1)

    def test_unweighted_and_weighted_votes_can_differ(self):
        agents=AGENTS+("sim-c","sim-d","sim-e")
        c=HELDOUT[0]
        claims=accurate(AGENTS,CASES)+tuple(Claim(a,x.case_id,not x.truth) for a in agents[2:] for x in CASES)
        heldout=tuple(Claim(a,c.case_id,a in AGENTS) for a in agents)
        outcome=evaluate(agents,CASES,claims,(c,),heldout)
        self.assertEqual(outcome["eligibleIdentities"],2)
        self.assertTrue(outcome["decisions"][0]["weighted"])
        self.assertFalse(outcome["decisions"][0]["majority"])

    def test_exact_weights_resolve_unweighted_tie_between_eligible_reporters(self):
        c=HELDOUT[0]
        claims=tuple(Claim(a,x.case_id,not x.truth if a=="sim-b" and i>=8 else x.truth)
                     for a in AGENTS for i,x in enumerate(CASES))
        result=evaluate(AGENTS,CASES,claims,(c,),(
            Claim("sim-a",c.case_id,c.truth),Claim("sim-b",c.case_id,not c.truth)))
        self.assertEqual(result["eligibleIdentities"],2)
        self.assertIsNone(result["decisions"][0]["majority"])
        self.assertEqual(result["decisions"][0]["weighted"],c.truth)

    def test_fixture_benchmark_reproducible_and_negative_controls_visible(self):
        report=run_lab()
        self.assertEqual(report,run_lab())
        saved=Path(__file__).resolve().parents[1]/"docs/benchmarks/v0.8.0-trust.json"
        self.assertEqual(report,json.loads(saved.read_text(encoding="utf-8")))
        s={s["scenarioId"]:s for s in report["scenarios"]}
        self.assertEqual(s["false-majority"]["weighted"]["correct"],12)
        self.assertEqual(s["false-majority"]["baseline"]["correct"],1)
        self.assertEqual(s["false-majority"]["calibrationDiagnostics"]["duplicateClaims"],240)
        self.assertEqual(s["behavior-shift"]["weighted"]["incorrect"],12)
        self.assertEqual(s["sparse-history"]["weighted"]["abstained"],12)
        self.assertEqual(s["sparse-history"]["baseline"]["correct"],12)
        for scenario in s.values():
            for method in ("baseline","weighted"):
                m=scenario[method]
                self.assertEqual(m["correct"]+m["incorrect"]+m["abstained"],m["total"])
                self.assertEqual(m["truePositive"]+m["trueNegative"],m["correct"])
                self.assertEqual(m["falsePositive"]+m["falseNegative"],m["incorrect"])


class TrustApiTests(unittest.TestCase):
    def setUp(self):
        self.app=make_app(TOKEN,clock=lambda:1800000000)
        self.client=TestClient(self.app,base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)
        self.auth=ADMIN|{"Origin":"http://127.0.0.1","Sec-Fetch-Site":"same-origin"}

    def test_admin_only_and_no_cross_origin_access(self):
        for headers in [{}, {"X-Admin-Token":"wrong"},
                        ADMIN|{"Origin":"http://example.invalid"},
                        ADMIN|{"Sec-Fetch-Site":"cross-site"}]:
            r=self.client.get("/console/api/trust",headers=headers)
            self.assertEqual(r.status_code,403)
        authorized=self.client.get("/console/api/trust",headers=self.auth)
        self.assertEqual(authorized.status_code,200)
        self.assertEqual(authorized.headers["cache-control"],"no-store")
        self.assertEqual(authorized.json(),run_lab())

    def test_lab_no_live_updates_or_registry_access(self):
        seeded=self.client.post("/console/api/demo",headers=self.auth,json={"userAuthorized":True})
        self.assertEqual(seeded.status_code,200)
        before=self.client.get("/console/api/snapshot",headers=self.auth).json()
        report=self.client.get("/console/api/trust",headers=self.auth).json()
        after=self.client.get("/console/api/snapshot",headers=self.auth).json()
        self.assertEqual(before,after)
        for a in before["agents"]:
            self.assertNotIn(a["agentId"],json.dumps(report))
        self.assertEqual(before["registeredAgents"],3)

    def test_no_claim_submission_or_peer_trust_route(self):
        self.assertEqual(self.client.get("/console/api/trust?agentId=sim-a",headers=self.auth).status_code,400)
        self.assertEqual(self.client.post("/console/api/trust",headers=self.auth,json={"agentId":"sim-a"}).status_code,405)
        self.assertEqual(self.client.get("/v1/trust",headers=ADMIN).status_code,404)


if __name__ == "__main__":
    unittest.main()

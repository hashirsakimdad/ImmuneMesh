"""Test time ordering, adaptive evidence, bounded memory and API isolation."""
import json
import unittest
from dataclasses import replace
from fractions import Fraction
from pathlib import Path

from fastapi.testclient import TestClient

from mesh.immune_memory import AgentMemory, IndicatorMemory, DECAY, evaluate_memory
from mesh.memory_lab import STREAM, run_memory_lab
from mesh.trust import Claim
from mesh.trust_lab import CALIBRATION
from mesh.server import make_app
from test_mesh import TOKEN, ADMIN

AGENTS = ("sim-a", "sim-b")


def accurate(agents=AGENTS, cases=CALIBRATION):
    return tuple(Claim(agent, case.case_id, case.truth) for agent in agents for case in cases)


class MemoryTests(unittest.TestCase):
    def test_discounted_evidence_exact_and_no_unverified_label(self):
        memory = AgentMemory()
        memory.seed(True, True, False)
        memory.seed(False, False, False)
        memory.seed(True, False, False)
        memory.advance(None, True, False)
        self.assertEqual(memory.correct, 2 * DECAY)
        self.assertEqual(memory.incorrect, DECAY)
        self.assertEqual(memory.score, Fraction(28,47))
        self.assertEqual(memory.recent[-1], (None,None,False))
        memory.advance(True, True, False)
        self.assertEqual(memory.correct, 2 * DECAY**2 + 1)
        self.assertEqual(memory.incorrect, DECAY**2)

    def test_error_alert_and_recovery_require_adjudicated_feedback(self):
        memory = AgentMemory()
        for _ in range(3):
            event = memory.advance(True, False, False)
        self.assertEqual(event,"alert")
        self.assertTrue(memory.drift)
        self.assertEqual(memory.alerts,1)
        for _ in range(4):
            self.assertIsNone(memory.advance(None, True, False))
        self.assertTrue(memory.drift)
        for _ in range(4):
            event = memory.advance(False, False, False)
        self.assertEqual(event,"recovery")
        self.assertFalse(memory.drift)
        self.assertEqual(memory.recoveries,1)

    def test_error_alert_not_triggered_by_missing_or_single_wrong_report(self):
        memory = AgentMemory()
        for _ in range(6):
            memory.advance(None, False, False)
        memory.advance(True, False, False)
        self.assertFalse(memory.drift)
        self.assertEqual(memory.alerts,0)
        self.assertEqual(memory.incorrect,Fraction(1))

    def test_recovery_can_be_interrupted_by_missing_feedback(self):
        memory=AgentMemory()
        for _ in range(3):
            memory.advance(True,False,False)
        for _ in range(3):
            memory.advance(True,True,False)
        memory.advance(None,True,False)
        memory.advance(True,True,False)
        self.assertTrue(memory.drift)
        self.assertEqual(memory.recoveries,0)

    def test_sliding_history_limits_and_ages_eligibility(self):
        memory=AgentMemory()
        for c in CALIBRATION:
            memory.seed(c.truth,c.truth,False)
        self.assertEqual(memory.reasons(),[])
        for _ in range(16):
            memory.advance(None,True,False)
        self.assertEqual(len(memory.recent),16)
        self.assertIn("insufficient-recent-history",memory.reasons())
        self.assertIn("insufficient-effective-evidence",memory.reasons())
        self.assertLess(memory.score,Fraction(17,18))
        for _ in range(16):
            memory.advance(None,True,False)
        self.assertLess(memory.score,Fraction(3,4))
        self.assertEqual(memory.incorrect,Fraction(0))

    def test_indicator_memory_remembers_only_adjudicated_labels_and_expires(self):
        memory=IndicatorMemory()
        memory.advance(1,"IM-003",True)
        memory.advance(2,"IM-003",False)
        memory.advance(3,"IM-003",True)
        memory.advance(4,"IM-001",None)
        self.assertEqual(memory.report(),[{"indicatorId":"IM-003","present":2,"absent":1,
                                           "lastFeedbackRound":3,"remembered":True}])
        for i in range(5,29):
            memory.advance(i,"IM-003",None)
        self.assertEqual(memory.report(),[])
        self.assertEqual(len(memory.slots),24)

    def test_current_label_cannot_change_current_vote(self):
        c=STREAM[0]
        stream_claims=accurate(AGENTS,(c,))
        original=evaluate_memory(AGENTS,CALIBRATION,accurate(),(c,),stream_claims,(True,))
        flipped=evaluate_memory(AGENTS,CALIBRATION,accurate(),(replace(c,truth=not c.truth),),stream_claims,(True,))
        self.assertEqual(original["timeline"][0]["adaptiveDecision"],flipped["timeline"][0]["adaptiveDecision"])
        self.assertEqual(original["timeline"][0]["eligibleBefore"],flipped["timeline"][0]["eligibleBefore"])
        self.assertNotEqual(original["agents"],flipped["agents"])
        self.assertEqual(original["adaptive"]["correct"],1)
        self.assertEqual(flipped["adaptive"]["incorrect"],1)

    def test_withheld_labels_cannot_change_votes_history_or_alerts(self):
        claims=accurate(AGENTS,STREAM)
        unavailable=(False,)*len(STREAM)
        original=evaluate_memory(AGENTS,CALIBRATION,accurate(),STREAM,claims,unavailable)
        flipped=evaluate_memory(AGENTS,CALIBRATION,accurate(),tuple(replace(c,truth=not c.truth) for c in STREAM),claims,unavailable)
        self.assertEqual(original["agents"],flipped["agents"])
        self.assertEqual(original["indicatorMemory"],flipped["indicatorMemory"])
        self.assertEqual(original["indicatorMemory"],[])
        self.assertEqual(original["driftAlerts"],0)
        self.assertEqual([r["adaptiveDecision"] for r in original["timeline"]],
                         [r["adaptiveDecision"] for r in flipped["timeline"]])
        self.assertEqual(original["adaptive"]["correct"],flipped["adaptive"]["incorrect"])

    def test_stream_order_is_input_order_not_case_id_order(self):
        sequence=tuple(reversed(STREAM[:4]))
        report=evaluate_memory(AGENTS,CALIBRATION,accurate(),sequence,accurate(AGENTS,sequence),(True,)*4)
        self.assertEqual([r["caseId"] for r in report["timeline"]],[c.case_id for c in sequence])
        self.assertEqual([r["round"] for r in report["timeline"]],[1,2,3,4])

    def test_indicator_prior_count_excludes_current_label(self):
        c=STREAM[0]
        before=sum(item.indicator_id==c.indicator_id and item.truth for item in CALIBRATION)
        report=evaluate_memory(AGENTS,CALIBRATION,accurate(),(c,),accurate(AGENTS,(c,)),(True,))
        self.assertEqual(report["timeline"][0]["priorAdjudicatedPresentCount"],before)
        row=next(r for r in report["indicatorMemory"] if r["indicatorId"]==c.indicator_id)
        self.assertEqual(row["present"],before+1)

    def test_duplicate_claims_do_not_alter_online_reputation_or_votes(self):
        c=STREAM[0]
        claims=accurate(AGENTS,(c,))
        a=evaluate_memory(AGENTS,CALIBRATION,accurate(),(c,),claims,(True,))
        b=evaluate_memory(AGENTS,CALIBRATION,accurate(),(c,),claims*7,(True,))
        self.assertEqual(a["agents"],b["agents"])
        self.assertEqual(a["timeline"],b["timeline"])
        self.assertEqual(b["streamDiagnostics"]["duplicateClaims"],12)

    def test_conflicting_slot_does_not_count_as_correct_or_extra_vote(self):
        c=STREAM[0]
        claims=accurate(AGENTS,(c,))+(Claim("sim-a",c.case_id,not c.truth),)
        r=evaluate_memory(AGENTS,CALIBRATION,accurate(),(c,),claims,(True,))
        self.assertEqual(r["adaptive"]["abstained"],1)
        self.assertEqual(r["streamDiagnostics"]["conflictingCases"],1)
        self.assertIn("recent-conflicting-claims",r["agents"][0]["exclusionReasons"])
        self.assertEqual(r["agents"][0]["effectiveCorrect"],14.4)

    def test_split_overlap_and_feedback_types_rejected(self):
        with self.assertRaisesRegex(ValueError,"overlap"):
            evaluate_memory(AGENTS,CALIBRATION,accurate(),CALIBRATION,accurate(),(True,)*16)
        for schedule in [(),(1,),[None],"true"]:
            with self.assertRaisesRegex(ValueError,"feedback"):
                evaluate_memory(AGENTS,CALIBRATION,accurate(),STREAM[:1],accurate(AGENTS,STREAM[:1]),schedule)

    def test_fixture_report_reproducible_and_tradeoffs_preserved(self):
        report=run_memory_lab()
        saved=Path(__file__).resolve().parents[1]/"docs/benchmarks/v0.9.0-memory.json"
        self.assertEqual(report,json.loads(saved.read_text(encoding="utf-8")))
        self.assertEqual(report,run_memory_lab())
        s={r["scenarioId"]:r for r in report["scenarios"]}
        shift=s["shift-recovery"]
        self.assertEqual(shift["frozen"]["correct"],16)
        self.assertEqual(shift["adaptive"]["correct"],21)
        self.assertEqual(shift["adaptive"]["incorrect"],3)
        self.assertEqual(shift["firstAlertRound"],3)
        self.assertEqual(shift["driftAlerts"],4)
        self.assertEqual(shift["recoveries"],4)
        self.assertEqual(shift["timeline"][2]["eligibleBefore"],6)
        self.assertEqual(shift["timeline"][3]["eligibleBefore"],2)
        self.assertEqual(s["feedback-gap"]["feedbackRounds"],0)
        self.assertEqual(s["feedback-gap"]["adaptive"]["abstained"],15)
        self.assertEqual(s["feedback-gap"]["indicatorMemory"],[])
        self.assertEqual(s["feedback-gap"]["driftAlerts"],0)
        self.assertEqual(s["noisy-stable"]["driftAlerts"],1)
        self.assertEqual(s["cold-start"]["adaptive"]["correct"],16)
        self.assertEqual(s["cold-start"]["adaptive"]["abstained"],8)
        for scenario in s.values():
            for method in ("frozen","adaptive"):
                m=scenario[method]
                self.assertEqual(m["correct"]+m["incorrect"]+m["abstained"],m["total"])
                self.assertEqual(m["truePositive"]+m["trueNegative"],m["correct"])
                self.assertEqual(m["falsePositive"]+m["falseNegative"],m["incorrect"])


class MemoryApiTests(unittest.TestCase):
    def setUp(self):
        self.app=make_app(TOKEN,clock=lambda:1800000000)
        self.client=TestClient(self.app,base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)
        self.auth=ADMIN|{"Origin":"http://127.0.0.1","Sec-Fetch-Site":"same-origin"}

    def test_authenticated_local_only_no_store(self):
        for headers in [{},{"X-Admin-Token":"wrong"},ADMIN|{"Origin":"http://example.invalid"},
                        ADMIN|{"Sec-Fetch-Site":"cross-site"}]:
            self.assertEqual(self.client.get("/console/api/memory",headers=headers).status_code,403)
        response=self.client.get("/console/api/memory",headers=self.auth)
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.headers["cache-control"],"no-store")
        self.assertEqual(response.json(),run_memory_lab())

    def test_memory_does_not_modify_or_read_live_registry(self):
        self.assertEqual(self.client.post("/console/api/demo",headers=self.auth,json={"userAuthorized":True}).status_code,200)
        before=self.client.get("/console/api/snapshot",headers=self.auth).json()
        report=self.client.get("/console/api/memory",headers=self.auth).json()
        after=self.client.get("/console/api/snapshot",headers=self.auth).json()
        self.assertEqual(before,after)
        for agent in before["agents"]:
            self.assertNotIn(agent["agentId"],json.dumps(report))

    def test_no_arbitrary_label_ingestion(self):
        self.assertEqual(self.client.get("/console/api/memory?label=true",headers=self.auth).status_code,400)
        self.assertEqual(self.client.post("/console/api/memory",headers=self.auth,json={"label":True}).status_code,405)
        self.assertEqual(self.client.get("/v1/memory",headers=ADMIN).status_code,404)


if __name__ == "__main__":
    unittest.main()

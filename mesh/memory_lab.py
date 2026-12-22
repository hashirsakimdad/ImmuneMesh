"""Deterministic, time-ordered synthetic immune-memory evaluation."""
import json

from .immune_memory import (
    DECAY, RECENT_ROUNDS, INDICATOR_ROUNDS, DRIFT_WINDOW, DRIFT_ERRORS,
    RECOVERY_SUCCESSES, MIN_EFFECTIVE_EVIDENCE, evaluate_memory,
)
from .trust import Case, Claim, MIN_OBSERVATIONS, MIN_PER_CLASS, MIN_SUPPORT, THRESHOLD
from .trust_lab import CALIBRATION

# Explicit, balanced, ordered labels; distinct case identifiers.
STREAM = (
    Case("S01", "IM-003", True), Case("S02", "IM-H003", False),
    Case("S03", "IM-C001", False), Case("S04", "IM-003", True),
    Case("S05", "IM-T001", True), Case("S06", "IM-001", False),
    Case("S07", "IM-H003", True), Case("S08", "IM-C001", False),
    Case("S09", "IM-003", True), Case("S10", "IM-H001", False),
    Case("S11", "IM-C004", True), Case("S12", "IM-T002", False),
    Case("S13", "IM-003", False), Case("S14", "IM-H003", True),
    Case("S15", "IM-T001", False), Case("S16", "IM-C004", True),
    Case("S17", "IM-003", True), Case("S18", "IM-H001", False),
    Case("S19", "IM-C001", True), Case("S20", "IM-001", False),
    Case("S21", "IM-003", True), Case("S22", "IM-H003", False),
    Case("S23", "IM-C004", False), Case("S24", "IM-T001", True),
)
# Names identify scheduled behavior only in fixtures, never actual agents.
STABLE = (("sim-reliable-a", "reliable"), ("sim-reliable-b", "reliable"))
SHIFT = STABLE + tuple((f"sim-shift-{i}", "shift") for i in range(1, 5))
EXPERIMENTS = (
    ("shift-recovery", "Behavior shift and recovery",
     "Four of six initially accurate reporters become inaccurate for eight rounds, then return to correct reporting. Resolved labels arrive only after each prediction.",
     SHIFT, (True,) * len(STREAM),
     "With verified feedback, the baseline can react to a burst of errors. It cannot predict the first changed reports, and clearing an alert does not instantly restore eligibility."),
    ("feedback-gap", "No adjudicated feedback",
     "The same reporting behavior occurs, but no stream labels are revealed to the adaptive scorer.",
     SHIFT, (False,) * len(STREAM),
     "Without adjudicated feedback, the model cannot establish whether a report is correct. Evidence decays and conservative abstention replaces unsupported decisions."),
    ("noisy-stable", "Ordinary noisy reporting",
     "Two consistently accurate reporters and three occasionally inaccurate reporters. One experiences a short error burst without malicious intent.",
     STABLE + (("sim-noisy-a", "noise"), ("sim-noisy-b", "noise"), ("sim-burst", "burst")),
     (True,) * len(STREAM),
     "An error alert indicates a recent mismatch pattern, not malicious intent. Ordinary noisy data can also trigger it."),
    ("cold-start", "Sparse history with new feedback",
     "One accurate reporter has a full calibration history; four other equally accurate reporters have only two prior observations and then submit correct claims.",
     STABLE[:1] + tuple((f"sim-limited-{i}", "limited") for i in range(1, 5)),
     (True,) * len(STREAM),
     "Independent feedback can gradually establish enough recent evidence for previously sparse reporters. Earlier abstentions remain part of the reported cost."),
)


def _claims(profiles, cases, calibration):
    claims = []
    for agent, profile in profiles:
        for index, case in enumerate(cases):
            if profile == "limited" and calibration and index not in (0, 1):
                continue
            verdict = case.truth
            if profile == "shift" and not calibration and index < 8:
                verdict = not verdict
            if profile == "noise" and index % 8 == 3:
                verdict = not verdict
            if profile == "burst" and not calibration and index in (7, 8, 9):
                verdict = not verdict
            claims.append(Claim(agent, case.case_id, verdict))
    return tuple(claims)


def run_memory_lab():
    scenarios = []
    for scenario_id, title, description, profiles, feedback, takeaway in EXPERIMENTS:
        result = evaluate_memory(
            tuple(agent for agent, _ in profiles),
            CALIBRATION, _claims(profiles, CALIBRATION, True),
            STREAM, _claims(profiles, STREAM, False), feedback,
        )
        scenarios.append({"scenarioId": scenario_id, "title": title, "description": description,
                          "takeaway": takeaway, **result})
    return {
        "schemaVersion": 1, "basis": "scripted-synthetic-temporal-feedback",
        "policy": {
            "decay": float(DECAY), "recentRounds": RECENT_ROUNDS, "indicatorRounds": INDICATOR_ROUNDS,
            "driftWindow": DRIFT_WINDOW, "driftErrors": DRIFT_ERRORS,
            "recoverySuccesses": RECOVERY_SUCCESSES, "minimumEffectiveEvidence": int(MIN_EFFECTIVE_EVIDENCE),
            "minimumObservations": MIN_OBSERVATIONS, "minimumPerClass": MIN_PER_CLASS,
            "scoreThresholdPercent": int(THRESHOLD * 100), "minimumVotingIdentities": MIN_SUPPORT,
        },
        "limitations": "Scripted labels and fixture identities only. Temporal observations are not independent security incidents; flags are not proof of malicious intent. No live reputation, incident detection, registry changes or automatic enforcement. Memory is bounded and resets on every evaluation.",
        "scenarios": scenarios,
    }


if __name__ == "__main__":
    print(json.dumps(run_memory_lab(), indent=2, sort_keys=True))

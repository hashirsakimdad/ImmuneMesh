"""Time-ordered, bounded synthetic immune memory baseline.

This is an isolated research simulation, not a live peer reputation store,
an intrusion detector, a firewall, or an automatic enforcement policy.
Only adjudicated fixture labels update correctness; predictions happen first.
"""
from collections import deque
from dataclasses import dataclass, field
from fractions import Fraction

from .trust import (
    MIN_OBSERVATIONS, MIN_PER_CLASS, THRESHOLD, _normalize, _require,
    _vote, _metrics, calibrate,
)

DECAY = Fraction(9, 10)
RECENT_ROUNDS = 16
INDICATOR_ROUNDS = 24
DRIFT_WINDOW = 4
DRIFT_ERRORS = 3
RECOVERY_SUCCESSES = 4
MIN_EFFECTIVE_EVIDENCE = Fraction(4)


@dataclass
class AgentMemory:
    correct: Fraction = Fraction(0)
    incorrect: Fraction = Fraction(0)
    # Entries are (adjudicated label or None, correctness or None, conflict).
    recent: deque = field(default_factory=lambda: deque(maxlen=RECENT_ROUNDS))
    drift: bool = False
    alerts: int = 0
    recoveries: int = 0

    @property
    def score(self):
        return (self.correct + 1) / (self.correct + self.incorrect + 2)

    def reasons(self):
        observations = [label for label, result, _ in self.recent if result is not None]
        reasons = []
        if len(observations) < MIN_OBSERVATIONS:
            reasons.append("insufficient-recent-history")
        if observations.count(True) < MIN_PER_CLASS or observations.count(False) < MIN_PER_CLASS:
            reasons.append("insufficient-class-coverage")
        if self.correct + self.incorrect < MIN_EFFECTIVE_EVIDENCE:
            reasons.append("insufficient-effective-evidence")
        if any(conflict for _, _, conflict in self.recent):
            reasons.append("recent-conflicting-claims")
        if self.score < THRESHOLD:
            reasons.append("below-score-threshold")
        if self.drift:
            reasons.append("recent-error-alert")
        return reasons

    def seed(self, label, verdict, conflict):
        # The original v0.8 calibration observations have unit weight.
        result = None if verdict is None else verdict == label
        self.recent.append((label, result, conflict))
        if result is True:
            self.correct += 1
        elif result is False:
            self.incorrect += 1

    def advance(self, label, verdict, conflict):
        """Advance one round after prediction; missing feedback never becomes a label."""
        self.correct *= DECAY
        self.incorrect *= DECAY
        result = None if label is None or verdict is None else verdict == label
        self.recent.append((label, result, conflict))
        if result is True:
            self.correct += 1
        elif result is False:
            self.incorrect += 1
        recent = [r for _, r, _ in self.recent]
        if not self.drift and result is False and recent[-DRIFT_WINDOW:].count(False) >= DRIFT_ERRORS:
            self.drift = True
            self.alerts += 1
            return "alert"
        if self.drift and recent[-RECOVERY_SUCCESSES:] == [True] * RECOVERY_SUCCESSES:
            self.drift = False
            self.recoveries += 1
            return "recovery"
        return None

    def report(self, agent, initial):
        reasons = self.reasons()
        return {
            "agentId": agent, "initialScorePercent": initial,
            "scorePercent": round(100 * float(self.score), 1),
            "effectiveCorrect": round(float(self.correct), 4),
            "effectiveIncorrect": round(float(self.incorrect), 4),
            "recentObservations": sum(r is not None for _, r, _ in self.recent),
            "driftAlert": self.drift, "alerts": self.alerts,
            "recoveries": self.recoveries, "eligible": not reasons, "exclusionReasons": reasons,
        }


class IndicatorMemory:
    """Keep a rolling window of adjudicated indicator labels, never peer votes."""
    def __init__(self):
        self.slots = deque(maxlen=INDICATOR_ROUNDS)

    def advance(self, round_number, indicator, label):
        # Missing feedback still ages the memory. No unverified claim is stored.
        self.slots.append((round_number, indicator if label is not None else None, label))

    def positive_count(self, indicator):
        return sum(i == indicator and label is True for _, i, label in self.slots)

    def report(self):
        rows = {}
        for round_number, indicator, label in self.slots:
            if label is None:
                continue
            row = rows.setdefault(indicator, {"indicatorId": indicator, "present": 0, "absent": 0,
                                              "lastFeedbackRound": round_number})
            row["present" if label else "absent"] += 1
            row["lastFeedbackRound"] = round_number
        return [rows[i] | {"remembered": rows[i]["present"] >= 2} for i in sorted(rows)]


def _conflict_slots(claims, resolved):
    # Inputs have already been validated by the baseline normalizer.
    return {(c.agent_id, c.case_id) for c in claims} - set(resolved)


def _outcome(decision, truth):
    return "abstained" if decision is None else "correct" if decision == truth else "incorrect"


def evaluate_memory(agents, calibration_cases, calibration_claims, stream_cases,
                    stream_claims, feedback_available):
    """Predict, then reveal the current label if the independent fixture allows it.

    The supplied sequence order is the clock, not a sortable case ID. Offline
    evaluation can see all truths, but the adaptation path receives None
    on rounds where adjudication is unavailable.
    """
    _, calibration_resolved, calibration_diag = _normalize(agents, calibration_cases, calibration_claims)
    stream, resolved, stream_diag = _normalize(agents, stream_cases, stream_claims)
    _require(not {c.case_id for c in calibration_cases}.intersection(stream), "calibration/stream overlap")
    _require(type(feedback_available) in (tuple, list) and len(feedback_available) == len(stream_cases)
             and all(type(f) is bool for f in feedback_available), "invalid feedback schedule")
    initial_rows, frozen = calibrate(agents, calibration_cases, calibration_claims)
    initial = {row["agentId"]: row["scorePercent"] for row in initial_rows}
    memories = {a: AgentMemory() for a in sorted(agents)}
    indicators = IndicatorMemory()
    calibration_conflicts = _conflict_slots(calibration_claims, calibration_resolved)
    stream_conflicts = _conflict_slots(stream_claims, resolved)
    for index, case in enumerate(calibration_cases):
        indicators.advance(index - len(calibration_cases) + 1, case.indicator_id, case.truth)
        for agent, memory in memories.items():
            key = (agent, case.case_id)
            memory.seed(case.truth, calibration_resolved.get(key), key in calibration_conflicts)

    frozen_decisions, adaptive_decisions, timeline = [], [], []
    for round_number, (case, available) in enumerate(zip(stream_cases, feedback_available), start=1):
        # All inputs to the votes are previous state and the current peer claims.
        # The current truth is deliberately not passed to either voting call.
        weights = {a: m.score for a, m in memories.items() if not m.reasons()}
        frozen_vote = _vote(case.case_id, resolved, frozen)
        adaptive_vote = _vote(case.case_id, resolved, weights)
        frozen_decisions.append(frozen_vote)
        adaptive_decisions.append(adaptive_vote)
        prior_positive = indicators.positive_count(case.indicator_id)

        # The independent fixture adjudicator reveals the label only now.
        disclosed = case.truth if available else None
        alerts, recoveries = [], []
        for agent, memory in memories.items():
            key = (agent, case.case_id)
            event = memory.advance(disclosed, resolved.get(key), key in stream_conflicts)
            if event == "alert":
                alerts.append(agent)
            elif event == "recovery":
                recoveries.append(agent)
        indicators.advance(round_number, case.indicator_id, disclosed)
        timeline.append({
            "round": round_number, "caseId": case.case_id, "indicatorId": case.indicator_id,
            "offlineLabel": case.truth, "feedbackAvailable": available,
            "frozenDecision": frozen_vote, "adaptiveDecision": adaptive_vote,
            "frozenOutcome": _outcome(frozen_vote, case.truth),
            "adaptiveOutcome": _outcome(adaptive_vote, case.truth),
            "priorAdjudicatedPresentCount": prior_positive,
            "eligibleBefore": len(weights),
            "eligibleAfter": sum(not m.reasons() for m in memories.values()),
            "alerts": alerts, "recoveries": recoveries,
        })
    return {
        "calibrationCases": len(calibration_cases), "streamCases": len(stream_cases),
        "identities": len(agents), "feedbackRounds": sum(feedback_available),
        "initialFrozenEligible": len(frozen),
        "frozen": _metrics(stream_cases, frozen_decisions),
        "adaptive": _metrics(stream_cases, adaptive_decisions),
        "driftAlerts": sum(m.alerts for m in memories.values()),
        "recoveries": sum(m.recoveries for m in memories.values()),
        "firstAlertRound": next((r["round"] for r in timeline if r["alerts"]), None),
        "calibrationDiagnostics": {
            "duplicateClaims": sum(d["duplicates"] for d in calibration_diag.values()),
            "conflictingCases": sum(d["conflicts"] for d in calibration_diag.values()),
        },
        "streamDiagnostics": {
            "duplicateClaims": sum(d["duplicates"] for d in stream_diag.values()),
            "conflictingCases": sum(d["conflicts"] for d in stream_diag.values()),
        },
        "agents": [m.report(a, initial[a]) for a, m in memories.items()],
        "indicatorMemory": indicators.report(),
        "timeline": timeline,
    }

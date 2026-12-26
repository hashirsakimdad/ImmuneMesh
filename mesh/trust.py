"""Explainable *fixture-only* reputation baseline.

Truth labels are provided by a trusted synthetic experiment, never inferred
from peer votes. This module is not an authentication or admission policy.
"""
from dataclasses import dataclass
from fractions import Fraction
import re

from .protocol import INDICATORS

MAX_IDENTITIES = 64
MAX_CASES = 128
MAX_CLAIMS = 16384
MIN_OBSERVATIONS = 8
MIN_PER_CLASS = 4
MIN_SUPPORT = 2
THRESHOLD = Fraction(3, 4)


@dataclass(frozen=True, slots=True)
class Case:
    case_id: str
    indicator_id: str
    truth: bool


@dataclass(frozen=True, slots=True)
class Claim:
    agent_id: str
    case_id: str
    verdict: bool


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _identifier(value, pattern):
    return type(value) is str and re.fullmatch(pattern, value) is not None


def _normalize(agents, cases, claims):
    """Group by (identity, case). Ignore duplicate votes; exclude conflicts.

    Absence and conflicting slots are unscored, not true negatives. All
    inputs are bounded; this is an in-process trusted fixture API only.
    """
    _require(type(agents) in (tuple, list) and 1 <= len(agents) <= MAX_IDENTITIES, "invalid identities")
    _require(all(_identifier(a, r"sim-[a-z0-9-]{1,48}") for a in agents), "invalid fixture identity")
    _require(len(set(agents)) == len(agents), "duplicate identity")
    _require(type(cases) in (tuple, list) and 1 <= len(cases) <= MAX_CASES, "invalid cases")
    _require(type(claims) in (tuple, list) and len(claims) <= MAX_CLAIMS, "invalid claims")
    by_id = {}
    for c in cases:
        _require(type(c) is Case and _identifier(c.case_id, r"[A-Z][A-Z0-9-]{0,31}")
                 and type(c.indicator_id) is str and c.indicator_id in INDICATORS
                 and type(c.truth) is bool, "invalid labelled case")
        _require(c.case_id not in by_id, "duplicate case")
        by_id[c.case_id] = c
    per_agent = {a: {"duplicates": 0, "conflicts": 0} for a in agents}
    grouped = {}
    for c in claims:
        _require(type(c) is Claim and type(c.agent_id) is str and c.agent_id in per_agent
                 and type(c.case_id) is str and c.case_id in by_id and type(c.verdict) is bool,
                 "invalid claim")
        key = (c.agent_id, c.case_id)
        votes = grouped.setdefault(key, set())
        if c.verdict in votes:
            per_agent[c.agent_id]["duplicates"] += 1
        votes.add(c.verdict)
    resolved = {}
    for key, votes in grouped.items():
        if len(votes) == 1:
            resolved[key] = next(iter(votes))
        else:
            per_agent[key[0]]["conflicts"] += 1
    return by_id, resolved, per_agent


def _ratio(num, den):
    return round(num / den, 4) if den else None


def calibrate(agents, cases, claims):
    """Return explainable score rows and exact weights for eligible identities."""
    by_id, resolved, diag = _normalize(agents, cases, claims)
    rows, weights = [], {}
    for agent in sorted(agents):
        tp = tn = fp = fn = 0
        for case_id, c in by_id.items():
            verdict = resolved.get((agent, case_id))
            if verdict is None:
                continue
            if verdict and c.truth:
                tp += 1
            elif not verdict and not c.truth:
                tn += 1
            elif verdict:
                fp += 1
            else:
                fn += 1
        correct, wrong = tp + tn, fp + fn
        n = correct + wrong
        # Beta(1,1) prior, posterior mean under a Bernoulli model of
        # correctness. Exact rational arithmetic is used for the gate/vote.
        score = Fraction(correct + 1, n + 2)
        reasons = []
        if n < MIN_OBSERVATIONS:
            reasons.append("insufficient-history")
        if tp + fn < MIN_PER_CLASS or tn + fp < MIN_PER_CLASS:
            reasons.append("insufficient-class-coverage")
        if diag[agent]["conflicts"]:
            reasons.append("conflicting-history")
        if score < THRESHOLD:
            reasons.append("below-score-threshold")
        eligible = not reasons
        if eligible:
            weights[agent] = score
        rows.append({
            "agentId": agent, "scorePercent": round(100 * float(score), 1),
            "observations": n, "correct": correct, "incorrect": wrong,
            "unscoredCases": len(cases) - n,
            "truePositive": tp, "trueNegative": tn, "falsePositive": fp, "falseNegative": fn,
            "falsePositiveRate": _ratio(fp, tn + fp),
            "falseNegativeRate": _ratio(fn, tp + fn),
            "duplicateClaims": diag[agent]["duplicates"],
            "conflictingCases": diag[agent]["conflicts"],
            "eligible": eligible, "exclusionReasons": reasons,
        })
    return rows, weights


def _vote(case_id, resolved, weights, trace=None):
    # Exact arithmetic; no order-based tie breaking.
    voters = [(weight, resolved[(agent, case_id)]) for agent, weight in weights.items()
              if (agent, case_id) in resolved]
    yes = sum((weight for weight, vote in voters if vote), Fraction(0))
    no = sum((weight for weight, vote in voters if not vote), Fraction(0))
    reason = ("insufficient-support" if len(voters) < MIN_SUPPORT else
              "tie" if yes == no else "present" if yes > no else "absent")
    if trace is not None:
        trace.update(support=len(voters), yes=str(yes), no=str(no), reason=reason)
    return {"present": True, "absent": False}.get(reason)


def _metrics(cases, decisions):
    tp = tn = fp = fn = abstain_true = abstain_false = 0
    for c, verdict in zip(cases, decisions):
        if verdict is None:
            if c.truth:
                abstain_true += 1
            else:
                abstain_false += 1
        elif verdict and c.truth:
            tp += 1
        elif not verdict and not c.truth:
            tn += 1
        elif verdict:
            fp += 1
        else:
            fn += 1
    correct, incorrect = tp + tn, fp + fn
    decided = correct + incorrect
    return {
        "total": len(cases), "correct": correct, "incorrect": incorrect,
        "abstained": abstain_true + abstain_false,
        "coverage": _ratio(decided, len(cases)), "accuracyOnDecided": _ratio(correct, decided),
        "truePositive": tp, "trueNegative": tn, "falsePositive": fp, "falseNegative": fn,
        "abstainedPositive": abstain_true, "abstainedNegative": abstain_false,
    }


def evaluate(agents, calibration_cases, calibration_claims, heldout_cases, heldout_claims, *, explain=False):
    """Fit only to calibration labels; freeze weights before held-out voting."""
    scores, weights = calibrate(agents, calibration_cases, calibration_claims)
    cases, resolved, diag = _normalize(agents, heldout_cases, heldout_claims)
    _require(not {c.case_id for c in calibration_cases}.intersection(cases), "calibration/heldout case overlap")
    # Raw comparison still deduplicates and excludes conflicting slots.
    raw_weights = {agent: Fraction(1) for agent in agents}
    ordered = sorted(cases.values(), key=lambda c: c.case_id)
    raw, filtered, decisions = [], [], []
    # Trace the same normalized claims and exact weights used to decide.
    # The held-out label is attached only after both votes are complete.
    for case in ordered:
        baseline, weighted = {}, {}
        a = _vote(case.case_id, resolved, raw_weights, baseline if explain else None)
        b = _vote(case.case_id, resolved, weights, weighted if explain else None)
        raw.append(a)
        filtered.append(b)
        decision = dict(caseId=case.case_id, indicatorId=case.indicator_id,
                        label=case.truth, majority=a, weighted=b)
        if explain:
            votes = []
            for agent in sorted(agents):
                verdict = resolved.get((agent, case.case_id))
                counted = agent in weights and verdict is not None
                votes.append(dict(agentId=agent, verdict=verdict,
                                  weight=str(weights[agent]) if counted else None))
            decision["trace"] = dict(majority=baseline, weighted=weighted, votes=votes)
        decisions.append(decision)
    return {
        "calibrationCases": len(calibration_cases), "heldoutCases": len(heldout_cases),
        "identities": len(agents), "eligibleIdentities": len(weights), "scores": scores,
        "calibrationDiagnostics": {
            "duplicateClaims": sum(row["duplicateClaims"] for row in scores),
            "conflictingCases": sum(row["conflictingCases"] for row in scores),
        },
        "heldoutDiagnostics": {
            "duplicateClaims": sum(row["duplicates"] for row in diag.values()),
            "conflictingCases": sum(row["conflicts"] for row in diag.values()),
        },
        "baseline": _metrics(ordered, raw), "weighted": _metrics(ordered, filtered),
        "decisions": decisions,
    }

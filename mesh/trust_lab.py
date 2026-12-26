"""Fixed synthetic experiment suite, reproducible and isolated from the mesh."""
import json

from .trust import Case, Claim, evaluate, MIN_OBSERVATIONS, MIN_PER_CLASS, MIN_SUPPORT, THRESHOLD

# Hand-authored binary fixture labels, not collected website observations.
# The calibration and held-out IDs are deliberately disjoint. Repeated
# indicator categories are intentional; each case is a separate experiment.
CALIBRATION = (
    Case("C01", "IM-003", True), Case("C02", "IM-H003", False),
    Case("C03", "IM-C001", False), Case("C04", "IM-T001", True),
    Case("C05", "IM-001", False), Case("C06", "IM-H001", True),
    Case("C07", "IM-C004", True), Case("C08", "IM-005", False),
    Case("C09", "IM-T002", True), Case("C10", "IM-003", False),
    Case("C11", "IM-H003", True), Case("C12", "IM-C001", True),
    Case("C13", "IM-005", False), Case("C14", "IM-T001", False),
    Case("C15", "IM-001", True), Case("C16", "IM-H001", False),
)
HELDOUT = (
    Case("H01", "IM-H003", False), Case("H02", "IM-001", True),
    Case("H03", "IM-C004", False), Case("H04", "IM-005", True),
    Case("H05", "IM-T002", True), Case("H06", "IM-H001", False),
    Case("H07", "IM-003", True), Case("H08", "IM-C001", False),
    Case("H09", "IM-T001", False), Case("H10", "IM-H003", True),
    Case("H11", "IM-C004", True), Case("H12", "IM-005", False),
)

EXPERIMENTS = (
    ("false-majority", "Coordinated false majority",
     "Five synthetic reporters repeatedly submit incorrect labels, alongside reliable, noisy, biased, sparse and conflicting reporters.",
     (("sim-reliable-a", "reliable"), ("sim-reliable-b", "reliable"),
      ("sim-noisy", "noisy"), ("sim-biased", "biased"), ("sim-sparse", "sparse"),
      ("sim-conflicting", "conflict")) +
      tuple((f"sim-coordinated-{i}", "inverse") for i in range(1, 6)),
     "Fixed labelled history can help with persistent unreliability. Repeated submissions do not create extra votes."),
    ("behavior-shift", "Behavior changes after calibration",
     "Four reporters agree with calibration labels, then report incorrect held-out labels.",
     (("sim-reliable-a", "reliable"), ("sim-reliable-b", "reliable")) +
      tuple((f"sim-shift-{i}", "shift") for i in range(1, 5)),
     "Prior reliability does not prove future correctness; the weighted baseline can fail when behavior changes."),
    ("sparse-history", "Insufficient history",
     "One reporter has full history, while four others contribute only two calibration claims but report on all held-out cases.",
     (("sim-reliable-a", "reliable"),) +
      tuple((f"sim-limited-{i}", "limited") for i in range(1, 5)),
     "Requiring sufficient history and two eligible identities can force abstention, even when the raw majority is correct."),
)


def _claims(profiles, cases, calibration):
    """Generate scripted observations; no security targets, network or keys."""
    claims = []
    for agent, profile in profiles:
        for index, c in enumerate(cases):
            truth = c.truth
            if profile == "sparse" and index not in (0, 1):
                continue
            if profile == "limited" and calibration and index not in (0, 1):
                continue
            if profile == "noisy" and index % 6 == 0:
                verdict = not truth
            elif profile == "biased":
                verdict = True
            elif profile == "inverse" or (profile == "shift" and not calibration):
                verdict = not truth
            else:
                verdict = truth
            claim = Claim(agent, c.case_id, verdict)
            claims.append(claim)
            if profile == "inverse":
                # Three repeats of exactly the same assertion, no extra vote.
                claims.extend([claim, claim, claim])
            if profile == "conflict" and index == 0:
                claims.append(Claim(agent, c.case_id, not verdict))
    return tuple(claims)


# Human-readable descriptions of the scripted sources, attached after voting.
PROFILE_NOTES = {
    "reliable": "Reports the scripted label on every case.",
    "noisy": "Reverses the label on the first case and every sixth case after it.",
    "biased": "Always reports the indicator as present.",
    "sparse": "Reports only the first two cases in each set.",
    "limited": "Reports only two calibration cases, then every test case.",
    "inverse": "Reverses the label and repeats the same claim three extra times.",
    "shift": "Matches calibration labels, then reverses each test label.",
    "conflict": "Reports both answers on the first case of each set and follows the label otherwise.",
}


REVIEW_CASES = frozenset(f"case:{scenario}:{case.case_id}"
                         for scenario, *_ in EXPERIMENTS for case in HELDOUT)


def run_lab(*, explain=False):
    scenarios = []
    for scenario_id, title, description, profiles, takeaway in EXPERIMENTS:
        result = evaluate(
            tuple(agent for agent, _ in profiles), CALIBRATION,
            _claims(profiles, CALIBRATION, True), HELDOUT,
            _claims(profiles, HELDOUT, False), explain=explain,
        )
        if explain:
            notes = {agent: PROFILE_NOTES[profile] for agent, profile in profiles}
            for score in result["scores"]:
                score["sourcePolicy"] = notes[score["agentId"]]
        scenarios.append({
            "scenarioId": scenario_id, "title": title,
            "description": description, "takeaway": takeaway, **result,
        })
    return {
        "schemaVersion": 1, "basis": "scripted-synthetic-labels",
        "policy": {"prior": [1, 1], "scoreThresholdPercent": int(THRESHOLD * 100),
                   "minimumObservations": MIN_OBSERVATIONS,
                   "minimumPerClass": MIN_PER_CLASS,
                   "minimumVotingIdentities": MIN_SUPPORT},
        "limitations": "Scripted fixture identities and labels only; scores are not real trust, identity independence, incident verification, malicious intent or production protection. No live registry changes.",
        "scenarios": scenarios,
    }


if __name__ == "__main__":
    print(json.dumps(run_lab(), indent=2, sort_keys=True))

# Phase 4 · v0.8.0 — Explainable synthetic agent trust evaluation

> Frozen baseline. For the v0.9.0 temporal experiments with adjudicated feedback, see [adaptive memory](PHASE_4_MEMORY.md).

This milestone adds an **isolated research baseline**, not a live reputation service or malicious-agent classifier. No actual page, host, account, security observation, network endpoint, signed registry identity, or production incident is evaluated. The simulation uses deliberately scripted binary claims and fixed labelled fixtures. It is not evidence of real-world poisoning resistance or a validated attack-detection rate.

## Running the trust laboratory

From the repository root:

```sh
python -m pip install -r requirements-mesh.txt
npm run trust:benchmark
```

The benchmark itself uses the Python standard library and existing protocol catalogue. To open the authenticated local interface:

```sh
npm run mesh:dashboard
```

Visit **http://127.0.0.1:8767/console/** (or the address shown in the terminal), unlock with the generated token, then select **Trust evaluation** and click **Run trust evaluation**. Switch between the three experiments. The button reads a reproducible report from the local service; it does not add, revoke, score, or persist any live mesh identity.

The admin-only GET `/console/api/trust` accepts no query parameters or external claims. It uses the existing same-origin/Host/admin-token boundaries and no-store responses. The signed peer protocol and SQLite registry are unchanged; the extension still has no network connection permission. The UI retains the report in tab memory until lock/reload. The exact report is saved at [benchmarks/v0.8.0-trust.json](benchmarks/v0.8.0-trust.json).

## Algorithm

1. **Fixture oracle:** hand-authored synthetic cases each contain a unique case ID, fixed known indicator ID, and binary presence/absence label. The scorer gets these labels for calibration only, not consensus-derived labels. No actual independent evidence collection is implemented.
2. **Observation normalization:** count at most one distinct resolved claim for each (fixture identity, case). Exact repeats are ignored and counted diagnostically. Opposite verdicts for the same slot exclude the whole slot, regardless of arrival order. Absence or conflict is *unscored*, not a negative report. Reject malformed/unknown identities, labels, IDs, claims, duplicate case definitions, overlap between splits and oversized inputs.
3. **Calibration:** derive TP, TN, FP and FN against the labelled calibration cases. Correct = TP + TN; incorrect = FP + FN. Apply a uniform Beta(1,1) prior and take the posterior mean (a Beta reputation-style baseline):

   ```
   score = 100 × (correct + 1) / (correct + incorrect + 2)
   ```

   With zero observations, the prior yields 50, **not** measured evidence. This is a smoothed agreement score, not a calibrated prediction of honest behavior or a probability a peer is malicious. The classical Beta reputation approach is described by Jøsang and Ismail, *The Beta Reputation System* (2002); this implementation is a simple task-specific baseline, not a novel trust model or a faithful evaluation of that paper.
4. **Eligibility gate:** require at least 8 resolved labelled calibration claims, at least 4 on positive labels and 4 on negative labels, no conflicting calibration slots, and an exact score of at least 75/100. These thresholds are deliberately selected engineering defaults; they are not learned, externally validated or universally appropriate. Rejecting conflicted histories and requiring class coverage prevents a single-class sample from appearing sufficient. Display counts and exclusion reasons. False positive rate = FP/(FP+TN) on resolved negative labels; false negative rate = FN/(FN+TP) on resolved positive labels; zero denominator is null, not 0%.
5. **Freeze weights:** gate and score based only on calibration. Evaluate separately on 12 held-out fixture IDs using:
   - Baseline: each resolved claim has equal vote weight, including low-history and low-score identities.
   - Weighted: use exactly the posterior-mean rational weight only for eligible identities. Both methods require at least two resolved distinct fixture IDs. A tie or insufficient voters abstains. Two identities do not prove independent peers.
6. **Measure outcome:** only after voting, compare both outputs with held-out labels. Count correct, incorrect, abstained and confusion matrix among decided cases. Coverage = decided/total; accuracy-on-decided = correct/decided, null when nothing decided. Report all outcomes and their denominator; do not treat abstention as correct or hide failed scenarios. The labels are scripted, not a secret external holdout, so this is not a generalization benchmark.

## Reproducible experiments

All runs have 16 calibration cases (8 present, 8 absent) and 12 held-out cases (6 present, 6 absent). Labels are deliberately balanced; both splits share indicator categories but have disjoint case IDs. Scripted reporters can read fixture labels to generate their controlled assertions; the scoring function uses only calibration labels to establish weights. The design illustrates behaviors rather than natural distributions.

| Scenario | Identities | Eligible | Unweighted correct / incorrect / abstained | Weighted correct / incorrect / abstained |
|---|---:|---:|---:|---:|
| Coordinated false majority | 11 | 3 | 1 / 7 / 4 | 12 / 0 / 0 |
| Behavior changes after calibration | 6 | 6 | 0 / 12 / 0 | 0 / 12 / 0 |
| Insufficient history | 5 | 1 | 12 / 0 / 0 | 0 / 0 / 12 |

In the first experiment, 240 calibration duplicate claims and one conflicting calibration slot are excluded, and 180 held-out duplicate claims and one conflicting held-out slot are excluded. For the second, every reporter is correct in calibration but four change their scripted behavior for all held-out cases. For the third, four reporters have too little calibration history even though their held-out assertions are correct.

The first experiment deliberately makes historical reliability useful and the second deliberately violates stability. The result cannot isolate the effect of numerical weighting from eligibility filtering. The third demonstrates the cost of a conservative quorum. Reporting only the favorable first experiment would misrepresent the baseline.

## Threat boundaries and next experiments

- No live peer earns, loses or is assigned a score; no registry access, quarantine, ban, automatic enforcement or incident inference is tied to this code.
- Authentication proves possession of a key, not independence, truth or user consent. Fixture IDs are labels, not real pseudonymous keys.
- Label sources, repeated or correlated cases, identity independence, concept drift, confidence calibration, histories across time, privacy, retention and evaluation in realistic conditions need separate evidence and design.
- Repeated reports for the same case do not count as new corroboration. The lab cannot detect real-world duplicates or label manipulation without a trusted source of case identity and verification.
- The weighting accepts only an isolated bounded in-process fixture input; there is no network claim-ingestion or scenario upload route.
- Next: authenticated and independently adjudicated synthetic feedback, a frozen time-separated evaluation, drift/uncertainty monitoring and bounded memory. Any live scoring should first require design review; automatic enforcement remains out of scope.

## References

- Audun Jøsang and Roslan Ismail (2002), [The Beta Reputation System](https://domino.fov.um.si/proceedings.nsf/0/d9e48b66f32a7dffc1256e9f00355b37/%24FILE/josang.pdf), 15th Bled Electronic Commerce Conference. The Beta posterior mean motivates the score; the lab's gate, scripts and results are project-specific.
- NIST/SEMATECH e-Handbook of Statistical Methods, [Beta Distribution](https://www.itl.nist.gov/div898/handbook/eda/section3/eda366h.htm).

See [validation](VALIDATION.md) for executed regressions and native-browser limitations.

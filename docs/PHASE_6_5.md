# Phase 6.5 — Decision inspector

## Try the dashboard

Install the mesh requirements and run `npm run mesh:dashboard` as described in the [quick start](../README.md#mesh-operator-dashboard--signal). Unlock the local console, authorize the synthetic simulation and choose **Create demo agents**.

1. Select **Summary read** in the activity feed. On a fresh simulation, event 9 shows command 3 using consent 2. The inspector shows the evidence recorded when the operation succeeded. A later revocation leaves that history intact.
2. Select a step under **Identity history** to inspect it. **View on map** replays the event locally. **Find in registry** shows the current identity. **Show latest** resumes following incoming events.
3. Choose **Flag**, **Mark reviewed** or **Clear**. Other authorized consoles connected to the same process receive the updated status. An annotation cannot grant access, change a vote or train a model.
4. Under **Indicator distribution**, select an aggregate code for defensive guidance. An individual event cannot tell you which indicator an identity contributed.
5. Run **Trust evaluation**. Pick a test case and inspect a simulated voter. The table shows the calibration score, case vote, weight and eligibility for each identity.

## Read a verdict

The three experiments each contain 12 held-out cases. Scores use `(correct + 1) / (observations + 2)` from calibration. The lab freezes weights before evaluating test cases, collapses duplicate claims and removes conflicting votes. It abstains on a tie or when too few eligible identities voted.

In the first experiment, case H01, three eligible voters contribute a total of 7/9 for present and 17/9 for absent. The weighted result is **Absent**. The behavior change experiment shows how historical scores can give the wrong result on all 12 cases. Sparse history leads to 12 abstentions. All identities, inputs and labels in this lab are scripted. The live registry receives no trust scores.

## Data boundaries

The operator snapshot adds `decisionEvidence` keyed by event ID and `reviews` keyed by review target. The latest 128 events may include command sequence, grant reference, scope and expiry times as applicable. The evidence contains no raw commands, keys, signatures or per-identity indicator lists. Expiry and disconnection use lifecycle events. The inspector cannot explain rejected requests or infer a person’s intent.

The authenticated `POST /console/api/reviews` accepts exactly `meshId`, `target` and `status`. Examples of targets are `event:9` and `case:false-majority:H01`. Status must be `reviewed`, `flagged` or `clear`. An unavailable target or stale mesh ID returns HTTP 409. The last accepted update wins. Event annotations leave memory with the event. Case annotations are limited to 36 fixed cases. Locking clears the local view. Restarting the server removes all annotations.

The authenticated `GET /console/api/trust?explain=1` adds per-vote traces and scripted voter descriptions. The default trust response retains its previous format.

## Offline preview and verification

Run `python scripts/build-dashboard-preview.py` to create `artifacts/ImmuneMesh-Stage-8.html`. Open the file in a browser. The standalone preview uses simulated events, embedded lab results and local review buttons. It has no credentials or server connection. Resetting or reloading clears review labels.

Run `npm run release:check` for the automated suite including the HTTP and WebSocket checks. With Playwright and Chromium installed, run `npm run test:console:browser` separately for browser acceptance.

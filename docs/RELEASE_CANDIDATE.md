# ImmuneMesh 1.0.0-rc.1 — research prototype release candidate

## Scope and contribution

ImmuneMesh explores a local-first, explainable browser-security workflow and a
separate synthetic authenticated peer mesh. The browser gathers bounded structural
observations, verifies bundled signed rule profiles, generates deterministic
indicators, and lets a human review/export them. The optional local model adapter
can propose a constrained ordering; it cannot execute tools or add findings.
The mesh exchanges synthetic categories only; it is deliberately disconnected
from browser reports. Its trust and adaptive memory components are isolated
scripted experiments, not deployed identity-scoring or enforcement systems.

## Reproduce on your computer

Prerequisites: Python 3.12, Node.js 22.4+, modern Chromium, and optionally Docker.
From an extracted source archive or Git checkout:

```sh
python -m venv .venv
```

Activate with `.venv\Scripts\Activate.ps1` in Windows PowerShell, or
`source .venv/bin/activate` on Linux/macOS. Then:

```sh
python -m pip install -r requirements-mesh.txt -r requirements-browser.txt
npm run release:check
python -m playwright install chromium
npm run test:browser
npm run test:console:browser
```

Linux may additionally require Playwright's OS dependencies
(`python -m playwright install --with-deps chromium`). The release-check
command covers offline unit tests, controlled fixture evaluation, signed-agent
simulation, console persistence, fixed concurrent workload, and trust/memory
benchmarks. Browser acceptance runs separately and is required before promotion.

### Three-minute local demonstration

1. Run `npm run demo`, visit http://127.0.0.1:8765/demo/, and select the risky
   fixture with the standard profile. Run passive inspection. Expect six
   structural findings (2 high, 2 medium, 2 low). Switch to the healthy fixture
   and rerun; expect zero configured structural findings. No site is contacted.
2. Optional: choose synthetic supplemental evidence and inspect the resulting
   evidence, advisory plan and export. This does not establish vulnerability.
3. In a second terminal run `npm run mesh:dashboard`. Open
   http://127.0.0.1:8767/console/ and paste the freshly generated private token.
   Use a new disposable registry if recording a demo (set IMMUNEMESH_DB to
   a new local pathname before launch); default registry persists between runs.
4. Authorize synthetic demo admission, create three identities, observe two
   publishers, and revoke one to watch the aggregate change.
5. Run the trust evaluation and adaptive memory experiments. Compare correct,
   incorrect and abstained outcomes; observe that adaptive feedback is not
   available in every scenario. Lock the console and stop both services.

Do not share the operator token or expose these local services publicly.

### Docker validation (optional)

```sh
docker build -t immunemesh-validation .
docker run --rm --network none immunemesh-validation
```

This is a Python-only validation image, not a deployed web service. It runs as
a non-root UID, exposes no ports, uses disposable databases, and runs the mesh
unit tests, loopback console/load checks and offline benchmark. Build needs
access to the image registry and package index. Base image is version-tagged,
not digest-pinned; transitive packages are not fully locked. Node tests and
native Chromium checks run on the host or via CI.

## Experimental methodology

See [validation history](VALIDATION.md), [architecture](ARCHITECTURE.md),
[threat model](THREAT_MODEL.md), [trust lab](PHASE_4_TRUST.md), and
[adaptive memory lab](PHASE_4_MEMORY.md).

* Browser: hand-labelled synthetic fixtures and rule opportunities; exact
  configured-indicator agreement and report consistency, not field accuracy.
* Trust: frozen calibration on labelled scripted cases, disjoint held-out
  fixture labels, compare equal and weighted voting including abstention.
* Temporal memory: sequential predictions with post-prediction adjudication,
  explicit missing feedback, drift alerts and recovery. Four scripted scenarios.
* Performance: 1/16/64 registered synthetic identities, signed command setup
  and 100 in-process snapshots per size. Measures Python allocation peak rather
  than total RSS. Separate live loopback check uses eight workers, twelve
  authenticated reads each, concurrently with 16 connected operator streams.
  It checks the 17th stream is denied and slots recover on disconnect. It
  does not saturate HTTP capacity or measure network-scale abuse resistance.

## Release gates

- [x] Local Node and Python regression tests; synthetic report benchmarks.
- [x] Actual loopback signed peer/console integration and restart persistence.
- [x] Fixed concurrent read workload and stream admission/recovery.
- [x] Local static demo restricts served paths to bundled HTML/CSS/JS.
- [ ] Browser fixture and console tests on real Chromium.
- [ ] Manual unpacked extension acceptance, including authorized navigation.
- [ ] Docker build/run and remote CI results.
- [ ] Owner selects a license before public open-source distribution.
- [ ] Owner publishes GitHub release and chooses whether to sign artifacts.

The repository remains unlicensed pending owner choice. No package publishing
or external deployment is part of this candidate. Do not describe this as a
production security product or claim real-world detection accuracy. Real model
inference, independent real-world evaluation, stronger transport/identity
controls and privacy-reviewed integration remain future research.

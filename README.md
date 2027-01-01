# ImmuneMesh

ImmuneMesh checks how a sign-in page handles a password. It shows where the form sends it, what loads around it and what to change.

![A review of a risky sample page. Six eyes look through holes in a mesh globe. Each opens to a finding and its fix, and the globe closes as they are patched.](docs/images/sign-in-review.gif)

Each eye is a real finding from the rule engine. Open one to see the evidence and the recommended fix, with the code to change where a single edit is enough.

## Try it

**[Open the live demo](https://immune-mesh.vercel.app)**, choose **Risky sign-in** and select **Run review**. It runs on sample pages, so there is nothing to sign in to.

To run it on your own machine, you need Node.js 22.4 or later and Python 3.12. The demo needs no API key and installs no packages.

```sh
git clone --branch stage-12-review https://github.com/hashirsakimdad/ImmuneMesh.git
cd ImmuneMesh
npm run challenge:preview
```

Then open **http://127.0.0.1:8768/**.

If your system has `python3` but no `python`, run `npm run challenge:build` and then `python3 scripts/serve-challenge.py`.

## Follow the agents

On this branch, run **Risky sign-in** and choose **See the agents**. Replay the handoffs, select IM-003, ask why the method matters and save the report. Check **Include sample headers, cookies and TLS** to see the specialists work together on 18 indicators.

For the optional local assistant, start Ollama with a local model installed. In a terminal run the following commands instead of the preview command.

```sh
ollama pull qwen2.5:0.5b
npm run challenge:local
```

At the printed address, run a review and enable **Use local LLM for my questions**. The model selects answer sections. The audit and written playbook supply every finding and fix. See [the Stage 12 guide](docs/STAGE_12.md) for direct GGUF inference, evaluation, privacy and offline use.

## What it checks

| Area | Examples |
| --- | --- |
| Password forms | GET submission, HTTP destination, a different site as the destination |
| Page resources | Scripts and media over HTTP, cross-origin scripts without an integrity attribute |
| Headers, cookies and TLS | Content Security Policy, HSTS, cookie flags, legacy TLS (only from metadata you supply) |

There are 27 rules. The same input always gives the same findings.

## How a review works

1. The **coordinator** splits the review between two agents.
2. The **evidence agent** checks coverage and severity.
3. The **guidance agent** connects each finding to a written playbook.

The demo runs these agents in your browser against a mock model. You can choose a live model for commentary, but it never decides the findings.

## Check a page you own

The Chromium extension runs the same rules on the open tab.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Select **Load unpacked** and choose the `extension/` folder.
3. Open a page you are authorized to review, then open ImmuneMesh from the toolbar.
4. Confirm that you are authorized and select **Inspect current page**.

The extension reads page structure only. It does not read what you type, change the page or send anything over the network.

## Limits

- Findings are things to review, not proof of a vulnerability. No findings does not mean a site is safe.
- The extension cannot see inside shadow DOM or frames, so it can miss some sign-in forms.
- A form without a `method` is reported as GET, even if page script handles the submission. This is common in React apps, so check those findings by hand.
- The rules are tested on synthetic pages. Accuracy on real sites has not been measured.

See the [threat model](docs/THREAT_MODEL.md) for the full scope.

## More in this repository

| Part | Start here |
| --- | --- |
| Operator dashboard for incidents, accounts and alerts | [Release guide](docs/RELEASE_RC2.md) |
| Signed local mesh between agents | [Protocol](docs/PHASE_4.md) |
| Hosting the demo | [Deployment notes](docs/PHASE_6_3.md#deployment-and-submission) |
| How the parts fit together | [Architecture](docs/ARCHITECTURE.md) |
| Every command and feature | [Reference](docs/REFERENCE.md) |

## Tests

```sh
npm test
python -m pip install -r requirements-mesh.txt
npm run test:mesh
```

Browser tests are covered in the [reference](docs/REFERENCE.md#tests).

## Status

Version 1.4.0-alpha.1 adds the Stage 11 and 12 review tools to the Stage 10 release candidate. No license has been chosen yet, so please ask before reusing the code. Bundled fonts and the agent runtime keep [their own licenses](challenge/NOTICE.txt).

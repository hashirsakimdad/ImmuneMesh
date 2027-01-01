# ImmuneMesh review guide

This alpha keeps the sign-in globe and the Signal operator dashboard. The challenge site works with three synthetic sign-in pages. It never needs a real password.

## Try one review

Start with Node.js 22.4 or later and Python 3.12. Run `npm run challenge:preview` and open the loopback address printed in the terminal.

1. Run **Risky sign-in**. Six eyes appear. Open the second eye and expand **Why this matters & how to check**. IM-003 explains how a GET request can put credentials in the address. The suggested change uses POST over HTTPS.
2. Mark that example as patched. This changes only the simulation. Choose **See the agents** and **Replay steps**. Each step is selectable. The execution log below the guide preserves the order of runtime calls.
3. Choose IM-003. Ask “Why does it matter?” followed by “How can I verify it?” The selected finding carries over between questions. A new review clears the conversation and marked items.
4. **Save report** downloads Markdown with the latest answer, its source, coverage, trace, references and status for each finding. Raw questions, keys and page markup stay out of this report. **Export JSON** preserves the original structured review.
5. Enable the sample metadata and rerun. Open **Cross-check** for specialist handoffs. Compare with the HTTPS POST example using the same scope. Without extra metadata the comparison example has zero indicators. Coverage is limited.

## Implementation

| Part | What runs |
| --- | --- |
| 11.1 | The extension, operator incident desk and globe share 27 local explanations. The desk also recomputes a case vote while omitting each neighbor in turn. |
| 11.2 | The guide groups related evidence, suggests a catalog fix and gives a verification step. A partial observation suppresses combined advice. |
| 11.3 | An optional loopback adapter supports Ollama or a local GGUF file with llama.cpp. |
| 11.4 | Follow-up questions use a selected finding or an explicit ID. The guide rejects unknown or ambiguous IDs. |
| 11.5 | The report includes an optional model-planned answer. Summary questions can include a model-selected supporting detail for the top priority. |
| 11.6 | A repeatable evaluation scores raw model choices separately from browser overrides and checks output IDs. |
| 12 | The browser runs the three-agent graph. The coordinator calls evidence and guidance reviewers. A separate local cross-check reconciles IDs, counts, ownership, severity, fixes and playbook links. Four local specialists share the same audit and can hand off overlapping transport or session topics. |

The phase player explains the review using its recorded trace and derived audit data. Playback timing is illustrative. The fourth step is deterministic validation. It does not call a fourth LLM. An absent agent call is labelled. Evidence shared across specialists is a single observation. The optional provider route remains separate and requires consent for each request. Treat its commentary as unverified.

## Local LLM

Keep inference local. Use only installed, local models and sample questions. The static deployment and offline HTML have no local inference connector. Stop any previous preview on port 8768 before starting a new one.

With Ollama running on the same computer, install a model once and start the preview.

```sh
ollama pull qwen2.5:0.5b
npm run challenge:local
```

To use an existing model, run `npm run challenge:build` followed by `python scripts/serve-challenge.py --ollama MODEL_NAME`. The server uses only the local Ollama chat endpoint at 127.0.0.1 port 11434. The model name comes from the operator. Avoid aliases that route to remote services.

To reproduce the direct CPU path, use a trusted local Qwen2.5 0.5B Instruct Q4_K_M GGUF file. In a Python environment with a C++ build toolchain or compatible wheel, run the following commands with your actual file path.

```sh
python -m pip install llama-cpp-python==0.3.16
npm run challenge:build
python scripts/serve-challenge.py --gguf /path/to/model.gguf
```

Open the printed address, run a review, select **See the agents**, then enable **Use local LLM for my questions**. The server accepts a single question of up to 240 characters from its own origin. The model sees the question and fixed instructions. The client never submits the audit, provider key or chat history to this endpoint. A constrained answer plan selects the intent and a supporting section. Only the browser can resolve an ID, priority, recommendation or reference. Explicit browser intents take precedence on conflict. Unavailable or invalid responses fall back to the browser guide with a visible label. Model weights are separate from this repository.

## Validation

With the local preview running, use another terminal in the repository.

```sh
python scripts/evaluate-advisor.py > advisor-results.json
node scripts/score-advisor.mjs advisor-results.json
```

The 12 synthetic questions are regression checks, including variants of examples in the model prompt. The score measures intent selection and ID grounding. It cannot estimate accuracy on unseen questions or real sites. Model formats, chat templates, hardware and versions affect results. The browser suite checks replay, reports, reset, consent, fallback and origin restrictions.

```sh
npm run challenge:check
npm run test:challenge:browser
npm run release:check
```

See the [reference](REFERENCE.md) for browser and mesh test dependencies. To make the optional single HTML edition, install esbuild 0.28.2 on PATH or set ESBUILD_BINARY_PATH to its executable, then run `npm run challenge:offline`. For public hosting run `npm run challenge:build` and publish only the contents of `artifacts/challenge`, including the hidden .well-known directory. Keep the local server private. Confirm the public manifest, JSON graph, runtime and interactive review after deployment.

### Observed local results

Both CPU paths used the same Qwen2.5 0.5B Instruct Q4_K_M weights. The llama.cpp run used llama-cpp-python 0.3.16. The Ollama 0.5.7 run used the matching chat template and CPU AVX2 runner. Each matched 10 of 12 raw intents. Each reached 12 of 12 after two browser overrides, with zero unsupported finding IDs in these answers. An earlier Ollama import using a generic template matched only 4 of 12. This is why the template matters.

To reproduce the custom import, put a copy of [Qwen.Modelfile](../scripts/Qwen.Modelfile) and the local model named `qwen.gguf` together in a separate folder. Run `ollama create immunemesh-qwen -f Qwen.Modelfile` there. From the repository run `npm run challenge:build` and then `python scripts/serve-challenge.py --ollama immunemesh-qwen`. The custom import is optional and separate from the standard Ollama download.

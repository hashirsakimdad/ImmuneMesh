# Phase 6.3 · Challenge browser demo

The release keeps the private lab, feedback store, extension and operator console
in the source repository. The static distribution has a different entry point
and no backend. The deployment target is a synthetic sign-in review. Visitors
choose from three fixed examples. There is no field for a target website,
page credentials, uploaded evidence or a mesh token.

## Run the demonstration

Use a modern Chromium browser, Node 22.4+ and Python 3.12. Run
`npm run challenge:preview` in the source root and open
http://127.0.0.1:8768/. The Python command serves static files only.
Web Crypto needs a secure context such as loopback or HTTPS. Opening files
directly from disk will not work.

1. Run **Risky sign-in** without sample metadata. The signed standard profile
   should produce six indicators, including two high-priority findings.
2. Filter by **High**, expand a recommendation and inspect the playbook ID.
   Open **Execution log** to see the coordinator, two specialists and site
   reads. The default reference browser mock drives the calls. The evidence,
   guidance and counts come from the project's existing deterministic modules.
3. Select **Compare with HTTPS POST**. Both examples are evaluated with the same
   scope. This compares different fixtures and does not modify a site.
4. Include the sample metadata and rerun. Expect 18 indicators in the risky
   example. Export JSON to review the complete unfiltered result, including
   coverage, specialist handoffs and knowledge references.
5. For a peer rehearsal, leave the first preview running and run
   `python scripts/serve-challenge.py --port 8769` in a second terminal.
   Enter `http://127.0.0.1:8769/immunemesh` under **Run a peer network**.
   Decline contact first. Then try again and approve the manifest and graph.
   The peer graph runs in the calling tab without access to the local action.
   With the default mock this demonstrates orchestration only.

## Public artifacts and verification

The [official rules](https://cognizant-agenticweb.devpost.com/rules) refer to
the specification at the start of submissions. This implementation targets the
[opening revision of MVP 0.2](https://github.com/cognizant-ai-labs/agentic-web/blob/e4a8727d5c6807233b8976f28494bbdac7bc1c6e/docs/worldwide_agentic_web_mvp_spec.md).
The [current draft](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
can evolve. The publisher's build script and required reference runtime modules
are vendored at the same pinned revision. See `challenge/NOTICE.txt` for credits,
license files and local changes. The project's own license remains unchanged.

| Artifact | Purpose |
| --- | --- |
| `challenge/immunemesh.hocon` | Authoring source in JSON-compatible HOCON |
| `agent-manifest.json` | Named network, front agent, model settings, site action and peer policy |
| `immunemesh.network.json` | Resolved graph with invocation schemas and empty private-context grants |
| `links.json` | Empty automatic link map. The visitor initiates each peer run |
| `runtime.js`, `runtime/` | Local validation adapter, reference engine, streaming model client and browser mock |
| `site-actions.js` | Read-only `website_read_review` over the selected synthetic result |
| `agent-mcp.json`, `.well-known/` | Discovery metadata. Hosted MCP facade is explicitly unavailable |

Run the following from the repository root after changing the graph.

```sh
node challenge/vendor/build_network.mjs challenge/immunemesh.hocon --manifest challenge/agent-manifest.json
npm run challenge:check
npm run release:check
```

The generator reports that CRUSE is disabled. The project uses a fixed interface
to display trusted results. The integration suite starts two local HTTP servers,
checks public discovery, runs the graph and read action using synthetic structural
snapshots, exercises failures and checks the distribution for private routes.
Streamed model tests inject provider responses. For separate native browser
acceptance, CI installs Chromium and runs the following commands.

```sh
python -m pip install -r requirements-browser.txt
python -m playwright install chromium
npm run test:challenge:browser
```

## Runtime limits and scope

- The default `browser://mock` selection is a deterministic tool-calling simulation.
  Optional live commentary uses the site's permitted OpenAI API route and a visitor
  model and key. The visitor must approve each inference request. A live run can
  incur charges and depends on an available model with tool calling, streaming and
  browser CORS support. The provider receives instructions, synthetic content and
  tool outputs. No key is saved by the application. Clear the key or reload to
  remove it from the tab. Keep recordings free of provider and operator tokens.
- The peer loader accepts an exact URL ending in the published network name.
  The URL identifies the network through its parent manifest, not a separate
  executable endpoint. The visitor approves both file requests independently.
  Peer definitions stay within their site base. Redirects, ambient credentials,
  code bundles, linked actions, toolboxes, arbitrary external tools and nested
  peer fetches are disabled. Peer-provided inference settings are ignored.
  Only simple, internally connected, acyclic JSON graphs with bounded schemas
  are accepted. The public interface supports registered reads. It does not
  offer arbitrary MCP calls, writable site actions or persistent agent memory.
- Limits include 64 KiB per discovery document, eight agents, depth four,
  eight steps per agent, 18 model calls per execution, four tools per model
  response, a 60-second execution deadline and 128 KiB per model stream.
  A fresh engine per invocation prevents prior tab history entering the next run.
  The untrusted peer can influence model output. Commentary is displayed as plain
  text separately from the deterministic findings.
- The build is a scoped implementation. Full cross-vendor conformance, provider
  access, native acceptance and a live HTTPS deployment need separate verification.

## Deployment and submission

Run `npm run challenge:build`. Publish the **contents of artifacts/challenge/**
at the HTTPS origin root. Alternatively extract the static-only ZIP and use its
contents as the publish directory. The repository includes a Netlify build
configuration and an output `_headers` file. Hosts without support for that file
need equivalent headers. Serve JS and MJS with JavaScript MIME types, preserve
the hidden discovery folder, serve JSON as JSON and allow cross-origin GET on
the six public discovery documents. Keep the private Python services, project
root, SQLite files and local tokens off the public host.

Before submission, verify the HTTPS site in a fresh browser profile, inspect the
manifest and network URLs, repeat the peer check from a second origin, and
confirm that private paths return 404. Review publishing rights for your code
and dependencies before sharing the source. No hosting account, domain or
public repository change is made by the build.

### Suggested Devpost description

ImmuneMesh lets a visitor compare synthetic sign-in designs in a browser. A
coordinator delegates review to evidence and guidance agents. They can read
a signed-profile assessment through a site-owned action. The interface shows
which indicators were observed, how review priorities were assigned and which
local playbooks support the recommendations. Visitors can inspect the published
graph, run a compatible peer graph after consent and export the underlying
review. The default orchestration uses a browser mock, with optional model
commentary under visitor control.

### Suggested 90-second recording

- 0–15 seconds. Introduce the sign-in design question and the synthetic scope.
- 15–40 seconds. Run the risky example, filter high priorities and open the
  evidence and recommendation.
- 40–60 seconds. Compare the HTTPS POST example and show the change in counts.
- 60–80 seconds. Show the execution log, public network JSON and a peer approval.
- 80–90 seconds. Explain the mock default, optional model and limits of the review.

Capture the findings and graph in one screenshot and the comparison in another.
Use your own narration over the actual deployed browser workflow. The submission
requires a public site URL, description, public YouTube demonstration and
screenshots. Check the official rules again before submitting.

"""Build the offline activity preview from the production view and lab fixtures."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "mesh/dashboard"


def build():
    page = (BASE / "index.html").read_text(encoding="utf-8")
    styles = (BASE / "dashboard.css").read_text(encoding="utf-8")
    js = (BASE / "dashboard.js").read_text(encoding="utf-8")
    adapter = (ROOT / "scripts/dashboard-preview.js").read_text(encoding="utf-8")
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from mesh.trust_lab import run_lab
    from mesh.audit import report
    # Fixed timestamps keep independently built previews byte-identical.
    now = 1800000000
    users = [dict(name=n, role=r, enabled=True, mfa=m) for n,r,m in (
        ("demo.admin","admin",True), ("demo.ops","analyst",True), ("demo.reader","viewer",False))]
    sessions = [dict(name=u["name"], role=u["role"], started=now-age, lastActive=now-idle,
                     expires=now-idle+900, current=i==0)
                for i,(u,age,idle) in enumerate(zip(users,(1350,520),(12,112)))]
    events = [(now-age, "@unknown" if e=="denied" else n, e, n) for age,e,n in (
        (18,"denied","demo.reader"),(89,"denied","demo.reader"),(194,"denied","demo.reader"),
        (520,"login","demo.ops"),(790,"logout","demo.ops"),(1020,"denied","demo.ops"),(1090,"denied","demo.ops"),
        (1350,"login","demo.admin"),(1740,"login","demo.ops"),(2230,"logout","demo.admin"),
        (2590,"login","demo.admin"),(2850,"denied","demo.admin"),(3170,"logout","demo.ops"),
        (3260,"login","demo.ops"))]
    reports = {"audit":report(now,users,sessions,events), "trust": run_lab(explain=True),
               "memory": json.loads((ROOT / "docs/benchmarks/v0.9.0-memory.json").read_text(encoding="utf-8"))}
    reports["audit"]["cases"] = [dict(id="000000000000002a", subject="demo.ops", created=now-900,
        count=2,threshold=2,windowSeconds=300,revision=2,
        evidence=[dict(at=now-1020,event="denied"),dict(at=now-1090,event="denied")],
        history=[dict(actor="@terminal",owner="demo.admin",at=now-900,outcome=None),
                 dict(actor="demo.admin",owner="demo.admin",at=now-600,outcome="expected")])]
    decisions = (ROOT / "extension/explanations.js").read_text(encoding="utf-8").replace("export ", "") + "\n"
    decisions += (BASE / "decisions.js").read_text(encoding="utf-8").replace("export ", "")
    decisions += "\n" + (BASE / "incidents.js").read_text(encoding="utf-8").replace("export ", "")
    decisions += "\n" + (BASE / "reports.js").read_text(encoding="utf-8").replace("export ", "")
    decisions += "\n" + (BASE / "audit.js").read_text(encoding="utf-8").replace("export ", "")
    # Only the presentation layer is used. Exclude the lock, HTTP and WS code.
    view = js[js.index("function cell("):js.index("function saveReview(")]
    decisions = decisions.replace("/console/api/incidents", "demo-transition").replace("/console/api/pair", "demo-add")
    decisions = decisions.replace("/console/api/priority", "demo-priority")
    decisions = decisions.replace("/console/api/notify", "demo-preview")
    view = view.replace("mode==='live'?'Live'", "mode==='live'?'Demo'")
    view = view.replace("'Local · '+(s.role||'admin')", "'Simulated admin'")
    fixture = json.dumps(reports, separators=(",", ":")).replace("<", r"\u003c")
    decisions = decisions.replace("Pair browser", "Simulate report")
    script = decisions + "\n" + adapter.replace("// INSERT CONSOLE UI", view + "\nconst sample=" + fixture + ";")
    policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    page = (page[:page.index('<link rel="stylesheet"')] +
            f'<meta http-equiv="Content-Security-Policy" content="{policy}">\n<style>{styles}</style>\n'
            + page[page.index("</head>"):])
    page = page[:page.index('<section id="unlock"')] + page[page.index('<div id="workspace"'):]
    page = page[:page.index('<details class="panel" id="access-panel"')] + page[page.index('<details class="panel" id="audit-panel"'):]
    page = re.sub(r'<a href="http:[^>]+>Research workspace</a>|<button [^>]*id="lock-btn"[^>]*>Lock console</button>', '', page)
    page = re.sub(r'<button id="purge"[^>]*>Remove revoked</button>', '', page)
    for before, after in [
        ('id="audit-panel" hidden','id="audit-panel"'),
        ('id="audit-badge">Admin only','id="audit-badge">Sample · 1 alert'),
        ('id="audit-refresh" class="secondary">Update now','id="audit-refresh" class="secondary">Reset filters'),
        ("Operator console", "Stage 12 · Offline preview"),
        ("Browser reports · Local review only · No page addresses", "Simulated reports · Changes clear on reset"),
        ("Pair browser", "Simulate report"),
        ("Reviews are shared in this operator session and clear on server restart.",
         "Demo reviews clear on reset or reload."),
        ("Create demo agents to inspect a signed operation.", "Select a simulated event."),
        ("in this server session", "in this preview"),
        ("Stage 12 · Local", "Offline preview · Synthetic data only"),
        (">Locked<", ">Offline preview<"), ('id="sidebar-dot"', 'id="sidebar-dot" class="on"'),
        ("Loopback service", "No connection required"),
        ('id="workspace" hidden', 'id="workspace"'),
        ('id="refresh" hidden>Refresh', 'id="refresh">Reset preview'),
        ('id="new-group" href="#demo" hidden', 'id="new-group" href="#demo"'),
        ("Create two signed publishers", "Simulate two publishers"),
        ("Run trust evaluation", "View trust results"), ("Run memory evaluation", "View memory results"),
        ("Run the experiment", "Open the recorded experiment"),
        ("Run the temporal experiment", "Open the recorded temporal experiment"),
        ('id="live-mode" aria-pressed="true">Live', 'id="live-mode" aria-pressed="true">Demo'),
    ]:
        page = page.replace(before, after)
    page = page.replace("</body>", f"<script>\n{script}\n</script>\n</body>")
    if re.search(r'fetch\(|WebSocket|https?://|type="password"|localStorage|sessionStorage|X-Admin-Token', page):
        raise ValueError("Unexpected service or storage reference in offline preview")
    return page


if __name__ == "__main__":
    output = ROOT / "artifacts/ImmuneMesh-12.html"
    output.parent.mkdir(exist_ok=True)
    output.write_text(build(), encoding="utf-8")
    print(output)

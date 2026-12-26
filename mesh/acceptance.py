"""Guided toolbar check with a disposable console. No existing database is opened."""
import secrets
import socket
import threading
import time

from fastapi.responses import HTMLResponse
import uvicorn

from .server import make_app

PORT=8767
FIXTURE="""<!doctype html><html lang="en" class="night"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ImmuneMesh · Toolbar check</title>
<link rel="stylesheet" href="/console/dashboard.css"></head>
<body><main><section class="panel"><div class="panel-heading"><div>
<p class="eyebrow">LOCAL TEST · NO DATA SAVED</p>
<h1>Check the browser handoff</h1>
<p>This test page uses HTTP on your own computer. The expected finding is IM-001.</p>
<ol>
<li>Keep this tab open. <a class="action" href="/console/" target="_blank" rel="noopener">Open the test console</a></li>
<li>Unlock with the temporary administrator token from your terminal.</li>
<li>Choose Incidents → Pair browser and copy the single-use code.</li>
<li>Return to this page. Open the local handoff extension, check the authorization box and inspect this page.</li>
<li>Under Send to local incident desk, check IM-001. Paste the pairing code and choose Authorize and send once.</li>
<li>In the console choose Investigate, then Resolve. Check your terminal for confirmation.</li>
</ol>
<p>Only inspect this test page. The console closes after success or after ten minutes.</p>
</div></div></section></main></body></html>"""


def test_app(token):
    app=make_app(token, database=None)

    @app.get("/console/fixture",response_class=HTMLResponse)
    def fixture():
        return FIXTURE

    return app


def complete(snapshot):
    items=snapshot["incidents"]
    return (len(items)==1 and items[0]["codes"]==["IM-001"]
            and items[0]["revision"]==3 and items[0]["status"]=="resolved"
            and [e["status"] for e in items[0]["history"]]==["open","investigating","resolved"])


def main():
    token=secrets.token_hex(32)
    app=test_app(token)
    server=uvicorn.Server(uvicorn.Config(app,host="127.0.0.1",port=PORT,proxy_headers=False,
        access_log=False,log_level="warning",ws_max_size=4096,ws_max_queue=4,ws_per_message_deflate=False))
    done=threading.Event()
    passed=threading.Event()

    def monitor():
        deadline=time.monotonic()+600
        announced=False
        while not done.wait(.25):
            if time.monotonic()>=deadline:
                server.should_exit=True
                return
            if not server.started:
                continue
            if not announced:
                print("Open http://127.0.0.1:8767/console/fixture in the browser with the local extension.")
                print("Temporary administrator token for this test console only",token,flush=True)
                announced=True
            if complete(app.state.mesh.snapshot()):
                passed.set()
                server.should_exit=True
                return

    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1",PORT))
            sock.listen()
        except OSError as exc:
            raise SystemExit("Port 8767 unavailable. Stop the local console before this check.") from exc
        worker=threading.Thread(target=monitor,daemon=True)
        worker.start()
        try:
            server.run(sockets=[sock])
        finally:
            done.set()
            worker.join()
    if not passed.is_set():
        raise SystemExit("Incomplete. The expected incident and review sequence were not observed.")
    print("PASS: one IM-001 report received, investigated and resolved. Temporary console stopped.")


if __name__=="__main__":
    main()

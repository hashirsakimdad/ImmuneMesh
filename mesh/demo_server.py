"""Loopback synthetic demo and separately authorized local feedback storage."""
import hmac
import json
import os
import secrets
import sqlite3
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .feedback_store import FeedbackStore, MAX_BYTES

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {"/" + str(p.relative_to(ROOT)).replace("\\", "/")
          for folder in ("demo", "extension")
          for p in (ROOT / folder).glob("*")
          if p.is_file() and not p.is_symlink() and p.suffix in {".js", ".css", ".html", ".woff2"}}
FEEDBACK_PATH = "/demo/api/feedback"


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


class DemoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def send_head(self):
        if self.path == "/workspace/":
            self.path = "/demo/workspace.html"
        if self.path in ("/", "/demo/"):
            self.path = "/demo/index.html"
        if self.path not in ASSETS:
            self.send_error(404)
            return None
        return super().send_head()

    def log_request(self, code="-", size="-"):
        # Never log arbitrary URL paths, query strings, tokens or feedback.
        route = self.path if self.path in ASSETS or self.path == FEEDBACK_PATH else "<other>"
        method = self.command if self.command in ("GET", "POST", "DELETE", "HEAD") else "<other>"
        self.log_message("%s %s %s", method, route, code)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()

    def _json(self, status, data):
        body = json.dumps(data, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        expected = f"127.0.0.1:{self.server.server_port}"
        token = getattr(self.server, "feedback_token", None)
        supplied = self.headers.get("X-ImmuneMesh-Token", "")
        origin = self.headers.get("Origin")
        return (
            self.headers.get_all("Host") == [expected]
            and origin in (None, f"http://{expected}")
            and self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")
            and self.headers.get("X-ImmuneMesh-Consent") == "feedback-memory"
            and isinstance(token, str) and len(supplied) == len(token)
            and hmac.compare_digest(supplied.encode(), token.encode())
        )

    def do_GET(self):
        if self.path == FEEDBACK_PATH:
            self._feedback("GET")
        else:
            super().do_GET()

    def do_POST(self):
        self._feedback("POST")

    def do_DELETE(self):
        self._feedback("DELETE")

    def _feedback(self, method):
        if self.path != FEEDBACK_PATH:
            self._json(404, {"error": "Not found"})
            return
        if not self._authorized():
            self._json(403, {"error": "Local token and explicit consent required"})
            return
        try:
            store = self.server.feedback_store
            if method == "POST":
                # No chunked bodies, ambiguous lengths or non-JSON submissions.
                lengths = self.headers.get_all("Content-Length", [])
                if (self.headers.get("Transfer-Encoding") or len(lengths) != 1
                        or not lengths[0].isascii() or not lengths[0].isdigit()
                        or len(lengths[0]) > 6
                        or not 1 <= int(lengths[0]) <= MAX_BYTES
                        or self.headers.get_content_type() != "application/json"):
                    raise ValueError("Invalid request")
                length = int(lengths[0])
                raw = self.rfile.read(length)
                if len(raw) != length:
                    raise ValueError("Incomplete request")
                payload = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
                if type(payload) is not dict or set(payload) != {"dataset", "retentionDays"}:
                    raise ValueError("Invalid request")
                result = store.save(payload["dataset"], payload["retentionDays"], authorized=True)
            elif method == "GET":
                result = store.load(authorized=True)
            else:
                result = store.clear(authorized=True)
            self._json(200, result)
        except (ValueError, RecursionError, TimeoutError):
            self._json(400, {"error": "Invalid bounded feedback request"})
        except (OSError, sqlite3.Error):
            self._json(503, {"error": "Local feedback storage unavailable"})


class DemoServer(ThreadingHTTPServer):
    def __init__(self, address, store, token):
        self.feedback_store = store
        self.feedback_token = token
        self.last_cleanup = time.monotonic()
        store.purge_expired()
        super().__init__(address, DemoHandler)

    def service_actions(self):
        if time.monotonic() - self.last_cleanup >= 60:
            self.last_cleanup = time.monotonic()
            try:
                self.feedback_store.purge_expired()
            except (OSError, sqlite3.Error):
                print("Local feedback cleanup unavailable.", flush=True)


if __name__ == "__main__":
    if os.name == "posix":
        os.umask(0o077)
    path = os.environ.get("IMMUNEMESH_FEEDBACK_DB") or str(Path.home() / ".immunemesh" / "feedback.sqlite3")
    token = secrets.token_hex(32)
    with DemoServer(("127.0.0.1", 8765), FeedbackStore(path), token) as server:
        print("ImmuneMesh synthetic browser lab: http://127.0.0.1:8765/demo/", flush=True)
        print("Optional feedback-memory token (keep private):", token, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

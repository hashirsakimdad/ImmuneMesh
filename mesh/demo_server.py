"""Serve only the bundled demo and extension static assets on loopback."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {"/" + str(p.relative_to(ROOT)).replace("\\", "/")
          for folder in ("demo", "extension")
          for p in (ROOT / folder).glob("*")
          if p.is_file() and not p.is_symlink() and p.suffix in {".js", ".css", ".html"}}


class DemoHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        if self.path == "/workspace/":
            self.path = "/demo/workspace.html"
        if self.path in ("/", "/demo/"):
            self.path = "/demo/index.html"
        if self.path not in ASSETS:
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8765), DemoHandler) as server:
        print("ImmuneMesh synthetic browser lab: http://127.0.0.1:8765/demo/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

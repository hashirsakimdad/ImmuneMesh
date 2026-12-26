"""Loopback preview for the built static distribution, including peer CORS."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "artifacts" / "challenge"
PUBLIC = {"/agent-manifest.json", "/immunemesh.network.json", "/links.json", "/agent-mcp.json",
          "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json"}


class Preview(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript"}

    def list_directory(self, path):
        self.send_error(404)

    def end_headers(self):
        if self.path in PUBLIC:
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        super().end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8768)
    args = parser.parse_args()
    if not (ROOT / "index.html").exists():
        parser.error("Build the challenge demo first")
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Preview, directory=str(ROOT))) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

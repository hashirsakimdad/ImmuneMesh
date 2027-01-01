"""Loopback preview for the built static distribution, including peer CORS."""
import argparse
import json
from local_advisor import Advisor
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

    def do_GET(self):
        if self.server.advisor and self.path in ("/", "/index.html"):
            # Advertise inference only in an explicitly enabled local preview.
            body = (ROOT / "index.html").read_bytes().replace(b"<body>", b"<body data-local-advisor>", 1)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()

    def do_POST(self):
        if self.path != "/_local/plan" or not self.server.advisor:
            return self.send_error(404)
        host = f"127.0.0.1:{self.server.server_port}"
        if (self.headers.get("Host") != host or self.headers.get("Origin") != "http://" + host
                or self.headers.get("X-ImmuneMesh") != "review"
                or self.headers.get("Content-Type") != "application/json"
                or self.headers.get("Transfer-Encoding")):
            return self.send_error(403)
        try:
            self.connection.settimeout(5)
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 2048:
                return self.send_error(413)
            result = self.server.advisor(json.loads(self.rfile.read(size)))
            body = json.dumps(result).encode()
        except (ValueError, KeyError, TypeError):
            return self.send_error(422)
        except Exception:
            return self.send_error(503)
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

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
    models = parser.add_mutually_exclusive_group()
    models.add_argument("--ollama", nargs="?", const="qwen2.5:0.5b")
    models.add_argument("--gguf", type=Path)
    args = parser.parse_args()
    if not (ROOT / "index.html").exists():
        parser.error("Build the challenge demo first")
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Preview, directory=str(ROOT))) as server:
        server.advisor = Advisor(args.ollama, args.gguf) if args.ollama or args.gguf else None
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

"""Loopback-only preview with deterministic MIME types, independent of Windows registry."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FILES = {
    "index.html": "text/html",
    "style.css": "text/css",
    **dict.fromkeys(("app.mjs", "core.mjs", "store.mjs", "icons.mjs", "sheets.mjs", "cloud.mjs", "demo.mjs", "sw.js"), "text/javascript"),
    **dict.fromkeys(("logo.svg", "crate.svg", "noodles.svg"), "image/svg+xml"),
}


class Preview(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = self.path.partition("?")[0]
        base = self.server.base
        if base != "/" and path in ("/", base.rstrip("/")):
            self.send_response(302)
            self.send_header("Location", base)
            self.end_headers()
            return
        name = path[len(base):] or "index.html"
        if not path.startswith(base) or name not in FILES:
            self.send_error(404)
            return
        try:
            body = (ROOT / name).read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", FILES[name] + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8080)
    parser.add_argument("--root", action="store_true", help="Serve at / instead of /restaurant-inventory/")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Preview) as server:
        server.base = "/" if args.root else "/restaurant-inventory/"
        print(f"http://127.0.0.1:{server.server_port}{server.base}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

"""Loopback-only http.server for hosts whose MIME database maps .mjs to text/plain."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class CaseHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
    }


if __name__ == "__main__":
    handler = partial(CaseHandler, directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(("127.0.0.1", 8000), handler) as server:
        print("http://127.0.0.1:8000/reference/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

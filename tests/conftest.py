import json
import threading
import urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from contextlib import contextmanager

import pytest

from vocaflow.app import create_server


@contextmanager
def running(server):
    t = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
    t.start()
    try:
        yield "http://127.0.0.1:" + str(server.server_port)
    finally:
        server.shutdown()
        server.server_close()
        t.join()


class Client:
    def __init__(self, url):
        self.url = url

    def open(self, path, data=None, mime="application/json", **headers):
        if data is not None and not isinstance(data, bytes):
            data = json.dumps(data).encode()
        req = urllib.request.Request(self.url + path, data, {"Content-Type": mime, **headers})
        return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=8)

    def __call__(self, path, data=None):
        with self.open("/api/" + path, data) as resp:
            return json.load(resp)


@pytest.fixture
def client(tmp_path):
    with running(create_server(0, tmp_path / "local.db")) as url:
        yield Client(url)


class Mock(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.calls.append((self.path, self.headers, None))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"arbitrary-id"}]}')

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        if "/audio/" in self.path:
            self.server.calls.append((self.path, self.headers, raw))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"text":"Testing"}' if self.path.endswith("transcriptions") else b"mp3")
            return
        body = json.loads(raw)
        self.server.calls.append((self.path, self.headers, body))
        stream = body.get("stream", "alt=sse" in self.path)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
        self.end_headers()

        def frame(text):
            if self.path.endswith("/chat/completions"):
                return {"choices": [{"delta" if stream else "message": {"content": text}}]}
            if self.path.endswith("/responses"):
                if stream:
                    return {"type": "response.output_text.delta", "delta": text}
                return {"output": [{"content": [{"text": text}]}]}
            if self.path.endswith("/messages"):
                if stream:
                    return {"type": "content_block_delta", "delta": {"type": "text_delta", "text": text}}
                return {"content": [{"text": text}]}
            return {"candidates": [{"content": {"parts": [{"text": text}]}}]}

        if stream:
            for text in ["Hello ", "world!"]:
                self.wfile.write(b": heartbeat\r\n\r\ndata: " + json.dumps(frame(text)).encode() + b"\r\n\r\n")
                self.wfile.flush()
                if text == "Hello ":
                    self.server.released = self.server.gate.wait(4)
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.wfile.write(json.dumps(frame("Hello world!")).encode())


@pytest.fixture
def upstream():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Mock)
    server.gate = threading.Event()
    server.calls = []
    with running(server) as url:
        server.url = url
        yield server

"""Loopback HTTP API. JSON requests and same-origin checks protect local state."""
import json
import logging
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from . import llm, prompts, scenarios, speech
from .proxy import validate
from .storage import DEFAULTS, DEMO, Store

ROOT = Path(__file__).resolve().parent.parent
ASSETS = {"index.html": "text/html", "styles.css": "text/css", "app.js": "text/javascript",
          "voice.js": "text/javascript"}


def encode(obj):
    return json.dumps(obj, ensure_ascii=False).encode()


def required(data, name):
    value = data.get(name)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Enter a value for {name}.")
    return value.strip()


def model(store, settings, coach=False):
    separate = coach and settings["coach"]
    p = store.get("providers", settings["coach"] if separate else settings["provider"])
    return p, (settings["coachModel"] if separate else settings["model"]) or p["model"]


def coach(store, task, data):
    sid = data["session"]
    session = store.get("sessions", sid)
    rows = store.messages(sid)
    text = str(data.get("text", ""))
    if task == "lookup" and data.get("context"):
        session = dict(session, context=data["context"])
    if task == "turn":
        idx = next((i for i, r in enumerate(rows)
                    if r["role"] == "user" and r["id"] == data.get("message")), None)
        if idx is None:
            raise ValueError("Learner message unavailable.")
        rows = rows[:idx+1]
        text = rows[-1]["text"]
    settings = store.settings()
    p, name = model(store, settings, True)
    if p["id"] == "demo":
        result = prompts.demo_coach(task, session, rows, text)
    else:
        system, history = prompts.coaching(task, session, rows, text)
        raw = "".join(llm.generate(p, settings, name, system, history, stream=False, temp=0.35))
        try:
            result = json.loads(raw[raw.index("{"):raw.rindex("}")+1])
            if not isinstance(result, dict):
                raise ValueError
        except ValueError:
            raise ValueError("Coach did not return JSON. Try another model.") from None
    if task == "turn":
        store.feedback(data["message"], result)
    if task == "review":
        turns = [r["text"] for r in rows if r["role"] == "user"]
        result.update(turns=len(turns), words=len(re.findall(r"[\w'-]+", " ".join(turns))))
    return result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    @property
    def store(self):
        return self.server.store

    def reply(self, value, mime="application/json", status=200):
        body = value if isinstance(value, bytes) else encode(value)
        self.send_response(status)
        self.send_header("Content-Type", mime + ("; charset=utf-8" if not mime.startswith("audio") else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; media-src 'self' blob:; "
                         "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def handle_api(self):
        host = self.headers.get("Host", "")
        port = self.server.server_port
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}") or self.headers.get(
                "Origin", "http://" + host) != "http://" + host:
            return self.reply({"error": "Use the local address."}, status=403)
        path = urlsplit(self.path).path
        try:
            if self.command == "GET":
                return self.read_route(path)
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= (25_000_000 if path == "/api/transcribe" else 1_000_000):
                raise ValueError("Missing or oversized request.")
            mime = self.headers.get_content_type()
            raw = self.rfile.read(size)
            if path == "/api/transcribe" and mime.startswith("audio/"):
                return self.reply(speech.transcribe(self.store, raw, mime))
            if mime != "application/json":
                raise ValueError("Expected JSON.")
            data = json.loads(raw)
            if path == "/api/chat/stream":
                return self.chat(data)
            if path == "/api/speech":
                return self.reply(speech.speak(self.store, required(data, "text")), "audio/mpeg")
            self.reply(self.write_route(path, data))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ValueError as exc:
            self.reply({"error": str(exc)[:240]}, status=400)
        except Exception as exc:
            logging.warning("Request failed (%s)", type(exc).__name__)
            self.reply({"error": "Unexpected response. Check settings and try again."}, status=400)

    do_GET = do_POST = handle_api

    def read_route(self, path):
        asset = "index.html" if path == "/" else path.removeprefix("/static/")
        if asset in ASSETS:
            return self.reply((ROOT / "static" / asset).read_bytes(), ASSETS[asset])
        s = self.store
        if path == "/api/bootstrap":
            return self.reply(dict(settings=s.settings(), capabilities=speech.capabilities(),
                                   providers=[s.public(p) for p in [DEMO, *s.all("providers")]],
                                   sessions=s.all("sessions"), vocab=s.all("vocab"),
                                   scenarios=[*scenarios.SCENARIOS, *s.all("scenarios")],
                                   sparks=scenarios.SPARKS, ielts=scenarios.IELTS))
        if path == "/api/capabilities":
            return self.reply(speech.capabilities())
        if path.startswith("/api/sessions/"):
            return self.reply(s.messages(path.split("/")[-1]))
        self.reply({"error": "Page unavailable."}, status=404)

    def write_route(self, path, d):
        s = self.store
        if path == "/api/delete":
            kind, key = d["kind"], required(d, "id")
            if kind not in ("sessions", "providers", "scenarios", "vocab") or key == "demo":
                raise ValueError("Invalid selection.")
            if kind == "providers" and key in [s.settings()[k] for k in
                                               ("provider", "coach", "sttProvider", "ttsProvider")]:
                raise ValueError("Unassign this provider in Models & speech first.")
            s.delete(kind, key)
            return {"ok": True}
        if path == "/api/settings":
            settings = {**s.settings(), **{k: d[k] for k in DEFAULTS if k in d}}
            if not 0.75 <= settings["speed"] <= 1.4 or not 0 <= settings["temperature"] <= 2:
                raise ValueError("Check speed and temperature.")
            if settings["pause"] not in (1.2, 2, 3) or settings["proxy"] not in ("auto", "direct", "custom"):
                raise ValueError("Choose a valid pause and network mode.")
            if settings["tts"] == "edge" and not speech.capabilities()["edge"]:
                raise ValueError("Install edge-tts first or choose a different playback engine.")
            model(s, settings)
            model(s, settings, True)
            if settings["proxy"] == "custom":
                url = urlsplit(settings["proxyUrl"])
                if url.scheme != "http" or not url.hostname or url.username is not None:
                    raise ValueError("Enter an HTTP proxy address without credentials.")
            for role in ("stt", "tts"):
                if settings[role] == "api":
                    required(settings, role + "Model")
                    p = s.get("providers", settings[role+"Provider"])
                    if p["protocol"] == "demo":
                        raise ValueError("Choose an audio API provider.")
                else:
                    settings[role+"Provider"] = ""
            return s.put("settings", dict(settings, id="main"))
        if path in ("/api/providers", "/api/providers/models", "/api/providers/test"):
            p = s.profile(d)
            validate(p)
            if p["protocol"] not in llm.PROTOCOLS:
                raise ValueError("Choose a protocol.")
            if path.endswith("/models"):
                return {"models": llm.models(p, s.settings())}
            required(p, "model")
            if path.endswith("/test"):
                return llm.test_connection(p, s.settings())
            required(p, "name")
            return s.public(s.put("providers", p))
        if path == "/api/sessions":
            if d.get("id"):
                session = s.get("sessions", d["id"])
                return s.put("sessions", dict(session, title=required(d, "title")))
            session = s.put("sessions", dict(d, title=required(d, "title")))
            s.add(session["id"], "assistant", d.get("opening") or "What's been on your mind lately?")
            return session
        if path in ("/api/scenarios", "/api/vocab"):
            required(d, "title" if path.endswith("scenarios") else "text")
            return s.put(path.split("/")[-1], d)
        if path.startswith("/api/coach/") and path.split("/")[-1] in prompts.TASKS:
            return coach(s, path.split("/")[-1], d)
        raise ValueError("Unknown operation.")

    def chat(self, data):
        s = self.store
        sid = data["session"]
        session = s.get("sessions", sid)
        settings = s.settings()
        p, name = model(s, settings)
        user = s.add(sid, "user", required(data, "text"))
        rows = s.messages(sid)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        def emit(kind, value):
            self.wfile.write(b"data: " + encode({kind: value}) + b"\n\n")
            self.wfile.flush()

        emit("user", user)
        parts = []
        saved = False
        try:
            if p["id"] == "demo":
                chunks = re.findall(r"\S+\s*", prompts.demo_reply(session, rows))
            else:
                history = prompts.messages(rows)
                system = prompts.dialogue(session)
                if history[0]["role"] == "assistant":
                    system += "\nYour earlier opening: " + history.pop(0)["content"]
                chunks = llm.generate(p, settings, name, system, history, temp=settings["temperature"])
            for chunk in chunks:
                if p["id"] == "demo":
                    time.sleep(0.045)
                parts.append(chunk)
                emit("delta", chunk)
            assistant = s.add(sid, "assistant", "".join(parts))
            saved = True
            emit("done", assistant)
        except (BrokenPipeError, ConnectionResetError):
            if parts and not saved and s.messages(sid)[-1]["id"] == user["id"]:
                s.add(sid, "assistant", "".join(parts))
        except Exception as exc:
            emit("error", str(exc) if isinstance(exc, ValueError) else "Stream interrupted. Check provider.")


def create_server(port=8765, path=ROOT / "data" / "vocaflow.db"):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.store = Store(path)
    return server

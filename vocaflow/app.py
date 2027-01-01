"""Loopback HTTP API for VocaFlow 2.0 real-phone speaking practice."""
import json
import logging
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from . import autoconfig, contacts, llm, prompts, scenarios, speech
from .proxy import validate
from .storage import DEFAULTS, DEMO, Store

ROOT = Path(__file__).resolve().parent.parent
ROOT_ASSETS = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
    "/sw.js": ("sw.js", "text/javascript"),
}
ASSETS = {
    "styles.css": "text/css",
    "app.js": "text/javascript",
    "voice.js": "text/javascript",
    "cloud.js": "text/javascript",
    "contacts.js": "text/javascript",
    "icon.svg": "image/svg+xml",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
}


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


def _parse_json_object(raw):
    text = raw.strip()
    if "```" in text:
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Coach did not return JSON.")
    obj = json.loads(text[start:end + 1])
    if not isinstance(obj, dict):
        raise ValueError("Coach JSON was not an object.")
    return obj


def _has_cjk(text):
    return bool(re.search(r"[\u4e00-\u9fff]", str(text or "")))


def _normalize_hint(result):
    cards = result.get("cards")
    items = result.get("items")
    if isinstance(cards, list) and cards:
        clean_cards = []
        for c in cards[:3]:
            if isinstance(c, dict) and c.get("english"):
                en = str(c["english"]).strip()
                zh = str(c.get("zh") or "").strip()
                if zh.lower() == en.lower() or not _has_cjk(zh):
                    zh = ""
                tip = str(c.get("tip") or "").strip()
                tip = re.sub(r"^(?:发音/口语小贴士|口语小贴士|小贴士)\s*[:：]?\s*", "", tip).strip()
                if "10字内" in tip or tip in ("(10字内)", "（10字内）"):
                    tip = ""
                clean_cards.append({"english": en, "zh": zh, "tip": tip})
        if clean_cards:
            if len(clean_cards) == 1:
                clean_cards.append({
                    "english": "Wait, hold on—let me think about that for a sec.",
                    "zh": "等等，让我先想一秒怎么说。",
                    "tip": "自然拖延想词",
                })
            result["cards"] = clean_cards[:2]
            if not isinstance(items, list) or not items:
                result["items"] = [c["english"] for c in clean_cards]
            return result
    if isinstance(items, list) and items:
        result["cards"] = [{"english": str(x).strip(), "zh": "", "tip": ""} for x in items[:2]]
    return result


def _normalize_review(result, rows):
    turns = [r["text"] for r in rows if r["role"] == "user"]
    words = len(re.findall(r"[\w'-]+", " ".join(turns)))
    scores = result.get("scores")
    if not isinstance(scores, dict):
        base = min(92, 68 + min(18, len(turns) * 3))
        scores = {"nativeness": base, "fluency": min(94, base + 2), "range": max(65, base - 2), "flow": min(95, base + 4)}
    else:
        for k in ("nativeness", "fluency", "range", "flow"):
            try:
                scores[k] = max(40, min(100, int(scores.get(k, 78))))
            except (TypeError, ValueError):
                scores[k] = 78
    result["scores"] = scores
    result.setdefault("summary", result.get("strengths", ""))
    result.setdefault("strengths", result.get("summary", ""))
    learner_blob = " ".join(turns).lower()
    norm_upgrades = []
    for item in result.get("upgrades") or []:
        if isinstance(item, dict) and item.get("upgrade"):
            orig = str(item.get("original") or "").strip()
            # Guard against hallucinated quotes from AI turns
            if orig and turns and orig.lower() not in learner_blob:
                words_in_orig = re.findall(r"[a-z0-9'\u4e00-\u9fff]+", orig.lower())
                if words_in_orig and sum(1 for w in words_in_orig if w in learner_blob) < max(1, len(words_in_orig) * 0.6):
                    continue
            norm_upgrades.append({
                "original": orig,
                "upgrade": str(item.get("upgrade") or "").strip(),
                "why": str(item.get("why") or "").strip(),
            })
    result["upgrades"] = norm_upgrades
    # Enforce learner-facing "你" instead of third-person "用户"
    for field in ("summary", "strengths"):
        if isinstance(result.get(field), str):
            result[field] = result[field].replace("该用户", "你").replace("用户", "你")
    norm_expr = []
    for item in result.get("expressions") or []:
        if isinstance(item, dict) and item.get("phrase"):
            phrase = str(item["phrase"]).strip()
            if _has_cjk(phrase):
                continue
            norm_expr.append({
                "phrase": phrase,
                "meaning": str(item.get("meaning") or "").strip(),
                "example": str(item.get("example") or "").strip(),
            })
        elif isinstance(item, str) and item.strip():
            parts = re.split(r"\s*[—–-]\s*", item.strip(), maxsplit=1)
            phrase = parts[0].strip()
            if _has_cjk(phrase):
                continue
            norm_expr.append({
                "phrase": phrase,
                "meaning": parts[1].strip() if len(parts) > 1 else "",
                "example": "",
            })
    if not norm_expr:
        for u in norm_upgrades[:3]:
            if u.get("upgrade") and not _has_cjk(u["upgrade"]):
                norm_expr.append({"phrase": u["upgrade"], "meaning": u.get("why", "地道口语升级"), "example": u["upgrade"]})
    result["expressions"] = norm_expr
    result.update(turns=len(turns), words=words)
    return result


def coach(store, task, data):
    sid = data.get("session")
    session = store.get("sessions", sid) if sid else {"title": "Custom call", "mode": "Phone call"}
    rows = store.messages(sid) if sid else []
    text = str(data.get("text", ""))
    if task == "lookup" and data.get("context"):
        session = dict(session, context=data["context"])
    if task == "turn":
        idx = next((i for i, r in enumerate(rows)
                    if r["role"] == "user" and r["id"] == data.get("message")), None)
        if idx is None:
            raise ValueError("Learner message unavailable.")
        rows = rows[:idx + 1]
        text = rows[-1]["text"]
    settings = store.settings()
    p, name = model(store, settings, True)
    if p["id"] == "demo":
        result = prompts.demo_coach(task, session, rows, text)
    else:
        system, history = prompts.coaching(task, session, rows, text)
        extras = None
        is_ollama = p["protocol"] == "openai-chat" and (
            "127.0.0.1:11434" in p.get("base_url", "") or "localhost:11434" in p.get("base_url", "")
        )
        if is_ollama:
            extras = {"response_format": {"type": "json_object"}}
        temp = 0.25 if task in ("hint", "review", "custom_call") else 0.35
        raw = "".join(llm.generate(p, settings, name, system, history, stream=False, temp=temp, max_tokens=950, extras=extras))
        try:
            result = _parse_json_object(raw)
        except ValueError:
            raise ValueError("Coach did not return JSON. Try another model.") from None
    if task == "hint":
        result = _normalize_hint(result)
        # Auto-translate any missing Chinese gloss if the model forgot zh
        if p["id"] != "demo" and any(not c.get("zh") for c in result.get("cards", [])):
            for c in result["cards"]:
                if not c.get("zh") and c.get("english"):
                    try:
                        c["zh"] = coach(store, "translate", {"session": sid, "text": c["english"]}).get("text", "")
                    except Exception:
                        pass
    if task == "turn":
        store.feedback(data["message"], result)
    if task == "review":
        result = _normalize_review(result, rows)
    return result


def create_contact_call(store, cid):
    c = contacts.find_contact(cid)
    if not c:
        raise ValueError("Unknown contact or scenario.")
    title = c.get("name") or c.get("title")
    ai = c.get("name") or c.get("ai")
    session_data = {
        "title": title,
        "contactId": c["id"],
        "ai": ai,
        "role": c.get("role", ""),
        "mode": c.get("mode", "Phone call"),
        "accent": c.get("accent", "US"),
        "gender": c.get("gender", "female"),
        "voice": c.get("voice", "en-US-AvaMultilingualNeural"),
        "rate": c.get("rate", "+0%"),
        "pitch": c.get("pitch", "+0Hz"),
        "avatar": c.get("avatar", title[:1].upper()),
        "gradient": c.get("gradient", "linear-gradient(135deg,#6366f1,#8b5cf6)"),
        "setting": c.get("setting", ""),
        "persona": c.get("persona", ""),
        "goals": list(c.get("goals", [])),
        "opening": c["opening"],
    }
    session = store.put("sessions", session_data)
    opening_msg = store.add(session["id"], "assistant", c["opening"])
    return {"session": session, "opening": opening_msg}


def create_custom_call(store, idea):
    spec = coach(store, "custom_call", {"text": idea})
    accent = "GB" if str(spec.get("accent", "")).upper().startswith("GB") else "US"
    voice = "en-GB-SoniaNeural" if accent == "GB" else "en-US-AvaMultilingualNeural"
    ai = str(spec.get("ai") or "Alex").strip()
    title = str(spec.get("title") or idea[:16]).strip()
    opening = str(spec.get("opening") or "Hey! Just picked up—what's going on?").strip()
    session_data = {
        "title": title,
        "contactId": "custom",
        "ai": ai,
        "role": str(spec.get("role") or "自定义来电").strip(),
        "mode": "Phone call",
        "accent": accent,
        "voice": voice,
        "rate": "+2%",
        "pitch": "+0Hz",
        "avatar": ai[:1].upper() or "C",
        "gradient": "linear-gradient(135deg, #06b6d4 0%, #6366f1 100%)",
        "setting": str(spec.get("setting") or idea).strip(),
        "persona": str(spec.get("persona") or "").strip(),
        "goals": list(spec.get("goals") or [])[:3],
        "opening": opening,
    }
    session = store.put("sessions", session_data)
    opening_msg = store.add(session["id"], "assistant", opening)
    return {"session": session, "opening": opening_msg}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    @property
    def store(self):
        return self.server.store

    def reply(self, value, mime="application/json", status=200, extra_headers=None):
        body = value if isinstance(value, bytes) else encode(value)
        self.send_response(status)
        self.send_header(
            "Content-Type",
            mime + ("; charset=utf-8" if mime.startswith(("text/", "application/json", "application/manifest")) else ""),
        )
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; media-src 'self' blob: data:; img-src 'self' data: blob:; "
            "worker-src 'self'; manifest-src 'self'; style-src 'self' 'unsafe-inline'; "
            "frame-ancestors 'none'; base-uri 'none'",
        )
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, str(v))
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
                audio, voice_used, ms = speech.speak_with_meta(
                    self.store,
                    required(data, "text"),
                    voice=data.get("voice"),
                    rate=data.get("rate"),
                    pitch=data.get("pitch"),
                )
                return self.reply(
                    audio,
                    "audio/mpeg",
                    extra_headers={"X-TTS-Voice": voice_used, "X-TTS-Ms": ms},
                )
            self.reply(self.write_route(path, data))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ValueError as exc:
            self.reply({"error": str(exc)[:240]}, status=400)
        except Exception as exc:
            logging.warning("Request failed (%s: %s)", type(exc).__name__, exc)
            self.reply({"error": "Unexpected response. Check settings and try again."}, status=400)

    do_GET = do_POST = handle_api

    def read_route(self, path):
        if path in ROOT_ASSETS:
            rel, mime = ROOT_ASSETS[path]
            return self.reply((ROOT / rel).read_bytes(), mime)
        if path.startswith("/static/"):
            asset = path.removeprefix("/static/")
            if asset in ASSETS:
                return self.reply((ROOT / "static" / asset).read_bytes(), ASSETS[asset])
        s = self.store
        if path == "/api/bootstrap":
            return self.reply(dict(
                settings=s.settings(),
                capabilities=speech.capabilities(),
                lineStatus=autoconfig.line_status(s),
                contacts=contacts.CONTACTS,
                quickScenarios=contacts.QUICK_SCENARIOS,
                voices=contacts.VOICE_CATALOG,
                providers=[s.public(p) for p in [DEMO, *s.all("providers")]],
                sessions=s.all("sessions"),
                vocab=s.all("vocab"),
                scenarios=[*scenarios.SCENARIOS, *s.all("scenarios")],
                sparks=scenarios.SPARKS,
                ielts=scenarios.IELTS,
            ))
        if path == "/api/capabilities":
            return self.reply(speech.capabilities())
        if path == "/api/line-status":
            return self.reply(autoconfig.line_status(s))
        if path.startswith("/api/sessions/"):
            return self.reply(s.messages(path.split("/")[-1]))
        self.reply({"error": "Page unavailable."}, status=404)

    def write_route(self, path, d):
        s = self.store
        if path == "/api/autoconnect":
            return autoconfig.auto_connect(s, ROOT, warm=True)
        if path == "/api/calls/start":
            return create_contact_call(s, required(d, "contactId"))
        if path == "/api/calls/custom":
            return create_custom_call(s, required(d, "idea"))
        if path == "/api/delete":
            kind, key = d["kind"], required(d, "id")
            if kind not in ("sessions", "providers", "scenarios", "vocab") or key == "demo":
                raise ValueError("Invalid selection.")
            if kind == "providers" and key in [s.settings()[k] for k in
                                               ("provider", "coach", "sttProvider", "ttsProvider")]:
                raise ValueError("Unassign this provider in Model Studio first.")
            s.delete(kind, key)
            return {"ok": True}
        if path == "/api/settings":
            settings = {**s.settings(), **{k: d[k] for k in DEFAULTS if k in d}}
            if not 0.75 <= float(settings["speed"]) <= 1.4 or not 0 <= float(settings["temperature"]) <= 2:
                raise ValueError("Check speed and temperature.")
            if float(settings["pause"]) not in (1.2, 1.45, 1.6, 2.0, 3.0) or settings["proxy"] not in ("auto", "direct", "custom"):
                raise ValueError("Choose a valid pause and network mode.")
            if settings["tts"] == "edge" and not speech.capabilities()["edge"]:
                raise ValueError("Install edge-tts first or choose a different playback engine.")
            if settings["stt"] == "local" and not speech.capabilities()["local_stt"]:
                raise ValueError("Install faster-whisper first or choose another speech engine.")
            model(s, settings)
            model(s, settings, True)
            if settings["proxy"] == "custom":
                url = urlsplit(settings["proxyUrl"])
                if url.scheme != "http" or not url.hostname or url.username is not None:
                    raise ValueError("Enter an HTTP proxy address without credentials.")
            for role in ("stt", "tts"):
                if settings[role] == "api":
                    required(settings, role + "Model")
                    p = s.get("providers", settings[role + "Provider"])
                    if p["protocol"] == "demo":
                        raise ValueError("Choose an audio API provider.")
                else:
                    settings[role + "Provider"] = ""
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
            s.add(session["id"], "assistant", d.get("opening") or "Hey! What's going on?")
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
                pacing = prompts.pacing_hint(history)
                system = prompts.dialogue(session, pacing_note=pacing)
                if history[0]["role"] == "assistant":
                    system += "\nYou just opened the call by saying: " + history.pop(0)["content"]
                # Keep phone turns crisp and conversational; avoid rambling & dash/phrase loops.
                extras = None
                if session.get("contactId") == "miller":
                    max_tokens = 58
                else:
                    max_tokens = 68 if session.get("mode") == "Phone call" else 140
                if p["protocol"] == "openai-chat" and ("127.0.0.1:11434" in p.get("base_url", "") or "localhost:11434" in p.get("base_url", "")):
                    extras = {"top_p": 0.9, "frequency_penalty": 0.42, "presence_penalty": 0.35}
                chunks = llm.generate(
                    p, settings, name, system, history,
                    temp=settings["temperature"],
                    max_tokens=max_tokens,
                    extras=extras,
                )
            for chunk in chunks:
                if p["id"] == "demo":
                    time.sleep(0.035)
                parts.append(chunk)
                emit("delta", chunk)
            full_text = "".join(parts).strip()
            assistant = s.add(sid, "assistant", full_text)
            saved = True
            emit("done", assistant)
        except (BrokenPipeError, ConnectionResetError):
            if parts and not saved and s.messages(sid)[-1]["id"] == user["id"]:
                s.add(sid, "assistant", "".join(parts).strip())
        except Exception as exc:
            emit("error", str(exc) if isinstance(exc, ValueError) else "Stream interrupted. Check provider.")


def create_server(port=8765, path=ROOT / "data" / "vocaflow.db", auto_discover=False):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.store = Store(path)
    if auto_discover:
        autoconfig.auto_connect(server.store, ROOT, warm=True)
    return server

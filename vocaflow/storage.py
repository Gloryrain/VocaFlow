"""Small SQLite document store with explicit public and private projections."""
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

DEMO = dict(id="demo", name="Built-in Offline Demo Tutor", protocol="demo",
            model="offline", base_url="", key="", headers={})
DEFAULTS = dict(provider="demo", model="offline", temperature=0.82,
                coach="", coachModel="", feedback=False, proxy="auto", proxyUrl="",
                stt="browser", sttProvider="", sttModel="whisper-1",
                tts="browser", ttsProvider="", ttsModel="tts-1", voiceId="nova",
                edgeVoice="", accent="US", voice="", speed=1.0, pause=1.45,
                hands=True, captions="Blind listening", autoplay=True)


def uid():
    return uuid.uuid4().hex


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS docs (
                    kind TEXT, id TEXT, value TEXT, updated INTEGER,
                    PRIMARY KEY(kind,id));
                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY, session TEXT, role TEXT, text TEXT, feedback TEXT);
                CREATE INDEX IF NOT EXISTS history ON messages(session);
            """)

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def put(self, kind, obj, db=None):
        if db is None:
            with self.db() as conn:
                return self.put(kind, obj, conn)
        item = dict(obj, id=obj.get("id") or uid())
        db.execute("REPLACE INTO docs VALUES (?,?,?,?)",
                   (kind, item["id"], json.dumps(item), time.time_ns()))
        return item

    def get(self, kind, key):
        if kind == "providers" and key == "demo":
            return DEMO.copy()
        with self.db() as db:
            row = db.execute("SELECT value FROM docs WHERE kind=? AND id=?", (kind, key)).fetchone()
        if not row:
            raise ValueError("Item unavailable. Refresh and check your selection.")
        return json.loads(row[0])

    def all(self, kind):
        with self.db() as db:
            return [json.loads(r[0]) for r in db.execute(
                "SELECT value FROM docs WHERE kind=? ORDER BY updated DESC", (kind,))]

    def delete(self, kind, key):
        with self.db() as db:
            db.execute("DELETE FROM docs WHERE kind=? AND id=?", (kind, key))
            if kind == "sessions":
                db.execute("DELETE FROM messages WHERE session=?", (key,))

    def settings(self):
        return {**DEFAULTS, **next(iter(self.all("settings")), {})}

    def profile(self, fields):
        old = self.get("providers", fields["id"]) if fields.get("id") else {}
        if old.get("id") == "demo":
            raise ValueError("The demo profile is read-only.")
        profile = {k: fields.get(k, old.get(k, "")) for k in
                   ("id", "name", "protocol", "base_url", "model", "key", "headers")}
        profile["headers"] = profile["headers"] or {}
        if old and old["base_url"] != profile["base_url"] and (
                (old["key"] and "key" not in fields) or
                (old["headers"] and "headers" not in fields)):
            raise ValueError("Re-enter or clear saved credentials before changing endpoints.")
        return profile

    @staticmethod
    def public(p):
        return dict({k: p[k] for k in ("id", "name", "protocol", "base_url", "model")},
                    hasKey=bool(p["key"]), hasHeaders=bool(p["headers"]))

    def messages(self, sid):
        with self.db() as db:
            return [dict(r, feedback=json.loads(r["feedback"] or "null")) for r in db.execute(
                "SELECT * FROM messages WHERE session=? ORDER BY rowid", (sid,))]

    def add(self, sid, role, text):
        mid = uid()
        with self.db() as db:
            if not db.execute("UPDATE docs SET updated=? WHERE kind='sessions' AND id=?",
                              (time.time_ns(), sid)).rowcount:
                raise ValueError("Session no longer exists.")
            db.execute("INSERT INTO messages VALUES (?,?,?,?,NULL)", (mid, sid, role, text))
        return dict(id=mid, session=sid, role=role, text=text, feedback=None)

    def feedback(self, mid, value):
        with self.db() as db:
            db.execute("UPDATE messages SET feedback=? WHERE id=?", (json.dumps(value), mid))

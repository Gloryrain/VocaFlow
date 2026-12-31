"""Transient audio adapters. No recordings are written to disk."""
import asyncio
import importlib.util
import json
import uuid
from .proxy import fetch
from .llm import auth


def capabilities():
    return {"edge": importlib.util.find_spec("edge_tts") is not None}


def transcribe(store, audio, mime):
    s = store.settings()
    p = store.get("providers", s["sttProvider"])
    boundary = uuid.uuid4().hex
    ext = {"audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav"}.get(mime, "webm")
    prefix = (f'--{boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n'
              f'{s["sttModel"]}\r\n--{boundary}\r\n'
              f'Content-Disposition: form-data; name="file"; filename="clip.{ext}"\r\n'
              f'Content-Type: audio/{ext}\r\n\r\n')
    body = prefix.encode() + audio + f"\r\n--{boundary}--\r\n".encode()
    headers = {**auth(p), "Content-Type": f"multipart/form-data; boundary={boundary}"}
    with fetch(p, s, "/audio/transcriptions", body, headers) as res:
        return {"text": json.load(res)["text"]}


async def neural(text, s):
    import edge_tts
    voices = {"US": "en-US-AriaNeural", "GB": "en-GB-SoniaNeural", "AU": "en-AU-NatashaNeural"}
    voice = voices[s["accent"]]
    rate = f'{round((s["speed"] - 1) * 100):+d}%'
    talk = edge_tts.Communicate(text, voice, rate=rate)
    return b"".join([chunk["data"] async for chunk in talk.stream() if chunk["type"] == "audio"])


def speak(store, text):
    s = store.settings()
    if s["tts"] == "edge" and capabilities()["edge"]:
        return asyncio.run(neural(text, s))
    p = store.get("providers", s["ttsProvider"])
    body = dict(input=text, model=s["ttsModel"], voice=s["voiceId"], speed=s["speed"])
    with fetch(p, s, "/audio/speech", json.dumps(body).encode(),
               {**auth(p), "Content-Type": "application/json"}) as res:
        return res.read()

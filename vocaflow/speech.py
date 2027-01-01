"""Transient audio adapters: Edge Neural TTS (streaming-ready + LRU cache) and local faster-whisper STT."""
import asyncio
import importlib.util
import json
import logging
import re
import threading
import time
import uuid
from collections import OrderedDict

from . import stt_local
from .llm import auth
from .proxy import fetch, proxy_for

_CACHE_LOCK = threading.Lock()
_AUDIO_CACHE = OrderedDict()
_MAX_CACHE = 96

ACCENT_VOICES = {
    "US": "en-US-AvaMultilingualNeural",
    "GB": "en-GB-SoniaNeural",
    "AU": "en-AU-NatashaNeural",
}


def capabilities():
    return {
        "edge": importlib.util.find_spec("edge_tts") is not None,
        "local_stt": stt_local.available(),
    }


def _clean_for_tts(text):
    text = re.sub(r"\*[^*]{1,40}\*", " ", text)
    text = re.sub(r"[`*_#>\[\]]+", "", text)
    text = text.replace("—", ", ").replace("–", ", ")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def transcribe(store, audio, mime):
    s = store.settings()
    if s.get("stt") == "api" and s.get("sttProvider"):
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
            return {"text": json.load(res)["text"], "engine": "api"}
    if stt_local.available():
        return stt_local.transcribe_audio(audio, mime)
    raise ValueError("No speech recognition backend available. Install faster-whisper or configure an STT API.")


async def _edge_synth(text, voice, rate, pitch, proxy=None):
    import edge_tts

    kwargs = {"rate": rate, "pitch": pitch}
    if proxy:
        kwargs["proxy"] = proxy
    talk = edge_tts.Communicate(text, voice, **kwargs)
    buf = bytearray()
    async for chunk in talk.stream():
        if chunk["type"] == "audio":
            buf.extend(chunk["data"])
    if not buf:
        raise ValueError("Edge Neural TTS returned empty audio.")
    return bytes(buf)


def _format_rate(speed, override_rate=None):
    if override_rate and re.fullmatch(r"[+-]\d+%", str(override_rate).strip()):
        base = int(str(override_rate).strip().rstrip("%"))
    else:
        base = 0
    delta = round((float(speed) - 1.0) * 100) + base
    delta = max(-40, min(50, delta))
    return f"{delta:+d}%"


def _format_pitch(override_pitch=None):
    if override_pitch and re.fullmatch(r"[+-]\d+Hz", str(override_pitch).strip()):
        return str(override_pitch).strip()
    return "+0Hz"


def neural_bytes(text, s, voice=None, rate=None, pitch=None):
    clean = _clean_for_tts(text)
    if not clean:
        raise ValueError("Nothing speakable in text.")
    chosen_voice = (voice or s.get("edgeVoice") or ACCENT_VOICES.get(s.get("accent", "US"))
                    or "en-US-AvaMultilingualNeural")
    rate_str = _format_rate(s.get("speed", 1.0), rate)
    pitch_str = _format_pitch(pitch)
    cache_key = (chosen_voice, rate_str, pitch_str, clean)

    with _CACHE_LOCK:
        cached = _AUDIO_CACHE.get(cache_key)
        if cached is not None:
            _AUDIO_CACHE.move_to_end(cache_key)
            return cached, chosen_voice, 0

    t0 = time.monotonic()
    # Try direct connection first (usually lowest latency), then fallback to configured/system proxy.
    proxy = proxy_for("https://speech.platform.bing.com", s)
    attempts = [None, proxy] if proxy else [None]
    last_exc = None
    audio = b""
    for p in attempts:
        try:
            audio = asyncio.run(asyncio.wait_for(_edge_synth(clean, chosen_voice, rate_str, pitch_str, p), timeout=15))
            if audio:
                break
        except Exception as exc:
            last_exc = exc
            continue
    if not audio:
        raise ValueError(f"Edge Neural TTS failed: {last_exc or 'no audio'}")
    ms = round((time.monotonic() - t0) * 1000)

    with _CACHE_LOCK:
        _AUDIO_CACHE[cache_key] = audio
        _AUDIO_CACHE.move_to_end(cache_key)
        while len(_AUDIO_CACHE) > _MAX_CACHE:
            _AUDIO_CACHE.popitem(last=False)
    return audio, chosen_voice, ms


def speak_with_meta(store, text, voice=None, rate=None, pitch=None):
    s = store.settings()
    if s.get("tts") == "api" and s.get("ttsProvider"):
        t0 = time.monotonic()
        p = store.get("providers", s["ttsProvider"])
        body = dict(input=text, model=s["ttsModel"], voice=voice or s["voiceId"], speed=s["speed"])
        with fetch(p, s, "/audio/speech", json.dumps(body).encode(),
                   {**auth(p), "Content-Type": "application/json"}) as res:
            return res.read(), body["voice"], round((time.monotonic() - t0) * 1000)
    if capabilities()["edge"]:
        return neural_bytes(text, s, voice=voice, rate=rate, pitch=pitch)
    raise ValueError("No neural TTS engine available. Install edge-tts or configure a speech API.")


def speak(store, text, voice=None, rate=None, pitch=None):
    audio, _, _ = speak_with_meta(store, text, voice=voice, rate=rate, pitch=pitch)
    return audio


def prewarm_greetings_async(settings):
    """Pre-synthesize core contact greetings into memory so answering a call is instant."""
    if not capabilities()["edge"]:
        return
    from .contacts import CONTACTS

    def _run():
        for c in CONTACTS:
            try:
                neural_bytes(c["opening"], settings, voice=c["voice"], rate=c.get("rate"), pitch=c.get("pitch"))
            except Exception as exc:
                logging.debug("Greeting prewarm skipped for %s: %s", c["id"], exc)

    threading.Thread(target=_run, daemon=True, name="tts-prewarm").start()

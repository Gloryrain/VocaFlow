"""Cross-browser local STT powered by faster-whisper (supports Firefox, Chrome, Edge).

Decodes 16kHz WAV directly via stdlib wave (zero overhead) and WebM/OGG/MP3/MP4 via PyAV,
passing float32 16kHz mono PCM arrays straight into faster-whisper with hallucination filtering.
"""
import importlib.util
import io
import logging
import os
import re
import threading
import time
import wave

import numpy as np

_LOCK = threading.Lock()
_MODEL = None
_MODEL_INFO = {"loaded": False, "model": "", "device": "", "error": ""}

# Whisper sometimes emits phantom subtitle phrases on near-silence or mic clicks.
_HALLUCINATIONS = re.compile(
    r"^(?:"
    r"thank you(?:\s+for\s+watching)?|thanks(?:\s+for\s+watching)?|"
    r"please\s+subscribe|subtitles?\s+by.*|amara\.org|you|"
    r"bye\.?|goodbye\.?|mbc.*|sbs.*|kbs.*|"
    r"谢谢观看|感谢观看|字幕.*|请不吝点赞.*|请订阅.*"
    r")[\s.!?,。！？]*$",
    re.I,
)


def available():
    return importlib.util.find_spec("faster_whisper") is not None


def status():
    return {"available": available(), **_MODEL_INFO}


def _decode_to_float32_16k(audio_bytes, mime="audio/wav"):
    """Decode WAV/MP3/WebM/OGG/MP4 bytes into a 1D float32 numpy array at 16 kHz mono."""
    clean_mime = (mime or "").split(";")[0].strip().lower()
    if clean_mime in ("audio/wav", "audio/x-wav") or audio_bytes[:4] == b"RIFF":
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            channels = wf.getnchannels()
            width = wf.getsampwidth()
            rate = wf.getframerate()
            raw = wf.readframes(wf.getnframes())
        if width == 2:
            arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        elif width == 4:
            arr = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
        else:
            arr = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
        if channels > 1:
            arr = arr.reshape(-1, channels).mean(axis=1)
        if rate != 16000 and len(arr) > 0:
            x_old = np.linspace(0, 1, len(arr), endpoint=False)
            new_len = max(1, int(round(len(arr) * 16000 / rate)))
            x_new = np.linspace(0, 1, new_len, endpoint=False)
            arr = np.interp(x_new, x_old, arr).astype(np.float32)
        return arr

    # Fallback to PyAV (compatible with av 14–19+) for MP3/WebM/OGG/MP4
    import av

    resampler = av.AudioResampler(format="fltp", layout="mono", rate=16000)
    chunks = []
    with av.open(io.BytesIO(audio_bytes), mode="r") as container:
        for frame in container.decode(audio=0):
            for resampled in resampler.resample(frame):
                chunks.append(resampled.to_ndarray().reshape(-1).astype(np.float32))
    for resampled in resampler.resample(None):
        chunks.append(resampled.to_ndarray().reshape(-1).astype(np.float32))
    return np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)


def _load_model():
    global _MODEL
    if _MODEL is not None:
        return _MODEL
    with _LOCK:
        if _MODEL is not None:
            return _MODEL
        if not available():
            raise ValueError("faster-whisper is not installed on this machine.")
        from faster_whisper import WhisperModel

        model_name = os.environ.get("VOCAFLOW_WHISPER_MODEL", "base")
        device = os.environ.get("VOCAFLOW_WHISPER_DEVICE", "cpu")
        compute_type = os.environ.get("VOCAFLOW_WHISPER_COMPUTE", "int8")
        threads = max(4, min(12, os.cpu_count() or 8))
        t0 = time.monotonic()
        try:
            _MODEL = WhisperModel(
                model_name,
                device=device,
                compute_type=compute_type,
                cpu_threads=threads,
            )
            _MODEL_INFO.update(
                loaded=True,
                model=model_name,
                device=f"{device}/{compute_type}",
                loadMs=round((time.monotonic() - t0) * 1000),
                error="",
            )
            logging.info(
                "Loaded faster-whisper %s (%s/%s) in %dms",
                model_name, device, compute_type, _MODEL_INFO["loadMs"],
            )
        except Exception as exc:
            _MODEL_INFO["error"] = f"{type(exc).__name__}: {exc}"
            raise ValueError(f"Local speech model load failed: {exc}") from None
        return _MODEL


def warmup_async():
    """Preload the Whisper model on a background daemon thread so call #1 has zero cold start."""
    if not available():
        return

    def _run():
        try:
            _load_model()
        except Exception as exc:
            logging.warning("Whisper background warmup skipped: %s", exc)

    threading.Thread(target=_run, daemon=True, name="whisper-warmup").start()


def transcribe_audio(audio_bytes, mime="audio/wav"):
    if not audio_bytes or len(audio_bytes) < 600:
        return {"text": "", "ms": 0, "language": ""}
    audio = _decode_to_float32_16k(audio_bytes, mime)
    if len(audio) < 1600 or float(np.sqrt(np.mean(audio * audio))) < 0.0025:
        return {"text": "", "ms": 0, "language": ""}
    model = _load_model()
    t0 = time.monotonic()
    segments, info = model.transcribe(
        audio,
        beam_size=1,
        best_of=1,
        temperature=0.0,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 380, "speech_pad_ms": 180},
        condition_on_previous_text=False,
        no_speech_threshold=0.65,
        initial_prompt=(
            "Casual English phone call between friends or colleagues. "
            "Sometimes the speaker mixes in a Chinese word when stuck, like 焦虑, 加班, 押金."
        ),
    )
    parts = []
    for seg in segments:
        if getattr(seg, "no_speech_prob", 0.0) > 0.78:
            continue
        piece = (seg.text or "").strip()
        if piece:
            parts.append(piece)
    text = " ".join(parts).strip()
    if not text or _HALLUCINATIONS.match(text):
        text = ""
    ms = round((time.monotonic() - t0) * 1000)
    return {
        "text": text,
        "ms": ms,
        "language": getattr(info, "language", ""),
        "engine": f"faster-whisper ({_MODEL_INFO.get('model') or 'base'})",
    }

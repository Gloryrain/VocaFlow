"""Zero-config local LLM & neural voice auto-discovery and Ollama GPU pre-warming."""
import json
import logging
import os
import threading
import time
import urllib.request
from pathlib import Path

from . import speech, stt_local

OLLAMA_BASE = "http://127.0.0.1:11434"
OLLAMA_PROVIDER_ID = "ollama-local"

# Ranked preference for fast, natural spoken English + bilingual Chinese rescue on local GPU.
MODEL_PREFERENCE = [
    "gemma3:12b",
    "llama3.1:8b",
    "qwen2.5:14b",
    "qwen2.5:7b",
    "gemma3:4b",
    "llama3.2:3b",
    "llama3.2",
    "gemma2:9b",
    "mistral:7b",
]

ENV_PROVIDERS = [
    ("GEMINI_API_KEY", "env-gemini", "Google Gemini", "gemini",
     "https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
    ("GOOGLE_API_KEY", "env-gemini", "Google Gemini", "gemini",
     "https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
    ("OPENAI_API_KEY", "env-openai", "OpenAI", "openai-chat",
     "https://api.openai.com/v1", "gpt-4o-mini"),
    ("DEEPSEEK_API_KEY", "env-deepseek", "DeepSeek", "openai-chat",
     "https://api.deepseek.com/v1", "deepseek-chat"),
    ("DASHSCOPE_API_KEY", "env-dashscope", "Aliyun DashScope", "openai-chat",
     "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"),
    ("OPENROUTER_API_KEY", "env-openrouter", "OpenRouter", "openai-chat",
     "https://openrouter.ai/api/v1", "google/gemini-2.5-flash"),
]


def _local_opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def probe_ollama(timeout=1.5):
    """Return list of locally installed Ollama model names, or [] if Ollama is unreachable."""
    try:
        req = urllib.request.Request(OLLAMA_BASE + "/api/tags")
        with _local_opener().open(req, timeout=timeout) as res:
            data = json.load(res)
        return [m.get("name", "") for m in data.get("models", []) if m.get("name")]
    except Exception:
        return []


def ollama_running_models(timeout=1.2):
    try:
        req = urllib.request.Request(OLLAMA_BASE + "/api/ps")
        with _local_opener().open(req, timeout=timeout) as res:
            data = json.load(res)
        return data.get("models", [])
    except Exception:
        return []


def pick_best_ollama_model(models):
    if not models:
        return ""
    lower_map = {m.lower(): m for m in models}
    for pref in MODEL_PREFERENCE:
        if pref in lower_map:
            return lower_map[pref]
        for low, orig in lower_map.items():
            if low.startswith(pref.split(":")[0] + ":") and pref.split(":")[1] in low if ":" in pref else low.startswith(pref):
                return orig
    # Prefer non-embedding models
    for m in models:
        if "embed" not in m.lower():
            return m
    return models[0]


def warm_ollama_async(model_name, keep_alive="45m"):
    """Load the model into GPU VRAM in background so first-clause latency stays ~0.2s."""
    if not model_name:
        return

    def _run():
        try:
            body = json.dumps({
                "model": model_name,
                "messages": [],
                "keep_alive": keep_alive,
            }).encode()
            req = urllib.request.Request(
                OLLAMA_BASE + "/api/chat",
                data=body,
                headers={"Content-Type": "application/json"},
            )
            with _local_opener().open(req, timeout=60) as res:
                res.read()
            logging.info("Pre-warmed Ollama model %s with keep_alive=%s", model_name, keep_alive)
        except Exception as exc:
            logging.warning("Ollama pre-warm skipped for %s: %s", model_name, exc)

    threading.Thread(target=_run, daemon=True, name="ollama-warmup").start()


def _load_dotenv_file(root):
    values = {}
    for candidate in (root / "data" / ".env", root / ".env"):
        if not candidate.exists():
            continue
        try:
            for line in candidate.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                values[k.strip()] = v.strip().strip('"').strip("'")
        except OSError:
            pass
    return values


def _provider_is_usable(p, ollama_models):
    if not p or p.get("id") == "demo":
        return False
    base = (p.get("base_url") or "").lower()
    if "127.0.0.1:11434" in base or "localhost:11434" in base:
        return bool(ollama_models) and (not p.get("model") or p["model"] in ollama_models)
    if "127.0.0.1" in base or "localhost" in base:
        return True
    return bool((p.get("key") or "").strip())


def auto_connect(store, root=None, warm=True):
    """Silently connect best available local Ollama / API key + Edge Neural TTS + Local STT."""
    root = Path(root) if root else Path(__file__).resolve().parent.parent
    settings = store.settings()
    changed = False

    # 1. Upgrade TTS to Microsoft Edge Neural automatically when edge-tts is available.
    caps = speech.capabilities()
    if caps.get("edge") and settings.get("tts") == "browser":
        settings["tts"] = "edge"
        changed = True

    # 2. Upgrade STT to local faster-whisper automatically (cross-browser Firefox/Chrome/Edge).
    if caps.get("local_stt") and settings.get("stt") == "browser":
        settings["stt"] = "local"
        changed = True

    # 3. Default to hands-free phone mode + natural 1.45s anti-cutoff pause + blind captions.
    if "phoneInitialized" not in settings:
        settings["hands"] = True
        settings["pause"] = 1.45
        settings["captions"] = "Blind listening"
        settings["autoplay"] = True
        settings["temperature"] = 0.85
        settings["phoneInitialized"] = True
        changed = True

    # 4. Probe local Ollama and existing providers.
    ollama_models = probe_ollama()
    best_ollama = pick_best_ollama_model(ollama_models)

    if ollama_models and best_ollama:
        existing_ollama = next((p for p in store.all("providers") if p["id"] == OLLAMA_PROVIDER_ID), None)
        chosen_model = (existing_ollama["model"] if existing_ollama and existing_ollama.get("model") in ollama_models
                        else best_ollama)
        ollama_profile = {
            "id": OLLAMA_PROVIDER_ID,
            "name": "Ollama (Local GPU)",
            "protocol": "openai-chat",
            "base_url": OLLAMA_BASE + "/v1",
            "model": chosen_model,
            "key": "",
            "headers": {},
        }
        store.put("providers", ollama_profile)

    # Check if current active provider is already usable.
    current_provider = None
    try:
        current_provider = store.get("providers", settings.get("provider", "demo"))
    except ValueError:
        current_provider = None

    if not _provider_is_usable(current_provider, ollama_models):
        # Priority A: Local Ollama (zero-key, zero-latency GPU)
        if ollama_models and best_ollama:
            settings["provider"] = OLLAMA_PROVIDER_ID
            settings["model"] = best_ollama
            settings["coach"] = ""
            settings["coachModel"] = ""
            changed = True
        else:
            # Priority B: Existing saved DB provider with a valid key
            saved_usable = next(
                (p for p in store.all("providers") if _provider_is_usable(p, ollama_models)),
                None,
            )
            if saved_usable:
                settings["provider"] = saved_usable["id"]
                settings["model"] = saved_usable["model"]
                changed = True
            else:
                # Priority C: .env / OS environment variables
                dotenv = _load_dotenv_file(root)
                for env_var, pid, name, proto, base_url, default_model in ENV_PROVIDERS:
                    key = os.environ.get(env_var) or dotenv.get(env_var)
                    if key and key.strip():
                        p = {
                            "id": pid,
                            "name": name,
                            "protocol": proto,
                            "base_url": base_url,
                            "model": default_model,
                            "key": key.strip(),
                            "headers": {},
                        }
                        store.put("providers", p)
                        settings["provider"] = pid
                        settings["model"] = default_model
                        changed = True
                        break

    if changed:
        store.put("settings", dict(settings, id="main"))

    if warm:
        if settings.get("provider") == OLLAMA_PROVIDER_ID and settings.get("model"):
            warm_ollama_async(settings["model"])
        if caps.get("local_stt"):
            stt_local.warmup_async()
        if caps.get("edge"):
            speech.prewarm_greetings_async(settings)

    return line_status(store, ollama_models)


def line_status(store, ollama_models=None):
    settings = store.settings()
    try:
        p = store.get("providers", settings.get("provider", "demo"))
    except ValueError:
        p = {"id": "demo", "name": "Demo", "protocol": "demo", "model": "offline", "base_url": "", "key": ""}
    if ollama_models is None:
        ollama_models = probe_ollama(timeout=0.8) if p.get("id") == OLLAMA_PROVIDER_ID else []
    caps = speech.capabilities()
    ready = p.get("id") != "demo" and (
        bool((p.get("key") or "").strip())
        or "127.0.0.1" in (p.get("base_url") or "")
        or "localhost" in (p.get("base_url") or "")
    )
    gpu_loaded = []
    if p.get("id") == OLLAMA_PROVIDER_ID:
        gpu_loaded = [
            {
                "name": m.get("name", ""),
                "size_vram": m.get("size_vram", 0),
                "size": m.get("size", 0),
            }
            for m in ollama_running_models(timeout=0.6)
        ]
    return {
        "ready": ready,
        "providerId": p.get("id", "demo"),
        "providerName": p.get("name", "Offline Demo"),
        "model": settings.get("model") or p.get("model", ""),
        "ttsEngine": "Edge Neural" if settings.get("tts") == "edge" and caps.get("edge") else settings.get("tts", "browser"),
        "sttEngine": "Local Whisper" if settings.get("stt") == "local" and caps.get("local_stt") else settings.get("stt", "browser"),
        "ollamaModels": ollama_models,
        "gpuLoaded": gpu_loaded,
        "whisper": stt_local.status(),
        "label": (
            f"线路已就绪 · {settings.get('model') or p.get('model')} + 神经语音"
            if ready else "演示模式 · 等待连接模型"
        ),
    }

"""VocaFlow 2.0 tests: phone contacts, custom calls, auto-connect, PWA relative paths, review schema, local STT."""
import io
import json
import re
import struct
import wave
from pathlib import Path

import pytest

from vocaflow import autoconfig, speech, stt_local

ROOT = Path(__file__).resolve().parents[1]


def make_silence_wav(duration_sec=0.5, sample_rate=16000):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack("<" + "h" * int(duration_sec * sample_rate), *([0] * int(duration_sec * sample_rate))))
    return buf.getvalue()


def test_contacts_and_quick_calls(client):
    boot = client("bootstrap")
    assert len(boot["contacts"]) == 4
    assert len(boot["quickScenarios"]) >= 4
    assert "lineStatus" in boot
    assert "voices" in boot

    for cid in ("maya", "liam", "miller", "hannah", "customs", "housing", "lab_smalltalk", "cafe_return"):
        created = client("calls/start", {"contactId": cid})
        assert created["session"]["contactId"] == cid
        assert created["session"]["voice"].endswith("Neural")
        assert created["opening"]["role"] == "assistant"
        assert created["opening"]["text"]


@pytest.mark.parametrize("asset,mime", [
    ("/", "text/html"),
    ("/manifest.webmanifest", "application/manifest+json"),
    ("/sw.js", "text/javascript"),
    ("/static/styles.css", "text/css"),
    ("/static/app.js", "text/javascript"),
    ("/static/voice.js", "text/javascript"),
    ("/static/cloud.js", "text/javascript"),
    ("/static/contacts.js", "text/javascript"),
    ("/static/icon.svg", "image/svg+xml"),
    ("/static/icon-192.png", "image/png"),
    ("/static/icon-512.png", "image/png"),
])
def test_pwa_and_static_assets_served(client, asset, mime):
    with client.open(asset) as res:
        assert res.status == 200
        assert res.headers.get_content_type() == mime
        assert len(res.read()) > 0


def test_github_pages_subpath_safe_relative_paths():
    """Ensure no root-anchored /static/ or /api/ URLs break GitHub Pages /VocaFlow/ subpath hosting."""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert 'href="./static/styles.css"' in html
    assert 'src="./static/app.js"' in html
    assert 'href="./manifest.webmanifest"' in html
    assert 'href="/static/' not in html and 'src="/static/' not in html

    manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert manifest["start_url"] == "./"
    assert manifest["scope"] == "./"
    assert manifest["display"] == "standalone"
    for icon in manifest["icons"]:
        assert icon["src"].startswith("./static/")

    for js_file in ("static/app.js", "static/voice.js", "static/cloud.js", "sw.js"):
        src = (ROOT / js_file).read_text(encoding="utf-8")
        assert not re.search(r"""['"]/static/""", src), f"Root-anchored /static/ found in {js_file}"
        assert not re.search(r"""fetch\(\s*['"]/api/""", src), f"Root-anchored /api/ fetch found in {js_file}"


def test_custom_call_and_rich_review(client):
    created = client("calls/custom", {"idea": "跟海外房东商量半年短租押金"})
    sid = created["session"]["id"]
    assert created["opening"]["text"]

    # Send a turn via SSE stream
    with client.open("/api/chat/stream", {"session": sid, "text": "I want to rent for six months."}) as res:
        frames = [json.loads(line[6:]) for line in res if line.startswith(b"data: ")]
    assert frames[-1]["done"]["text"]

    # Mid-call rescue hints include rich bilingual cards + items
    hint = client("coach/hint", {"session": sid})
    assert len(hint["cards"]) >= 2
    assert hint["cards"][0]["english"]
    assert len(hint["items"]) >= 2

    # Post-call VocaAI review includes 4 scores, summary, upgrades, expressions
    rev = client("coach/review", {"session": sid})
    assert set(rev["scores"].keys()) == {"nativeness", "fluency", "range", "flow"}
    assert all(40 <= v <= 100 for v in rev["scores"].values())
    assert rev["summary"]
    assert rev["turns"] == 1 and rev["words"] == 7
    assert isinstance(rev["expressions"], list) and rev["expressions"]


def test_autoconnect_with_mock_ollama(tmp_path, monkeypatch):
    from vocaflow.storage import Store

    store = Store(tmp_path / "auto.db")
    monkeypatch.setattr(autoconfig, "probe_ollama", lambda timeout=1.5: ["llama3.1:8b", "nomic-embed-text"])
    monkeypatch.setattr(autoconfig, "ollama_running_models", lambda timeout=0.6: [{"name": "llama3.1:8b", "size_vram": 5_000_000_000}])
    monkeypatch.setattr(autoconfig, "warm_ollama_async", lambda model, keep_alive="45m": None)

    ls = autoconfig.auto_connect(store, tmp_path, warm=False)
    assert ls["ready"] is True
    assert ls["providerId"] == autoconfig.OLLAMA_PROVIDER_ID
    assert ls["model"] == "llama3.1:8b"
    s = store.settings()
    assert s["provider"] == autoconfig.OLLAMA_PROVIDER_ID
    assert s["hands"] is True
    assert s["pause"] == 1.45
    if speech.capabilities()["edge"]:
        assert s["tts"] == "edge"
    if speech.capabilities()["local_stt"]:
        assert s["stt"] == "local"


def test_local_stt_silence_does_not_hallucinate(client):
    if not stt_local.available():
        pytest.skip("faster-whisper not installed")
    client("settings", {"stt": "local"})
    wav = make_silence_wav(0.6)
    with client.open("/api/transcribe", wav, "audio/wav") as res:
        data = json.load(res)
    assert data["text"] == ""

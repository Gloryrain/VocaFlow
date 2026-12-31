import json

import pytest

from vocaflow.proxy import proxy_for


@pytest.mark.parametrize("protocol,path,list_path", [
    ("openai-chat", "/chat/completions", "/models"),
    ("openai-responses", "/responses", "/models"),
    ("anthropic", "/v1/messages", "/v1/models"),
    ("gemini", "/v1beta/models/arbitrary-id:streamGenerateContent?alt=sse", "/v1beta/models"),
])
def test_protocol(client, upstream, protocol, path, list_path):
    p = dict(name="Mock", protocol=protocol, base_url=upstream.url, key="placeholder",
             model="arbitrary-id", headers={"X-Test": "custom"})
    assert client("providers/models", p)["models"] == ["arbitrary-id"]
    assert upstream.calls[-1][0] == list_path
    test = client("providers/test", p)
    assert test["preview"] == "Hello world!" and test["ms"] >= 0
    assert upstream.calls[-1][0] == path.replace("streamGenerateContent?alt=sse", "generateContent")
    public = client("providers", p)
    assert public["hasKey"] and public["hasHeaders"]
    assert "placeholder" not in json.dumps(client("bootstrap"))
    client("settings", dict(provider=public["id"], model=p["model"], feedback=False))
    session = client("sessions", {"title": "Practice"})
    with client.open("/api/chat/stream", dict(session=session["id"], text="Hello")) as res:
        frames = (json.loads(line[6:]) for line in res if line.startswith(b"data: "))
        assert next(frames)["user"]["text"] == "Hello"
        assert next(frames) == {"delta": "Hello "}
        upstream.gate.set()
        assert next(frames) == {"delta": "world!"}
        assert next(frames)["done"]["text"] == "Hello world!"
    assert upstream.released
    actual, headers, body = upstream.calls[-1]
    assert actual == path and headers["X-Test"] == "custom"
    if protocol == "anthropic":
        assert headers["x-api-key"] == "placeholder" and headers["anthropic-version"] == "2023-06-01"
        assert body["messages"][0]["role"] == "user"
    elif protocol == "gemini":
        assert headers["x-goog-api-key"] == "placeholder"
        assert body["contents"][0]["parts"][0]["text"] == "Hello"
    else:
        assert headers["Authorization"] == "Bearer placeholder"
        assert body["stream"] is True and body["model"] == "arbitrary-id"
        assert ("instructions" in body) == (protocol == "openai-responses")


@pytest.mark.parametrize("host", ["127.0.0.1", "[::1]", "localhost", "10.0.0.1", "192.168.0.2", "172.30.0.3"])
def test_bypass(host):
    assert not proxy_for("http://" + host, {"proxy": "custom", "proxyUrl": "http://proxy.example"})


def test_proxy(monkeypatch):
    monkeypatch.setattr("vocaflow.proxy.request.getproxies_environment", lambda: {"https": "proxy.example:8080"})
    url = "https://example.com"
    assert proxy_for(url, {}) == "http://proxy.example:8080"
    assert not proxy_for(url, {"proxy": "direct"})
    assert proxy_for(url, {"proxy": "custom", "proxyUrl": "http://custom.example"}) == "http://custom.example"
    monkeypatch.setattr("vocaflow.proxy.request.getproxies_environment", lambda: {})
    monkeypatch.setattr("vocaflow.proxy.system_proxy", lambda scheme: "system.example")
    assert proxy_for(url, {}) == "http://system.example"


def test_audio(client, upstream):
    p = client("providers", dict(name="Audio", protocol="openai-chat", base_url=upstream.url + "/v1",
                                 model="local"))
    client("settings", dict(tts="api", stt="api", sttProvider=p["id"], ttsProvider=p["id"]))
    with client.open("/api/transcribe", b"sound-data", "audio/webm") as res:
        assert json.load(res)["text"] == "Testing"
    path, headers, raw = upstream.calls[-1]
    assert path == "/v1/audio/transcriptions"
    assert "multipart/form-data" in headers["Content-Type"] and b"sound-data" in raw and b"whisper-1" in raw
    with client.open("/api/speech", {"text": "Hello"}) as res:
        assert res.read() == b"mp3" and res.headers["Content-Type"] == "audio/mpeg"
    assert upstream.calls[-1][0] == "/v1/audio/speech"
    assert json.loads(upstream.calls[-1][2])["voice"] == "nova"

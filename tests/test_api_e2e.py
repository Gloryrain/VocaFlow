import json
import urllib.error

import pytest


@pytest.mark.parametrize("asset,mime", [("/", "text/html"), ("/static/styles.css", "text/css"),
                                        ("/static/app.js", "text/javascript"), ("/static/voice.js", "text/javascript")])
def test_static(client, asset, mime):
    with client.open(asset) as res:
        assert res.status == 200 and res.headers.get_content_type() == mime and res.read()


def test_practice(client):
    bootstrap = client("bootstrap")
    assert len(bootstrap["scenarios"]) >= 10
    assert all(len(s["goals"]) == 3 for s in bootstrap["scenarios"])
    assert bootstrap["providers"][0]["id"] == "demo"
    assert "edge" in client("capabilities")
    scene = client("scenarios", dict(title="Train ride", ai="Conductor", user="Passenger", goals=["Ask"]))
    assert scene in client("bootstrap")["scenarios"]
    sid = client("sessions", dict(title="Test", mode="Free talk"))["id"]
    d = dict(session=sid, text="I go there yesterday")
    with client.open("/api/chat/stream", d) as res:
        assert res.headers.get_content_type() == "text/event-stream"
        frames = [json.loads(line[6:]) for line in res if line.startswith(b"data: ")]
    assert frames[-1]["done"]["text"] == "".join(e.get("delta", "") for e in frames)
    turn = client("coach/turn", dict(d, message=frames[0]["user"]["id"]))
    assert turn["fix"] == "I went there yesterday"
    assert client("sessions/"+sid)[1]["feedback"] == turn
    assert len(client("coach/hint", d)["items"]) == 3
    assert len(client("coach/express", dict(d, text="咖啡"))["items"]) == 2
    review = client("coach/review", d)
    assert review["turns"] == 1 and review["words"] == 4
    assert client("coach/translate", d)["text"]
    assert client("coach/lookup", d)["text"]
    v = client("vocab", dict(text="get by", context="I can get by."))
    assert client("bootstrap")["vocab"] == [v]
    client("delete", dict(kind="vocab", id=v["id"]))
    client("sessions", dict(id=sid, title="Renamed"))
    assert client("bootstrap")["sessions"][0]["title"] == "Renamed"
    client("delete", dict(kind="sessions", id=sid))
    assert not client("sessions/"+sid)


def test_origin_and_static_allowlist(client):
    with pytest.raises(urllib.error.HTTPError) as exc:
        client.open("/api/sessions", {}, Origin="https://example.com")
    assert exc.value.code == 403
    for path in ["/data/vocaflow.db", "/static/../server.py", "/.git/config"]:
        with pytest.raises(urllib.error.HTTPError) as exc:
            client.open(path)
        assert exc.value.code == 404

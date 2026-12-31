import pytest
from vocaflow.storage import Store


def test_profiles(tmp_path):
    path = tmp_path / "storage.db"
    store = Store(path)
    p = store.put("providers", store.profile(dict(key="private", name="Provider", headers={"A":"value"},
                                                   base_url="https://example.org", model="test")))
    public = store.public(p)
    assert "key" not in public and "headers" not in public
    assert public["hasKey"] and public["hasHeaders"]
    assert Store(path).profile(public)["key"] == "private"
    assert store.profile(dict(public, key="new"))["key"] == "new"
    with pytest.raises(ValueError):
        store.profile(dict(public, base_url="http://another.example"))
    store.delete("providers", p["id"])
    assert not store.all("providers")


def test_local_history(tmp_path):
    store = Store(tmp_path / "storage.db")
    assert store.settings()["proxy"] == "auto"
    item = store.put("sessions", {"title":"Sample"})
    sid = item["id"]
    msg = store.add(sid, "user", "I agree.")
    store.feedback(msg["id"], {"natural": True})
    assert store.messages(sid)[0]["feedback"]["natural"]
    store.put("sessions", dict(item, title="New"))
    assert store.get("sessions", sid)["title"] == "New"
    store.delete("sessions", sid)
    assert not store.messages(sid)
    for kind in ["scenarios", "vocab"]:
        entry = store.put(kind, dict(title="Custom", text="a phrase"))
        assert store.get(kind, entry["id"]) == entry
        store.put(kind, dict(entry, text="edited"))
        assert store.all(kind)[0]["text"] == "edited"
        store.delete(kind, entry["id"])
        assert not store.all(kind)

import time

import pytest

from src.analyst.openrouter import _validate
from src.data import reddit


def test_validate_requires_pump_and_selloff():
    base = {"tldr": "t", "bull": ["b"], "bear": ["r"]}
    assert _validate(base) is None
    ok = _validate({**base, "pump": "p", "selloff": "s", "crowd": " "})
    assert ok == {"tldr": "t", "bull": ["b"], "bear": ["r"], "pump": "p", "selloff": "s"}


@pytest.fixture
def no_cache(monkeypatch):
    monkeypatch.setattr(reddit._cache, "get", lambda *a: None)
    monkeypatch.setattr(reddit._cache, "put", lambda *a: None)


def test_arctic_keeps_whole_word_ticker_mentions(monkeypatch, no_cache):
    monkeypatch.setattr(reddit, "REDDIT_CLIENT_ID", "")
    rows = [
        {"id": "1", "title": "$ON calls printing", "selftext": "", "score": 5, "created_utc": 1796000000, "permalink": "/r/x/1"},
        {"id": "2", "title": "carry on holding", "selftext": "", "score": 99, "created_utc": 1796000000},
        {"id": "3", "body": "ON looks weak here", "score": 2, "created_utc": 1796000000},
    ]
    monkeypatch.setattr(reddit, "_arctic_search", lambda kind, *a: [r for r in rows if ("body" in r) == (kind == "comments")])
    out = reddit.fetch("on")
    assert [i["text"].split()[0] for i in out["items"]] == ["$ON", "ON"]
    assert out["via"] == "arctic shift" and out["failed"] == []


def test_official_api_posts_plus_top_comments(monkeypatch, no_cache):
    monkeypatch.setattr(reddit, "REDDIT_CLIENT_ID", "id")
    monkeypatch.setattr(reddit, "REDDIT_CLIENT_SECRET", "secret")
    now = time.time()
    post = {"id": "p1", "subreddit": "wallstreetbets", "title": "GME earnings play", "selftext": "", "score": 40,
            "created_utc": now, "permalink": "/r/wsb/p1", "num_comments": 9}
    other = {**post, "id": "p2", "title": "unrelated", "score": 500}
    comment = {"kind": "t1", "data": {"body": "IV is too high", "score": 12, "created_utc": now, "permalink": "/r/wsb/p1/c"}}

    def api(path, params):
        if path.endswith("/search"):
            return {"data": {"children": [{"data": post}, {"data": other}]}}
        return [{}, {"data": {"children": [comment]}}]

    monkeypatch.setattr(reddit, "_api", api)
    out = reddit.fetch("GME")
    assert [(i["kind"], i["score"]) for i in out["items"]] == [("post", 40), ("comment", 12)]
    assert out["via"] == "reddit api"


def test_official_api_failure_falls_back_to_arctic(monkeypatch, no_cache):
    monkeypatch.setattr(reddit, "REDDIT_CLIENT_ID", "id")
    monkeypatch.setattr(reddit, "REDDIT_CLIENT_SECRET", "secret")
    monkeypatch.setattr(reddit, "_api", lambda *a: (_ for _ in ()).throw(RuntimeError("403")))
    monkeypatch.setattr(reddit, "_arctic_search", lambda *a: [])
    out = reddit.fetch("GME")
    assert out["via"] == "arctic shift" and out["failed"] == ["reddit api: 403"]

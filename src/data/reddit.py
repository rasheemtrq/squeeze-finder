"""Recent Reddit chatter about a ticker.

Primary: the official Reddit API (free "script" app, application-only OAuth) when
REDDIT_CLIENT_ID/SECRET are set: one search across the trading subs, plus the top comments
of the busiest threads. Fallback: Arctic Shift (free, keyless Reddit archive), whose search
is best-effort (422 "Timeout" on heavy queries, per-IP quota). Failures are reported, never
filled in.
"""
from __future__ import annotations

import re
import time
from datetime import datetime, timezone

import httpx

from src.config import REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_USER_AGENT
from src.data import _cache

SUBS = ("wallstreetbets", "stocks", "options", "shortsqueeze", "pennystocks")
LOOKBACK_DAYS = 5
TTL = 3600
TOP_N = 15
THREADS_FOR_COMMENTS = 3

_HEADERS = {"User-Agent": REDDIT_USER_AGENT}
_token = {"value": "", "exp": 0.0}


def _item(sub: str, kind: str, score: int, created: float, text: str, permalink: str | None) -> dict:
    return {
        "sub": sub,
        "kind": kind,
        "score": score or 0,
        "date": datetime.fromtimestamp(created, timezone.utc).date().isoformat(),
        "text": text.strip()[:400],
        "url": f"https://www.reddit.com{permalink}" if permalink else None,
    }


# --- official API -----------------------------------------------------------------------

def _api(path: str, params: dict) -> dict | list:
    if time.time() > _token["exp"]:
        r = httpx.post(
            "https://www.reddit.com/api/v1/access_token",
            data={"grant_type": "client_credentials"},
            auth=(REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET),
            headers=_HEADERS,
            timeout=15,
        )
        r.raise_for_status()
        d = r.json()
        _token.update(value=d["access_token"], exp=time.time() + d["expires_in"] - 60)
    r = httpx.get(
        f"https://oauth.reddit.com{path}",
        params={**params, "raw_json": 1},
        headers={**_HEADERS, "Authorization": f"Bearer {_token['value']}"},
        timeout=15,
    )
    r.raise_for_status()
    return r.json()


def _official(ticker: str, mention: re.Pattern) -> list[dict]:
    listing = _api(f"/r/{'+'.join(SUBS)}/search", {
        "q": ticker, "restrict_sr": 1, "sort": "new", "t": "week", "limit": 100,
    })
    cutoff = time.time() - LOOKBACK_DAYS * 86400
    posts = [
        c["data"] for c in listing["data"]["children"]
        if c["data"]["created_utc"] >= cutoff and mention.search(f"{c['data']['title']}\n{c['data'].get('selftext', '')}")
    ]
    items = [
        _item(p["subreddit"].lower(), "post", p["score"], p["created_utc"], f"{p['title']}\n{p.get('selftext', '')}", p["permalink"])
        for p in posts
    ]
    # the busiest threads' top replies carry most of the actual argument
    for p in sorted(posts, key=lambda p: -p["num_comments"])[:THREADS_FOR_COMMENTS]:
        thread = _api(f"/comments/{p['id']}", {"sort": "top", "limit": 20, "depth": 1})
        items += [
            _item(p["subreddit"].lower(), "comment", c["data"]["score"], c["data"]["created_utc"], c["data"]["body"], c["data"]["permalink"])
            for c in thread[1]["data"]["children"]
            if c["kind"] == "t1" and c["data"].get("body") not in (None, "[removed]", "[deleted]")
        ]
    return items


# --- Arctic Shift fallback --------------------------------------------------------------

ARCTIC = "https://arctic-shift.photon-reddit.com/api/{kind}/search"
ARCTIC_QUERIES = (  # (kind, subreddit), most useful first
    ("posts", "wallstreetbets"),
    ("comments", "wallstreetbets"),
    ("posts", "stocks"),
    ("comments", "stocks"),
    ("comments", "shortsqueeze"),
    ("comments", "options"),
)
ARCTIC_BUDGET_S = 30


def _arctic_search(kind: str, sub: str, ticker: str, after: int) -> list[dict]:
    field = "body" if kind == "comments" else "query"
    r = httpx.get(
        ARCTIC.format(kind=kind),
        params={"subreddit": sub, field: ticker, "after": after, "limit": 50, "sort": "desc"},
        headers=_HEADERS,
        timeout=15,
    )
    d = r.json()
    if r.status_code != 200 or d.get("error"):
        raise RuntimeError(d.get("error") or f"http {r.status_code}")
    return d.get("data") or []


def _arctic(ticker: str, mention: re.Pattern) -> tuple[list[dict], list[str]]:
    after = int(time.time()) - LOOKBACK_DAYS * 86400
    start = time.monotonic()
    items, failed = [], []
    for kind, sub in ARCTIC_QUERIES:
        if time.monotonic() - start > ARCTIC_BUDGET_S:
            failed.append(f"r/{sub} {kind}: skipped (time budget)")
            continue
        try:
            rows = _arctic_search(kind, sub, ticker, after)
        except Exception as e:
            failed.append(f"r/{sub} {kind}: {e}")
            continue
        for x in rows:
            text = f"{x.get('title', '')}\n{x.get('selftext', '')}" if kind == "posts" else x.get("body", "")
            if mention.search(text) and text.strip() not in ("[removed]", "[deleted]"):
                items.append(_item(sub, kind[:-1], x.get("score"), x["created_utc"], text, x.get("permalink")))
    return items, failed


def fetch(ticker: str) -> dict:
    """{"items": [{sub, kind, score, date, text, url}], "failed": [...], "via": ...}, top by upvotes."""
    ticker = ticker.upper()
    cached = _cache.get("reddit", ticker, TTL)
    if cached:
        return cached

    # case-sensitive whole-word match so "ON" or "IT" don't match ordinary words
    mention = re.compile(rf"(?<![A-Za-z0-9])\$?{re.escape(ticker)}(?![A-Za-z0-9])")
    items, failed, via = None, [], "reddit api"
    if REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET:
        try:
            items = _official(ticker, mention)
        except Exception as e:
            failed.append(f"reddit api: {e}")
    if items is None:
        via = "arctic shift"
        items, arctic_failed = _arctic(ticker, mention)
        failed += arctic_failed

    seen, unique = set(), []
    for i in sorted(items, key=lambda i: -i["score"]):
        if i["text"] not in seen:
            seen.add(i["text"])
            unique.append(i)
    out = {"items": unique[:TOP_N], "failed": failed, "via": via}
    if items or not failed:  # don't cache an outage
        _cache.put("reddit", ticker, out)
    return out

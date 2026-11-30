"""Recent Bluesky posts that cashtag a ticker, via the keyless public AppView search.

(public.api.bsky.app 403s the VPS; api.bsky.app answers.)
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

import httpx

from src.config import REDDIT_USER_AGENT
from src.data import _cache

URL = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts"
LOOKBACK_DAYS = 5
TTL = 3600
TOP_N = 12


def fetch(ticker: str) -> list[dict]:
    """Top cashtag posts by engagement: [{text, likes, reposts, date, url}]. Raises on failure."""
    ticker = ticker.upper()
    cached = _cache.get("bluesky", ticker, TTL)
    if cached is not None:
        return cached

    since = (datetime.now(timezone.utc) - timedelta(days=LOOKBACK_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    r = httpx.get(
        URL,
        params={"q": f"${ticker}", "sort": "top", "since": since, "limit": 50},
        headers={"User-Agent": REDDIT_USER_AGENT},
        timeout=15,
    )
    r.raise_for_status()
    cashtag = re.compile(rf"\${re.escape(ticker)}(?![A-Za-z0-9])", re.IGNORECASE)
    posts = [
        {
            "text": p["record"]["text"][:300],
            "likes": p.get("likeCount", 0),
            "reposts": p.get("repostCount", 0),
            "date": p["indexedAt"][:10],
            "url": f"https://bsky.app/profile/{p['author']['handle']}/post/{p['uri'].rsplit('/', 1)[-1]}",
        }
        for p in r.json().get("posts", [])
        if cashtag.search(p.get("record", {}).get("text", ""))
    ]
    out = sorted(posts, key=lambda p: -(p["likes"] + 2 * p["reposts"]))[:TOP_N]
    _cache.put("bluesky", ticker, out)
    return out

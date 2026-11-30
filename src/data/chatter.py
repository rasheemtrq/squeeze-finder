"""What forums and the news are saying about a ticker, gathered for the AI analyst.

Each source fails independently; failures are listed in `unavailable` so the analyst can
say what it could not see instead of guessing.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from src.data import bluesky, finnhub, reddit, stocktwits


def gather(ticker: str) -> dict:
    with ThreadPoolExecutor(4) as pool:
        jobs = {
            "reddit": pool.submit(reddit.fetch, ticker),
            "stocktwits": pool.submit(stocktwits.fetch, ticker),
            "bluesky_posts": pool.submit(bluesky.fetch, ticker),
            "news": pool.submit(finnhub.fetch_news, ticker),
        }
    out: dict = {"unavailable": []}
    for name, job in jobs.items():
        try:
            out[name] = job.result()
        except Exception as e:
            out[name] = None
            out["unavailable"].append(f"{name}: {e}")

    r = out.pop("reddit") or {"items": [], "failed": []}
    out["reddit_posts"] = r["items"]
    out["unavailable"] += [f"reddit {f}" for f in r["failed"]]
    st = out.pop("stocktwits") or {}
    out["stocktwits_messages"] = st.get("top_messages", [])
    return out


def sources(chatter: dict, n: int = 6) -> list[dict]:
    """Links the reader can open to check the thesis: top Reddit threads, then news."""
    links = [
        {"label": f"r/{p['sub']} · {p['text'].splitlines()[0][:90]}", "url": p["url"]}
        for p in chatter.get("reddit_posts", []) if p.get("url")
    ][: n // 2]
    links += [
        {"label": f"{a['source']} · {a['headline'][:90]}", "url": a["url"]}
        for a in chatter.get("news") or [] if a.get("url") and a.get("headline")
    ]
    return links[:n]

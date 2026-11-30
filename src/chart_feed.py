"""
Data behind the /chart workspace (TradingView Advanced Charts datafeed).

Bars come from Alpaca (SIP, 15 minutes delayed on the free plan), adjusted for
splits and dividends, regular session only. A ticker prefixed "SF:" is a
synthetic series whose close is that stock's 0-100 setup score
(signals.absolute), stamped on the same bars as the price series so the chart
indicator lines up at any resolution.
"""
from __future__ import annotations

import bisect
import time
from datetime import UTC, datetime, timedelta
from datetime import time as dtime
from zoneinfo import ZoneInfo

import numpy as np

from src.bot.alpaca import AlpacaClient
from src.data import _cache
from src.data.prices import DataUnavailable
from src.score import signals

NY = ZoneInfo("America/New_York")
# No hourly: Alpaca's hour bars start on the hour, the session at 9:30. The chart builds 1h/4h from 30m.
TIMEFRAMES = {"1": "1Min", "5": "5Min", "15": "15Min", "30": "30Min", "1D": "1Day"}
OPEN, CLOSE = dtime(9, 30), dtime(16, 0)
SCORE_PREFIX = "SF:"
SQUEEZE_RVOL, SQUEEZE_HIGH_DAYS = 2.0, 20
_memo: dict[str, tuple[float, list[dict]]] = {}


def _rows(symbol: str, resolution: str, to: datetime, countback: int) -> list[dict]:
    """Bars as {time (ms), date (NY), open, high, low, close, volume}, oldest first."""
    if resolution not in TIMEFRAMES:
        raise DataUnavailable(f"unsupported resolution {resolution}")
    daily = resolution == "1D"
    client, out = AlpacaClient(), []
    for _ in range(4):  # intraday rows include extended hours, dropped below: refill until enough
        want = countback if daily else (countback - len(out)) * 3 + 60
        raw = client.stock_bars(symbol, TIMEFRAMES[resolution], to, want)
        page = []
        for b in raw:
            t = datetime.fromisoformat(b["t"].replace("Z", "+00:00")).astimezone(NY)
            if daily:  # the library wants daily bars at 00:00 UTC of the trading day
                ms = int(datetime(t.year, t.month, t.day, tzinfo=UTC).timestamp() * 1000)
            elif OPEN <= t.time() < CLOSE:
                ms = int(t.timestamp() * 1000)
            else:
                continue
            page.append({"time": ms, "date": str(t.date()), "open": b["o"], "high": b["h"],
                         "low": b["l"], "close": b["c"], "volume": b["v"]})
        out = page + out
        if daily or len(out) >= countback or len(raw) < want:
            break
        to = datetime.fromisoformat(raw[0]["t"].replace("Z", "+00:00")) - timedelta(seconds=1)
    return out[-countback:]


def _daily(symbol: str) -> list[dict]:
    """~10 years of daily bars, memoised for 10 minutes."""
    hit = _memo.get(symbol)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    rows = _rows(symbol, "1D", datetime.now(UTC), 2772)
    _memo[symbol] = (time.time(), rows)
    return rows


def setups(symbol: str) -> list[dict]:
    """Per trading day: the setup score and its parts, plus the squeeze-watch
    trigger (close above the prior 20-day high on at least 2x average volume)."""
    spy = {b["date"]: b["close"] for b in _daily("SPY")}
    rows = [b for b in _daily(symbol) if b["date"] in spy]
    close = np.array([b["close"] for b in rows])
    high = np.array([b["high"] for b in rows])
    vol = np.array([b["volume"] for b in rows], dtype=float)
    bench = np.array([spy[b["date"]] for b in rows])
    out = []
    for i in range(signals.MIN_BARS - 1, len(rows)):
        lo = max(0, i - 251)
        s = signals.compute(close[lo:i + 1], vol[lo:i + 1], bench[lo:i + 1])
        if not s:
            continue
        avg_vol = vol[i - 50:i].mean()
        out.append({
            "date": rows[i]["date"], "time": rows[i]["time"], **signals.absolute(s),
            "mom_ret": float(np.exp(s["mom"]) - 1), "ret_1m": float(s["ret_1m"]), "rv": float(s["rv"]),
            "rvol": float(vol[i] / avg_vol) if avg_vol else None,
            "squeeze_watch": bool(
                avg_vol and vol[i] >= SQUEEZE_RVOL * avg_vol
                and close[i] > high[i - SQUEEZE_HIGH_DAYS:i].max()
            ),
        })
    return out


def bars(symbol: str, resolution: str, to: datetime, countback: int) -> list[dict]:
    if not symbol.startswith(SCORE_PREFIX):
        return _rows(symbol, resolution, to, countback)
    base = symbol[len(SCORE_PREFIX):]
    scored = setups(base)
    dates = [s["date"] for s in scored]
    out = []
    for b in _rows(base, resolution, to, countback):
        # daily: that day's score; intraday: the score known at the prior close
        i = (bisect.bisect_right if resolution == "1D" else bisect.bisect_left)(dates, b["date"]) - 1
        if i >= 0:
            v = round(scored[i]["signal"], 1)
            out.append({"time": b["time"], "open": v, "high": v, "low": v, "close": v, "volume": 0})
    return out


def _assets() -> list[dict]:
    cached = _cache.get("alpaca_assets", "us_equity", 86400)
    if cached:
        return cached
    assets = [
        {"symbol": a["symbol"].replace(".", "-"), "name": a["name"], "exchange": a["exchange"]}
        for a in AlpacaClient()._get("/v2/assets", {"status": "active", "asset_class": "us_equity"})
        if a.get("tradable") and a["exchange"] != "OTC"
    ]
    _cache.put("alpaca_assets", "us_equity", assets)
    return assets


def search(query: str, limit: int = 30) -> list[dict]:
    q = query.strip().upper()
    if not q:
        return []
    assets = _assets()
    hits = sorted((a for a in assets if a["symbol"].startswith(q)), key=lambda a: (len(a["symbol"]), a["symbol"]))
    if len(hits) < limit:
        hits += [a for a in assets if q in a["name"].upper() and not a["symbol"].startswith(q)]
    return hits[:limit]


def resolve(symbol: str) -> dict:
    base = symbol.removeprefix(SCORE_PREFIX)
    a = next((a for a in _assets() if a["symbol"] == base), None)
    if not a:
        raise DataUnavailable(f"unknown symbol {base}")
    return {**a, "symbol": symbol}

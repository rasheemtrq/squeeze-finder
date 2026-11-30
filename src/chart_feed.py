"""
Data behind the chart workspace (TradingView Advanced Charts datafeed).

Stocks: Alpaca SIP bars, the full consolidated tape, adjusted for splits and
dividends, regular session only with early closes taken from Alpaca's calendar.
SIP is 15 minutes delayed on the free plan, so the newest bars are brought up
to the minute from Alpaca's real-time IEX feed (see _with_live).
Crypto ("BASE-USD"): Coinbase Exchange public candles: 24/7, real time, real
volume. Alpaca's crypto bars cover only its own venue and are mostly empty.
Each series is kept in memory and topped up, so paging back, live polling and
the score series do not refetch what is already here.

Tickers prefixed "SF:" and "SFZ:" are synthetic series for the chart's own
indicators (see SYNTHETIC), stamped on the same bars as the price series so
they line up at any resolution.
"""
from __future__ import annotations

import bisect
import threading
import time
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from datetime import time as dtime
from functools import lru_cache
from zoneinfo import ZoneInfo

import httpx
import numpy as np

from src.bot.alpaca import AlpacaClient
from src.config import CRYPTO_UNIVERSE
from src.crypto.universe import to_yf
from src.data import _cache, liquid_universe
from src.data.prices import DataUnavailable
from src.score import signals

NY = ZoneInfo("America/New_York")
# No stock hourly: Alpaca's hour bars start on the hour, the session at 9:30. The chart builds 1h/4h from 30m.
STOCK_TF = {"1": "1Min", "5": "5Min", "15": "15Min", "30": "30Min", "1D": "1Day"}
COINBASE_TF = {"1": 60, "5": 300, "15": 900, "60": 3600, "1D": 86400}  # seconds; Coinbase has no 30m
COINBASE = "https://api.exchange.coinbase.com/products/{}/candles"
COINBASE_PAGE = 300  # candles per request
OPEN, CLOSE = dtime(9, 30), dtime(16, 0)
# Volume surges, the chart's bubbles. A "buy" surge is the kind that came before big gains:
# 2017-2026 on the ~530-stock universe, 2x+ volume on a 5%+ up day or a breakout to a new
# 20-day high above the 200-day average, in a top-30% momentum stock, beat SPY by 7-13% on
# average over the next 63 sessions and gained 25%+ three times as often as an ordinary day
# (17% vs 5%). Only about half beat SPY at all: the edge is the size of the winners.
SURGE_RVOL, HIGH_DAYS, TREND_DAYS, BIG_DAY = 2.0, 20, 200, 0.05
# What a day's score means, in the order the chart's palette uses. "falling" is a
# top-ranked name that dropped hard in the one month the momentum score skips: the
# same 20% move the options scan flags as "1m:".
STATES = ("leap", "falling", "neutral", "weak")
LEAP_MIN, WEAK_MAX, FALLING_1M = 70, 20, -0.20
# Synthetic series by ticker prefix: what each bar's close holds. The close is the one
# field the library carries over unchanged when it builds weekly or monthly bars.
SYNTHETIC = {
    "SF:": lambda day: round(day["signal"], 1),       # the 0-100 setup score (signals.absolute)
    "SFZ:": lambda day: STATES.index(day["state"]),   # that day's setup state
}
DAILY_HISTORY = 2772  # ~11 years: what the score series needs, fetched once per stock
REFRESH_S = 15        # a series' newest bars are refetched at most this often
SIP_DELAY = timedelta(minutes=17)  # the free plan's 15, plus slack: IEX covers what SIP has not published
TOP_UP = 60           # bars per refresh
MAX_SERIES = 300      # series kept in memory; the least recently refreshed is dropped first
_series: dict[tuple[str, str], dict] = {}
_locks: defaultdict[tuple[str, str], threading.Lock] = defaultdict(threading.Lock)
_setups: dict[str, tuple[tuple, list[dict]]] = {}


def is_crypto(symbol: str) -> bool:
    return symbol.endswith("-USD")


def _bar(t: datetime, daily: bool, o: float, h: float, low: float, c: float, v: float) -> dict:
    """`t` in the market's own timezone. The library wants daily bars at 00:00 UTC of the trading day."""
    ms = int((datetime(t.year, t.month, t.day, tzinfo=UTC) if daily else t).timestamp() * 1000)
    return {"time": ms, "date": str(t.date()), "open": o, "high": h, "low": low, "close": c, "volume": v}


@lru_cache(maxsize=2)
def _early_closes(today: str) -> dict[str, dtime]:
    """Trading days that close before 16:00 New York (keyed on today's date so it refreshes daily)."""
    days = AlpacaClient()._get("/v2/calendar", {"start": "2016-01-01", "end": str(date.fromisoformat(today) + timedelta(days=30))})
    return {d["date"]: dtime.fromisoformat(d["close"]) for d in days if d["close"] != "16:00"}


def _stock_page(symbol: str, resolution: str, end: datetime, want: int) -> list[dict]:
    """Up to `want` regular-session bars ending at `end`, oldest first."""
    daily, client, out = resolution == "1D", AlpacaClient(), []
    early = {} if daily else _early_closes(str(date.today()))
    for _ in range(4):  # intraday rows include extended hours, dropped below: refill until enough
        ask = want if daily else (want - len(out)) * 3 + 60
        raw = client.recent_bars(symbol, STOCK_TF[resolution], end, ask)
        page = []
        for b in raw:
            t = datetime.fromisoformat(b["t"].replace("Z", "+00:00")).astimezone(NY)
            if daily or OPEN <= t.time() < early.get(str(t.date()), CLOSE):
                page.append(_bar(t, daily, b["o"], b["h"], b["l"], b["c"], b["v"]))
        out = page + out
        if daily or len(out) >= want or len(raw) < ask:
            break
        end = datetime.fromisoformat(raw[0]["t"].replace("Z", "+00:00")) - timedelta(seconds=1)
    return out[-want:]


def _with_live(symbol: str, resolution: str, rows: list[dict], now: datetime) -> list[dict]:
    """Bring a stock's newest bars up to the minute with real-time IEX minute bars.
    IEX is one exchange: its prices are real trades, its volume a small share of the
    tape. So a bar SIP already has keeps SIP's open and volume and only takes the
    newer close and any wider high/low; a bar SIP has not published yet is IEX-only
    (marked `live`, volume partial) until the next refresh replaces it."""
    ny = now.astimezone(NY)
    day, close = str(ny.date()), _early_closes(str(date.today())).get(str(ny.date()), CLOSE)
    if ny.weekday() >= 5 or not OPEN <= ny.time() < (datetime.combine(ny.date(), close) + SIP_DELAY).time():
        return rows
    daily = resolution == "1D"
    rows = list(rows)
    for b in AlpacaClient().recent_bars(symbol, "1Min", now, 40, feed="iex"):
        t = datetime.fromisoformat(b["t"].replace("Z", "+00:00")).astimezone(NY)
        if t < now - SIP_DELAY or str(t.date()) != day or not OPEN <= t.time() < close:
            continue
        start = t if daily else t.replace(minute=t.minute - t.minute % int(resolution))  # the bar this minute falls in
        bar = _bar(start, daily, b["o"], b["h"], b["l"], b["c"], b["v"])
        last = rows[-1] if rows else None
        if last and last["time"] == bar["time"]:
            rows[-1] = {**last, "high": max(last["high"], bar["high"]), "low": min(last["low"], bar["low"]),
                        "close": bar["close"], "volume": last["volume"] + (bar["volume"] if last.get("live") else 0)}
        elif not last or bar["time"] > last["time"]:
            rows.append({**bar, "live": True})
    return rows


def _crypto_page(symbol: str, resolution: str, end: datetime, want: int) -> list[dict]:
    """Up to `want` candles ending at `end`, oldest first. Candles with no trades do not exist."""
    step, out, end_s = COINBASE_TF[resolution], [], int(end.timestamp())
    while len(out) < want:
        r = httpx.get(
            COINBASE.format(symbol), timeout=20, headers={"User-Agent": "chart-feed"},
            params={"granularity": step, "start": end_s - (COINBASE_PAGE - 1) * step, "end": end_s},
        )
        if r.status_code in (400, 404):
            raise DataUnavailable(f"no Coinbase market for {symbol}")
        r.raise_for_status()
        page = r.json()  # newest first: [time, low, high, open, close, volume]
        if not page:
            break
        out = [
            _bar(datetime.fromtimestamp(t, UTC), resolution == "1D", o, h, low, c, v)
            for t, low, h, o, c, v in reversed(page)
        ] + out
        end_s = page[-1][0] - 1
    return out[-want:]


def _rows(symbol: str, resolution: str, to: datetime, countback: int) -> list[dict]:
    """The `countback` bars up to `to` as {time (ms), date, open, high, low, close, volume},
    oldest first. Dates are New York trading days for stocks, UTC days for crypto."""
    crypto = is_crypto(symbol)
    if resolution not in (COINBASE_TF if crypto else STOCK_TF):
        raise DataUnavailable(f"unsupported resolution {resolution}")
    page, key = (_crypto_page if crypto else _stock_page), (symbol, resolution)

    def newest(want: int) -> list[dict]:
        now = datetime.now(UTC)
        rows = page(symbol, resolution, now, want)
        return rows if crypto else _with_live(symbol, resolution, rows, now)

    with _locks[key]:
        now, s = time.time(), _series.get(key)
        if s is None:
            if len(_series) >= MAX_SERIES:
                del _series[min(_series, key=lambda k: _series[k]["at"])]
            first = DAILY_HISTORY if resolution == "1D" and not crypto else max(countback, 2 * COINBASE_PAGE)
            s = _series[key] = {"rows": newest(first), "at": now, "complete": False}
        elif now - s["at"] > REFRESH_S:
            fresh, rows = newest(TOP_UP), s["rows"]
            if fresh and rows and fresh[0]["time"] <= rows[-1]["time"]:  # overlaps what we hold: splice it on
                del rows[bisect.bisect_left(rows, fresh[0]["time"], key=lambda b: b["time"]):]
                rows += fresh
            elif fresh:  # fell more than a top-up behind: start over from the newest bars
                s["rows"], s["complete"] = fresh, False
            s["at"] = now
        rows = s["rows"]
        end = bisect.bisect_right(rows, int(to.timestamp() * 1000), key=lambda b: b["time"])
        while end < countback and rows and not s["complete"]:  # page further back
            before = datetime.fromtimestamp(rows[0]["time"] / 1000, UTC) - timedelta(seconds=1)
            older = page(symbol, resolution, before, max(countback - end, 2 * COINBASE_PAGE))
            if not older:
                s["complete"] = True
                break
            rows[:0] = older
            end += len(older)
        return rows[max(0, end - countback):end]


def surge(rvol: float | None, ret_1d: float, breakout: bool, uptrend: bool, score: float) -> str | None:
    """None, or what kind of volume surge the day was: buy | buying | selling."""
    if not rvol or rvol < SURGE_RVOL:
        return None
    if ret_1d <= 0:
        return "selling"
    strong = ret_1d >= BIG_DAY or (breakout and uptrend)
    return "buy" if strong and score >= LEAP_MIN else "buying"


def state(score: float, ret_1m: float) -> str:
    if score >= LEAP_MIN:
        return "falling" if ret_1m <= FALLING_1M else "leap"
    return "weak" if score <= WEAK_MAX else "neutral"


def _daily(symbol: str) -> list[dict]:
    return _rows(symbol, "1D", datetime.now(UTC), DAILY_HISTORY)


def setups(symbol: str) -> list[dict]:
    """Per trading day: the setup score and its parts, and the day's volume surge if any."""
    if is_crypto(symbol):  # the score's cut-points are calibrated on US stocks
        raise DataUnavailable(f"no setup score for crypto ({symbol})")
    bench_rows, own = _daily("SPY"), _daily(symbol)
    if not own or not bench_rows:
        return []
    # recompute only when either series' newest bar changes
    stamp = (len(own), own[-1]["time"], own[-1]["close"], bench_rows[-1]["time"], bench_rows[-1]["close"])
    hit = _setups.get(symbol)
    if hit and hit[0] == stamp:
        return hit[1]
    spy = {b["date"]: b["close"] for b in bench_rows}
    rows = [b for b in own if b["date"] in spy]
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
        rvol = float(vol[i] / avg_vol) if avg_vol else None
        ret_1d = float(close[i] / close[i - 1] - 1)
        pct = signals.absolute(s)
        out.append({
            "date": rows[i]["date"], "time": rows[i]["time"], **pct,
            "state": state(pct["signal"], float(s["ret_1m"])),
            "mom_ret": float(np.exp(s["mom"]) - 1), "ret_1m": float(s["ret_1m"]), "rv": float(s["rv"]),
            "rvol": rvol, "ret_1d": ret_1d,
            "surge": surge(
                rvol, ret_1d,
                breakout=bool(close[i] > high[i - HIGH_DAYS:i].max()),
                uptrend=bool(close[i] > close[max(0, i - TREND_DAYS + 1):i + 1].mean()),
                score=pct["signal"],
            ),
        })
    if len(_setups) >= MAX_SERIES:
        _setups.clear()
    _setups[symbol] = (stamp, out)
    return out


def _split(symbol: str) -> tuple[str | None, str]:
    """("SF:" | "SFZ:" | None, the underlying ticker)."""
    prefix = next((p for p in SYNTHETIC if symbol.startswith(p)), None)
    return prefix, symbol[len(prefix):] if prefix else symbol


def bars(symbol: str, resolution: str, to: datetime, countback: int) -> list[dict]:
    prefix, base = _split(symbol)
    if not prefix:
        return _rows(symbol, resolution, to, countback)
    if is_crypto(base):
        return []
    scored = setups(base)
    dates = [s["date"] for s in scored]
    out = []
    for b in _rows(base, resolution, to, countback):
        # daily: that day's value; intraday: the one known at the prior close
        i = (bisect.bisect_right if resolution == "1D" else bisect.bisect_left)(dates, b["date"]) - 1
        if i >= 0:
            v = SYNTHETIC[prefix](scored[i])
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
    liquid = set(liquid_universe.build()["tickers"])  # S&P 500 + liquid names, so "NV" finds NVDA first
    crypto = [_crypto_asset(to_yf(p)) for p in CRYPTO_UNIVERSE if p.startswith(q)]
    liquid |= {a["symbol"] for a in crypto}
    hits = sorted(
        [a for a in assets if a["symbol"].startswith(q)] + crypto,
        key=lambda a: (a["symbol"] != q, a["symbol"] not in liquid, len(a["symbol"]), a["symbol"]),
    )
    if len(hits) < limit:
        hits += sorted(
            (a for a in assets if q in a["name"].upper() and not a["symbol"].startswith(q)),
            key=lambda a: (a["symbol"] not in liquid, len(a["name"])),
        )
    return hits[:limit]


def _crypto_asset(symbol: str) -> dict:
    return {"symbol": symbol, "name": symbol.replace("-", " / "), "exchange": "CRYPTO"}


def resolve(symbol: str) -> dict:
    """Name, exchange, kind (stock | crypto | score) and the price scale the chart needs."""
    prefix, base = _split(symbol)
    if is_crypto(base):
        last = _rows(base, "1D", datetime.now(UTC), 1)
        if not last:
            raise DataUnavailable(f"unknown symbol {base}")
        price = last[-1]["close"]  # enough decimals for sub-cent coins
        asset = {**_crypto_asset(base), "kind": "crypto",
                 "pricescale": 100 if price >= 10 else 10_000 if price >= 0.1 else 100_000_000}
    else:
        asset = next((a for a in _assets() if a["symbol"] == base), None)
        if not asset:
            raise DataUnavailable(f"unknown symbol {base}")
        asset = {**asset, "kind": "stock", "pricescale": 100}
    if prefix:
        asset |= {"kind": "score", "pricescale": 100}
    return {**asset, "symbol": symbol}

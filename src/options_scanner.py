"""
Options-plays scanner: directional long calls and puts on the liquid universe.

Stage 1 ranks every name cross-sectionally on the momentum signals in
score/signals.py. The top of the ranking becomes call candidates; the bottom
becomes put candidates under a stricter bar and a score haircut, because the
bearish leg has no backtest support (see signals.py). Stage 2 pairs each
candidate with its best "leaps"-profile contract (9-26 months out, ~0.75 delta)
and scores the play: signal rank, IV richness vs 1y realized vol
(Goyal-Saretto 2009: rich IV = worse long-option returns), contract quality.
Earnings inside the first week and a risk-off regime cut the score.

Each play carries a strategy label: a plain long option, a debit spread when
IV is rich (sell a further-out strike against it), or "wait" when earnings are
days away.

A second list, `premium`, ranks bull put credit spreads: the most liquid names
that are not in a downtrend and whose options are priced rich vs realized vol,
with earnings outside the expiry. Selling is the side the IV-minus-realized
evidence favors, but the payoff is capped with a tail; untested here.

Bars come from Alpaca in bulk when keys are set (prices.warm), else yfinance.
"""
from __future__ import annotations

import concurrent.futures
import contextlib
import json
import math
import threading
from datetime import UTC, datetime
from typing import Any

import numpy as np

from src.config import SCREEN_DIR
from src.data import _cache, catalysts, liquid_universe, prices
from src.data import regime as regime_data
from src.options.greeks import bs_call, bs_put
from src.options.recommender import RISK_FREE_RATE, recommend
from src.score import signals

FRESH_TTL = 1800
MAX_AGE = 3 * 86400
CALL_MIN, CALL_SLOTS = 80, 25   # signal percentile floor, stage-2 slots
PUT_MIN, PUT_SLOTS = 90, 10     # inverted percentile: bottom decile only
PUT_HAIRCUT = 0.5               # puts lost money in both backtests (see signals.py)
EARNINGS_SOON_DAYS, EARNINGS_HAIRCUT = 7, 0.7
SCENARIO_DAYS = 90              # calendar days held in the ±1σ scenario (the signal's ~3-month horizon)
WEIGHTS = {"signal": 0.65, "iv_value": 0.20, "contract": 0.15}
IV_RICH = 1.3                   # IV/RV above this: spread instead of an outright long
SELL_SLOTS, SELL_MIN_SIGNAL, SELL_MIN_IV_RV = 60, 40, 1.1
SELL_WEIGHTS = {"iv_rich": 0.40, "signal": 0.25, "credit": 0.20, "contract": 0.15}
_CACHE = ("options_scans", "liquid")
_refresh_lock = threading.Lock()


def _clip(x: float) -> float:
    return max(0.0, min(100.0, x))


def _bars(universe: list[str]) -> dict[str, list[dict]]:
    prices.warm(universe)

    def one(t: str) -> list[dict]:
        with contextlib.suppress(Exception):
            return prices.fetch(t, period="1y")["bars"]
        return []

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        return dict(zip(universe, pool.map(one, universe), strict=True))


def _rank(universe: list[str], bars: dict[str, list[dict]]) -> dict[str, dict]:
    """Per-ticker signal percentiles plus realized vol, on SPY-aligned dates."""
    spy = {b["date"]: b["close"] for b in bars.get("SPY", [])}
    raw = {}
    for t in universe:
        rows = [b for b in bars.get(t, []) if b["date"] in spy]
        s = signals.compute(
            np.array([b["close"] for b in rows]),
            np.array([b["volume"] for b in rows], dtype=float),
            np.array([spy[b["date"]] for b in rows]),
        )
        if s:
            raw[t] = s
    def dollar_vol(t: str) -> float:
        return float(np.mean([b["close"] * b["volume"] for b in bars[t][-20:]]))

    return {
        t: {**r, "rv": float(raw[t]["rv"]), "ret_1m": float(raw[t]["ret_1m"]), "dollar_vol": dollar_vol(t)}
        for t, r in signals.composite(raw).items()
    }


def _earnings(ticker: str) -> tuple[str | None, int | None]:
    """(date, days away) of the next earnings report, or (None, None)."""
    with contextlib.suppress(Exception):
        cat = catalysts.fetch(ticker)
        if cat.get("kind") == "earnings" and cat.get("days_to_event") is not None:
            return cat["next_event"]["date"], cat["days_to_event"]
    return None, None


def _play(ticker: str, side: str, rank: dict, regime_mult: float) -> dict[str, Any] | None:
    try:
        # LEAPs: in the backtest (OB_DTE=365) in-the-money LEAPs held ~3 months had a
        # +4..10% median and 54-57% win rate, vs -7% / 47% for 45-DTE calls held 3 weeks.
        rec = recommend(ticker, top_n=40, side=side, profile="leaps")
    except Exception:
        return None
    if not rec["recommendations"]:
        return None
    c, spot, put = rec["recommendations"][0], rec["spot"], side == "put"
    strategy, spread = f"Long {side}", None
    rv = rank["rv"]
    iv = None if c["iv_stale"] else c["iv"]
    iv_rv = iv / rv if iv else None

    # What the option is worth after SCENARIO_DAYS if the stock moves one
    # realized-vol standard deviation for or against, at unchanged IV.
    ret_win = ret_lose = None
    if iv:
        sd = rv * math.sqrt(SCENARIO_DAYS / 365)
        t_left = max(c["dte"] - SCENARIO_DAYS, 1) / 365
        bs = bs_put if put else bs_call
        win, lose = (math.exp(-sd), math.exp(sd)) if put else (math.exp(sd), math.exp(-sd))
        ret_win, ret_lose = (
            (bs(S=spot * m, K=c["strike"], T=t_left, r=RISK_FREE_RATE, sigma=iv)["price"] / c["mid"] - 1) * 100
            for m in (win, lose)
        )

    factors = {
        "signal": 100 - rank["signal"] if put else rank["signal"],
        "iv_value": _clip(100 - (iv_rv - 0.7) * 125) if iv_rv else 50.0,  # 0.7→100, 1.5→0
        "contract": _clip(c["score"]),
    }
    score = sum(factors[k] * w for k, w in WEIGHTS.items()) * regime_mult
    flags: list[str] = []
    if put:
        score *= PUT_HAIRCUT
        flags.append("bearish:unproven")

    if iv_rv and iv_rv > IV_RICH:
        # Rich IV: sell the ~0.35-delta strike further out in the same expiry against it.
        legs = [
            x for x in rec["recommendations"]
            if x["expiry"] == c["expiry"] and (x["strike"] < c["strike"] if put else x["strike"] > c["strike"])
        ]
        if legs:
            short = min(legs, key=lambda x: abs(abs(x["delta"]) - 0.35))
            debit = round(c["mid"] - short["mid"], 2)
            width = abs(short["strike"] - c["strike"])
            if 0 < debit < width:
                strategy = f"{side.capitalize()} debit spread"
                spread = {"short_strike": short["strike"], "net_debit": debit, "max_profit": round(width - debit, 2)}

    earnings_date, days = _earnings(ticker)
    if days is not None and 0 <= days <= EARNINGS_SOON_DAYS:
        score *= EARNINGS_HAIRCUT  # buying into the announcement pays the IV run-up
        flags.append("earnings:this_week")
        strategy, spread = "Wait for earnings", None
    elif days is not None and 0 <= days <= c["dte"]:
        flags.append("earnings:before_expiry")
    if abs(rank["ret_1m"]) >= 0.2:  # momentum skips the last month; surface big moves in it
        flags.append(f"1m:{rank['ret_1m']:+.0%}")
    if iv_rv:
        flags += ["iv:rich"] if iv_rv > 1.3 else ["iv:cheap"] if iv_rv < 0.9 else []
    if rec["stale_quotes"]:
        flags.append("quotes:STALE")

    return {
        "ticker": ticker,
        "side": side,
        "spot": spot,
        "score": round(score, 1),
        "strategy": strategy,
        "spread": spread,
        "factors": {k: round(v, 1) for k, v in factors.items()},
        "signals": {k: round(rank[k], 1) for k in signals.WEIGHTS},
        "contract": c,
        "rv": round(rv, 3),
        "iv_rv": round(iv_rv, 2) if iv_rv else None,
        "ret_win_pct": round(ret_win, 1) if ret_win is not None else None,
        "ret_lose_pct": round(ret_lose, 1) if ret_lose is not None else None,
        "earnings_date": earnings_date,
        "flags": flags,
    }


def _credit_spread(ticker: str, rank: dict, regime_mult: float) -> dict[str, Any] | None:
    """Bull put credit spread: short ~0.27-delta put, long put at about half that delta."""
    try:
        rec = recommend(ticker, top_n=60, side="put", profile="sell")
    except Exception:
        return None
    legs = [c for c in rec["recommendations"] if not c["iv_stale"]]
    shorts = [c for c in legs if 0.20 <= abs(c["delta"]) <= 0.33]
    if not shorts:
        return None
    short = shorts[0]  # best contract score
    longs = [c for c in legs if c["expiry"] == short["expiry"] and c["strike"] < short["strike"]]
    earnings_date, days = _earnings(ticker)
    iv_rv = short["iv"] / rank["rv"]
    if not longs or iv_rv < SELL_MIN_IV_RV or (days is not None and 0 <= days <= short["dte"]):
        return None  # earnings inside the expiry explain the rich IV and add gap risk
    long = min(longs, key=lambda c: abs(abs(c["delta"]) - abs(short["delta"]) / 2))
    width, credit = short["strike"] - long["strike"], round(short["mid"] - long["mid"], 2)
    if not 0.05 <= credit < width:
        return None

    factors = {
        "iv_rich": _clip((iv_rv - 0.9) * 125),          # 0.9 → 0, 1.7 → 100
        "signal": rank["signal"],
        "credit": _clip(credit / width / 0.33 * 100),   # a third of the width = full marks
        "contract": _clip(short["score"]),
    }
    breakeven = short["strike"] - credit
    return {
        "ticker": ticker,
        "spot": rec["spot"],
        "score": round(sum(factors[k] * w for k, w in SELL_WEIGHTS.items()) * regime_mult, 1),
        "strategy": "Put credit spread",
        "factors": {k: round(v, 1) for k, v in factors.items()},
        "expiry": short["expiry"],
        "dte": short["dte"],
        "short_strike": short["strike"],
        "long_strike": long["strike"],
        "short_delta": short["delta"],
        "credit": round(credit * 100, 2),
        "max_loss": round((width - credit) * 100, 2),
        "return_on_risk_pct": round(credit / (width - credit) * 100, 1),
        "pop_pct": round((1 - abs(short["delta"])) * 100),  # ≈ chance the short strike expires OTM
        "breakeven": round(breakeven, 2),
        "breakeven_pct_from_spot": round((breakeven / rec["spot"] - 1) * 100, 1),
        "iv": short["iv"],
        "rv": round(rank["rv"], 3),
        "iv_rv": round(iv_rv, 2),
        "earnings_date": earnings_date,
        "flags": ["quotes:STALE"] if rec["stale_quotes"] else [],
    }


def _record_snapshot(output: dict) -> None:
    """One file per scan day (last scan wins): every play's factors, signal
    ranks and contract quotes, so forward returns can be measured later."""
    day = output["as_of"][:10]
    (SCREEN_DIR / f"options_{day}.json").write_text(json.dumps(output, default=str))


def _refresh_in_background() -> None:
    def run() -> None:
        if not _refresh_lock.acquire(blocking=False):
            return
        try:
            options_scan(force_refresh=True)
        except Exception:
            pass
        finally:
            _refresh_lock.release()

    threading.Thread(target=run, daemon=True, name="options-refresh").start()


def options_scan(limit: int = 30, tickers: list[str] | None = None, force_refresh: bool = False) -> dict[str, Any]:
    if not tickers and not force_refresh:
        age = _cache.age_seconds(*_CACHE)
        cached = _cache.get(*_CACHE, MAX_AGE)
        if cached and age is not None:
            stale = age > FRESH_TTL
            if stale:
                _refresh_in_background()
            return {
                **cached,
                "results": cached["results"][:limit],
                "premium": cached.get("premium", [])[:limit],
                "cache_age_seconds": round(age, 1),
                "cache_stale": stale,
            }

    # Ranks are cross-sectional, so always rank against the full universe even
    # when only a few tickers were asked for.
    universe = liquid_universe.build()["tickers"]
    ranks = _rank(universe, _bars([*universe, "SPY"]))
    try:
        regime = regime_data.fetch()
    except Exception as e:
        regime = {"regime": "unknown", "multiplier": 1.0, "error": str(e)}

    pool_ = [t for t in (tickers or universe) if t in ranks]
    by_signal = sorted(pool_, key=lambda t: -ranks[t]["signal"])
    candidates = [(t, "call") for t in by_signal if ranks[t]["signal"] >= CALL_MIN][:CALL_SLOTS]
    candidates += [(t, "put") for t in reversed(by_signal) if ranks[t]["signal"] <= 100 - PUT_MIN][:PUT_SLOTS]

    mult = min(regime.get("multiplier", 1.0), 1.0)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        plays = [r for r in pool.map(lambda c: _play(c[0], c[1], ranks[c[0]], mult), candidates) if r]
        liquid = sorted(
            (t for t in pool_ if ranks[t]["signal"] >= SELL_MIN_SIGNAL), key=lambda t: -ranks[t]["dollar_vol"]
        )[:SELL_SLOTS]
        premium = [r for r in pool.map(lambda t: _credit_spread(t, ranks[t], mult), liquid) if r]
    plays.sort(key=lambda r: -r["score"])
    premium.sort(key=lambda r: -r["score"])

    output = {
        "as_of": datetime.now(UTC).isoformat(),
        "universe_size": len(ranks),
        "candidates": len(candidates),
        "regime": regime,
        "weights": WEIGHTS,
        "results": plays,
        "premium": premium,
    }
    if not tickers:
        _cache.put(*_CACHE, output)
        with contextlib.suppress(Exception):
            _record_snapshot(output)
    return {**output, "results": plays[:limit], "premium": premium[:limit]}

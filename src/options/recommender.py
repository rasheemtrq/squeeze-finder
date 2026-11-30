"""
Long-option contract recommender (calls or puts), driven by PROFILES.

Default "squeeze" profile ranks contracts for an asymmetric squeeze bet:
- 14–45 DTE sweet spot (avoid 0DTE chaos and >60d theta drag)
- Delta 0.20–0.45 for asymmetry (cheap exposure with meaningful participation)
- Slightly OTM preferred (strike within +0–25% of spot)
- Liquidity filter: OI ≥ 50, bid+ask > 0, spread ≤ 25% of mid
- Near gamma concentration strike gets a bonus

Pricing: mid = (bid + ask) / 2 when both > 0, else lastPrice.
Greeks: computed via Black-Scholes from the chain's impliedVolatility.
"""
from __future__ import annotations

import concurrent.futures
import math
from datetime import datetime, timezone
from typing import Any

import yfinance as yf

from src.config import CACHE_TTL
from src.data import _cache
from src.data.fundamentals import fetch as fundamentals_fetch
from src.data.prices import DataUnavailable
from src.options.greeks import bs_call, bs_put

DTE_MIN = 14
DTE_MAX = 45
STRIKE_OTM_MAX = 0.25
# Contract-selection profiles. "squeeze" = cheap asymmetric OTM lottery on a
# squeeze candidate. "swing" = directional 2-6 week hold: slightly in-the-money
# delta and 30-60 DTE so the exit lands before the theta cliff, tight spreads
# only. scripts/option_backtest.py (31k real option trades, Feb 2024-Oct 2026):
# in-the-money calls had a median 21-session return of -7% and won 47% of the
# time, vs -35% / 40% at the money and -72% / 31% out of the money, at similar
# mean returns.
# strikes are (lo, hi) × spot for calls; mirrored around spot for puts.
PROFILES = {
    "squeeze": {"dte": (DTE_MIN, DTE_MAX, 28), "delta": (0.10, 0.60, 0.32),
                "strikes": (0.98, 1 + STRIKE_OTM_MAX), "max_spread": 0.25},
    # Default when there is no squeeze setup: deep in-the-money LEAP as a stock
    # replacement. Theta is small at 1y+, so the 3-month momentum edge has time
    # to play out (scripts/option_backtest.py with OB_DTE=365).
    "leaps": {"dte": (270, 800, 400), "delta": (0.60, 0.90, 0.75),
              "strikes": (0.50, 1.05), "max_spread": 0.12, "dte_per_day": 0.1},
    "swing": {"dte": (30, 60, 45), "delta": (0.35, 0.80, 0.65),
              "strikes": (0.85, 1.10), "max_spread": 0.10},
    # legs of an out-of-the-money credit spread: short ~0.27 delta, ~40 DTE
    "sell": {"dte": (25, 50, 40), "delta": (0.10, 0.35, 0.27),
             "strikes": (1.0, 1.30), "max_spread": 0.20},
}
MIN_OI = 50
MIN_VOLUME_FALLBACK = 200  # used as liquidity proxy when chain is stale (pre/post market)
RISK_FREE_RATE = 0.045
IV_STALE_THRESHOLD = 0.05  # below this, IV is yfinance garbage from zero quotes
IV_FALLBACK = 0.6  # typical for squeeze candidates; used only when IV looks broken


def _dte(expiry_ymd: str) -> int:
    exp = datetime.strptime(expiry_ymd, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    return (exp - datetime.now(timezone.utc)).days


def _score(contract: dict, prof: dict) -> float:
    dte = contract["dte"]
    delta = abs(contract["delta"]) if contract.get("delta") is not None else None
    oi = contract["open_interest"] or 0
    volume = contract["volume"] or 0
    mid = contract["mid"]
    spread_pct = contract["spread_pct"]
    gamma_bonus = contract.get("near_max_gamma", False)

    if delta is None or mid <= 0:
        return 0.0

    # DTE sweet spot around the profile's peak
    dte_min, dte_max, dte_peak = prof["dte"]
    dte_score = max(0, 30 - abs(dte - dte_peak) * prof.get("dte_per_day", 0.75)) if dte_min <= dte <= dte_max else 0

    delta_score = max(0, 25 - abs(delta - prof["delta"][2]) * 100)

    # Liquidity from OI
    liq_score = min(20, 5 + math.log10(max(oi, 1) / 50) * 8) if oi >= MIN_OI else 0

    # Spread tightness
    spread_score = 20 * max(0, 1 - spread_pct / prof["max_spread"]) if spread_pct is not None else 0

    # Volume as secondary liquidity signal
    vol_score = min(10, math.log10(max(volume, 1) + 1) * 3)

    total = dte_score + delta_score + liq_score + spread_score + vol_score
    if gamma_bonus:
        total += 8

    return round(total, 1)


def _rationale(contract: dict, spot: float) -> str:
    parts = []
    pct_otm = contract["pct_otm"] * 100
    if pct_otm < 0:
        parts.append(f"{abs(pct_otm):.0f}% ITM")
    elif pct_otm < 3:
        parts.append("ATM")
    else:
        parts.append(f"{pct_otm:.0f}% OTM")

    parts.append(f"{contract['dte']}d")

    d = contract.get("delta")
    if d is not None:
        parts.append(f"Δ{d:.2f}")

    if contract.get("near_max_gamma"):
        parts.append("gamma-anchor")

    if contract["open_interest"] >= 1000:
        parts.append(f"OI {contract['open_interest']:,}")

    return " · ".join(parts)


def recommend(
    ticker: str, top_n: int = 8, force_refresh: bool = False, side: str = "call",
    profile: str = "squeeze",
) -> dict[str, Any]:
    put = side == "put"
    prof = PROFILES[profile]
    dte_min, dte_max, _ = prof["dte"]
    delta_min, delta_max, _ = prof["delta"]
    cache_key = f"{ticker}_{side}_{profile}_{top_n}"
    if not force_refresh:
        cached = _cache.get("options_rec", cache_key, CACHE_TTL["options"])
        if cached:
            return cached

    tk = yf.Ticker(ticker)
    try:
        expiries = tk.options
    except Exception as e:
        raise DataUnavailable(f"options list failed for {ticker}: {e}") from e
    if not expiries:
        raise DataUnavailable(f"no options for {ticker}")

    # Minute bars during RTH so spot tracks live quotes (daily-bar Close can
    # lag intraday and produce ITM strikes whose mid < intrinsic).
    try:
        hist = tk.history(period="1d", interval="1m")
        if hist.empty:
            hist = tk.history(period="2d", interval="1m")
        if hist.empty:
            hist = tk.history(period="1d")
        spot = float(hist["Close"].iloc[-1])
    except Exception as e:
        raise DataUnavailable(f"spot fetch failed for {ticker}: {e}") from e

    try:
        fund = fundamentals_fetch(ticker)
        q = (fund.get("dividendYield") or 0) / 100.0
    except Exception:
        q = 0.0

    # Identify max-gamma strike on nearest expiry for the anchor bonus
    max_gamma_strike = None
    try:
        chain0 = tk.option_chain(expiries[0])
        side0 = chain0.puts if put else chain0.calls
        lo0, hi0 = (0.80, 1.05) if put else (0.95, 1.20)
        near_mask = (side0["strike"] >= spot * lo0) & (side0["strike"] <= spot * hi0)
        if near_mask.any():
            calls0 = side0[near_mask].copy()
            if len(calls0):
                max_gamma_strike = float(calls0.loc[calls0["openInterest"].idxmax(), "strike"])
    except Exception:
        pass

    candidates: list[dict] = []
    expiries_in_range = [e for e in expiries if dte_min <= _dte(e) <= dte_max]
    expiries_scanned: list[str] = list(expiries_in_range)
    any_chain_stale = False

    def _fetch_chain(exp: str):
        try:
            return exp, tk.option_chain(exp)
        except Exception:
            return exp, None

    chains: dict[str, Any] = {}
    if expiries_in_range:
        with concurrent.futures.ThreadPoolExecutor(
            max_workers=min(len(expiries_in_range), 5)
        ) as pool:
            for exp, chain in pool.map(_fetch_chain, expiries_in_range):
                chains[exp] = chain

    for exp in expiries_in_range:
        chain = chains.get(exp)
        if chain is None:
            continue
        dte = _dte(exp)
        calls = chain.puts if put else chain.calls  # the side being ranked
        if calls is None or calls.empty:
            continue

        # Filter to relevant strike range
        lo, hi = prof["strikes"]
        if put:
            lo, hi = 2 - hi, 2 - lo
        mask = (calls["strike"] >= spot * lo) & (calls["strike"] <= spot * hi)
        calls = calls.loc[mask].copy()
        if calls.empty:
            continue

        # Coerce NaN to 0 at the boundary — yfinance returns NaN for illiquid
        # strikes, and `NaN or 0` is NaN in Python (NaN is truthy), which
        # then crashes int(NaN).
        for col in ("bid", "ask", "lastPrice", "volume", "openInterest", "impliedVolatility"):
            if col in calls.columns:
                calls[col] = calls[col].fillna(0)

        # Detect stale chain: all bid+ask zero = market closed / pre-market.
        # In this state, OI is also typically 0 from yfinance, IV is garbage,
        # but lastPrice + volume reflect last trading session and are usable.
        chain_stale = bool(((calls["bid"] == 0) & (calls["ask"] == 0)).all())
        if chain_stale:
            any_chain_stale = True

        T = max(dte, 0.5) / 365.0

        for _, row in calls.iterrows():
            strike = float(row["strike"])
            bid = float(row["bid"])
            ask = float(row["ask"])
            last = float(row["lastPrice"])
            volume = int(row["volume"])
            oi = int(row["openInterest"])
            iv = float(row["impliedVolatility"])

            # Liquidity gate: prefer OI, but fall back to volume when chain is stale
            if oi < MIN_OI:
                if not (chain_stale and volume >= MIN_VOLUME_FALLBACK):
                    continue

            # Pricing: prefer mid, fall back to last when bid/ask zero
            if bid > 0 and ask > 0 and ask >= bid:
                mid = (bid + ask) / 2
                spread_pct = (ask - bid) / mid if mid > 0 else None
            elif last > 0:
                mid = last
                spread_pct = None  # spread unknown when stale
            else:
                continue

            if mid <= 0.05 or (spread_pct is not None and spread_pct > prof["max_spread"]):
                continue

            # Greeks: when IV is garbage from zero-quote chain, use a sensible
            # fallback so the greeks aren't wildly wrong. Flag the contract.
            iv_is_stale = iv < IV_STALE_THRESHOLD
            iv_for_greeks = IV_FALLBACK if iv_is_stale else iv
            greeks = (bs_put if put else bs_call)(S=spot, K=strike, T=T, r=RISK_FREE_RATE, sigma=iv_for_greeks, q=q)
            delta = greeks["delta"] if greeks else None
            gamma = greeks["gamma"] if greeks else None
            theta = greeks["theta"] if greeks else None

            if delta is None or not delta_min <= abs(delta) <= delta_max:
                continue

            near_max_gamma = (
                max_gamma_strike is not None
                and abs(strike - max_gamma_strike) / max(spot, 1) < 0.03
            )

            breakeven = strike - mid if put else strike + mid
            contract = {
                "ticker": ticker,
                "side": side,
                "expiry": exp,
                "dte": dte,
                "strike": strike,
                "bid": bid,
                "ask": ask,
                "last": last,
                "mid": round(mid, 2),
                "spread_pct": round(spread_pct, 3) if spread_pct is not None else None,
                "volume": volume,
                "open_interest": oi,
                "iv": round(iv, 3),
                "iv_stale": iv_is_stale,
                "delta": round(delta, 3),
                "gamma": round(gamma, 4) if gamma else None,
                "theta": round(theta, 3) if theta else None,
                "breakeven": round(breakeven, 2),
                "breakeven_pct_from_spot": round(breakeven / spot - 1, 3),
                "cost_per_contract": round(mid * 100, 2),
                "pct_otm": round((1 - strike / spot) if put else (strike / spot - 1), 3),
                "near_max_gamma": near_max_gamma,
                "chain_stale": chain_stale,
            }
            contract["score"] = _score(contract, prof)
            contract["rationale"] = _rationale(contract, spot)
            candidates.append(contract)

    candidates.sort(key=lambda c: c["score"], reverse=True)
    top = candidates[:top_n]

    result = {
        "ticker": ticker,
        "side": side,
        "spot": round(spot, 2),
        "as_of": datetime.now(timezone.utc).isoformat(),
        "risk_free_rate": RISK_FREE_RATE,
        "max_gamma_strike": max_gamma_strike,
        "expiries_scanned": expiries_scanned,
        "candidates_total": len(candidates),
        "recommendations": top,
        "stale_quotes": any_chain_stale,
        "filters": {
            "dte_min": dte_min,
            "dte_max": dte_max,
            "strike_otm_max": STRIKE_OTM_MAX,
            "min_open_interest": MIN_OI,
            "max_spread_pct": prof["max_spread"],
            "delta_min": delta_min,
            "delta_max": delta_max,
        },
    }
    _cache.put("options_rec", cache_key, result)
    return result

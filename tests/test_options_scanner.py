"""Signals, cross-sectional ranking and candidate selection for the options scan."""
import numpy as np

from src import options_scanner as osc
from src.score import signals


def _series(drift: float, n: int = 260, seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return 100 * np.exp(np.cumsum(drift + rng.normal(0, 0.01, n)))


def _bars(close: np.ndarray) -> list[dict]:
    return [{"date": f"d{i:03d}", "close": float(c), "volume": 1e6} for i, c in enumerate(close)]


def test_compute_needs_history():
    short = _series(0.001, n=100)
    assert signals.compute(short, np.ones(100), short) is None


def test_momentum_skips_last_month():
    # Flat for 11 months then a 21-session spike: 12-1 momentum must ignore it.
    close = np.concatenate([np.full(239, 100.0), np.linspace(101, 150, 21)])
    close[1:239:2] += 0.5  # tiny noise so residual vol is non-zero
    s = signals.compute(close, np.ones(260), _series(0.0003, seed=1))
    assert abs(s["mom"]) < 0.01


def test_composite_ranks_winner_above_loser():
    spy = _series(0.0003, seed=9)
    raw = {
        name: signals.compute(_series(d, seed=i), np.ones(260), spy)
        for i, (name, d) in enumerate({"UP": 0.003, "FLAT": 0.0, "DOWN": -0.003}.items())
    }
    ranks = signals.composite(raw)
    assert ranks["UP"]["signal"] == 100 and ranks["DOWN"]["signal"] == 0


def test_scan_picks_calls_from_top_and_puts_from_bottom(monkeypatch):
    drifts = np.linspace(-0.003, 0.003, 40)
    universe = [f"T{i:02d}" for i in range(40)]
    bars = {t: _bars(_series(d, seed=i)) for i, (t, d) in enumerate(zip(universe, drifts, strict=True))}
    bars["SPY"] = _bars(_series(0.0003, seed=99))

    monkeypatch.setattr(osc.liquid_universe, "build", lambda: {"tickers": universe})
    monkeypatch.setattr(osc, "_bars", lambda _u: bars)
    monkeypatch.setattr(osc.regime_data, "fetch", lambda: {"regime": "neutral", "multiplier": 1.0})
    monkeypatch.setattr(osc.catalysts, "fetch", lambda _t: {})
    monkeypatch.setattr(osc._cache, "put", lambda *_a: None)
    monkeypatch.setattr(osc, "_record_snapshot", lambda _o: None)
    leg = {"expiry": "2030-01-18", "dte": 45, "iv_stale": False, "score": 80.0}
    swing = [{**leg, "strike": 100.0, "mid": 3.0, "iv": 0.2, "delta": 0.55}]
    sell = [
        {**leg, "strike": 95.0, "mid": 2.0, "iv": 0.3, "delta": -0.27},
        {**leg, "strike": 90.0, "mid": 0.8, "iv": 0.3, "delta": -0.13},
    ]
    monkeypatch.setattr(
        osc, "recommend",
        lambda t, **kw: {
            "spot": 100.0, "stale_quotes": False,
            "recommendations": sell if kw["profile"] == "sell" else [{**swing[0], "side": kw["side"]}],
        },
    )

    out = osc.options_scan(force_refresh=True)
    calls = [p for p in out["results"] if p["side"] == "call"]
    puts = [p for p in out["results"] if p["side"] == "put"]
    assert calls and puts and len(puts) < len(calls)
    assert all(int(p["ticker"][1:]) >= 20 for p in calls)  # upper half of the drift ladder
    assert all(int(p["ticker"][1:]) < 20 for p in puts)
    assert all("bearish:unproven" in p["flags"] for p in puts)
    assert max(p["score"] for p in puts) < max(p["score"] for p in calls)
    assert all(p["ret_win_pct"] > 0 > p["ret_lose_pct"] for p in out["results"])
    assert {p["strategy"] for p in out["results"]} == {"Long call", "Long put"}

    spread = out["premium"][0]
    assert (spread["short_strike"], spread["long_strike"]) == (95.0, 90.0)
    assert (spread["credit"], spread["max_loss"], spread["pop_pct"]) == (120.0, 380.0, 73)
    assert all(int(p["ticker"][1:]) >= 10 for p in out["premium"])  # never the weakest names

"""
Rank-IC check for src/score/signals.py on the liquid universe.

Every 21 sessions over `--years` of daily history: compute each signal and the
blend cross-sectionally, then Spearman-correlate with the next 21-session
return. Periods don't overlap, so the t-stat is a plain mean/SE. "calls %" is
the top quintile's forward return minus the universe's, "puts %" the
universe's minus the bottom quintile's (what a short of that quintile earns).

Caveat: the universe is TODAY's constituents, so results are survivorship-
biased upward, especially on the long side. Use it to drop wrong-signed
signals, not to fit weights.

    .venv/bin/python -m scripts.signal_ic --years 10
"""
from __future__ import annotations

import argparse

import numpy as np
import pandas as pd
import yfinance as yf

from src.config import CACHE_DIR
from src.data import liquid_universe
from src.score import signals


def main(years: int, horizon: int) -> None:
    path = CACHE_DIR / f"research_ohlcv_{years}y.pkl"
    if path.exists():
        df = pd.read_pickle(path)
    else:
        tickers = liquid_universe.build()["tickers"] + ["SPY"]
        df = yf.download(tickers, period=f"{years}y", auto_adjust=True, progress=False, threads=True)
        df.to_pickle(path)
    close, vol = df["Close"], df["Volume"]
    spy = close["SPY"].to_numpy()
    names = [t for t in close.columns if t != "SPY"]

    keys = [*signals.WEIGHTS, "signal"]
    ics, long_leg, short_leg = ({k: [] for k in keys} for _ in range(3))
    for i in range(252, len(close) - horizon, horizon):
        rows, fwd = {}, {}
        for t in names:
            c = close[t].to_numpy()[i - 252:i + 1]
            if np.isnan(c).any() or np.isnan(close[t].iat[i + horizon]):
                continue
            s = signals.compute(c, vol[t].to_numpy()[i - 252:i + 1], spy[i - 252:i + 1])
            if s:
                rows[t], fwd[t] = s, close[t].iat[i + horizon] / c[-1] - 1
        ranks = pd.DataFrame(signals.composite(rows)).T
        f = pd.Series(fwd)
        for k in keys:
            ics[k].append(ranks[k].rank().corr(f.rank()))
            long_leg[k].append((f[ranks[k] >= 80].mean() - f.mean()) * 100)
            short_leg[k].append((f.mean() - f[ranks[k] <= 20].mean()) * 100)

    def stat(xs: list[float]) -> str:
        a = np.array(xs)
        return f"{a.mean():>8.3f}{a.mean() / (a.std(ddof=1) / np.sqrt(len(a))):>7.2f}"

    print(f"{len(ics['signal'])} periods of {horizon} sessions, ~{len(rows)} names")
    print(f"{'':<10}{'rank IC':>8}{'t':>7}{'calls %':>8}{'t':>7}{'puts %':>8}{'t':>7}")
    for k in keys:
        print(f"{k:<10}{stat(ics[k])}{stat(long_leg[k])}{stat(short_leg[k])}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, default=10)
    ap.add_argument("--horizon", type=int, default=21, help="forward sessions")
    a = ap.parse_args()
    main(a.years, a.horizon)

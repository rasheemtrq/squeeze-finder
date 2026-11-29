"""
Price-only return-predictor signals for the options-plays scan.

Chosen for published support on liquid US equities at a 1-12 month horizon,
replacing moving-average stacks that only proxy for these:

  mom       12-1 momentum                      (Jegadeesh-Titman 1993)
  resmom    beta-adjusted 12-1 momentum over   (Blitz-Huij-Martens 2011, here
            idiosyncratic vol                   approximated with a 1y SPY beta)
  volshock  5d volume vs prior 50d             (Gervais-Kaniel-Mingelgrin 2001)

The most recent 21 sessions are skipped in the momentum signals because
1-month returns tend to reverse. Each signal is raw here; the scanner turns
them into cross-sectional percentile ranks and blends with WEIGHTS, which are
priors, not fitted values.

scripts/signal_ic.py checks them on this universe (10y to Nov 2026, today's
constituents, so survivorship-biased): no signal has a significant rank IC;
the blend's top quintile beat the universe by ~0.3% over 21 sessions (t 1.2)
and ~1.7% over 63 (t 2.4); shorting its bottom quintile LOST money at both
horizons, so the bearish leg has no support here.
52-week-high proximity, path smoothness and volatility-scaled momentum were
tried and dropped for a wrong-signed long leg.

scripts/option_backtest.py repeats the test on real option prices (33 monthly
entries, Feb 2024-Oct 2026, 21-session holds, 2.5% cost per side): calls on the
blend's top quintile averaged +18% to +24% per trade vs +7% to +12% for other
names (t 1.6-2.1 by moneyness); at-the-money puts lost 13-19% in every
quintile, including -16% on the bottom quintile the scan would short.
"""
from __future__ import annotations

import numpy as np

SKIP = 21        # sessions skipped before the formation window ends
MIN_BARS = 200
WEIGHTS = {"mom": 0.45, "resmom": 0.35, "volshock": 0.20}


def compute(close: np.ndarray, volume: np.ndarray, spy_close: np.ndarray) -> dict | None:
    """Signals from date-aligned daily arrays (oldest first). None if too short."""
    n = min(len(close), len(spy_close), 252)
    if n < MIN_BARS:
        return None
    close, volume, spy_close = close[-n:], volume[-n:], spy_close[-n:]
    r, m = np.diff(np.log(close)), np.diff(np.log(spy_close))
    form_r, form_m = r[:-SKIP], m[:-SKIP]

    beta = (r @ m) / (m @ m)
    resid = form_r - beta * form_m
    prior_vol = volume[-55:-5].mean()
    if not (resid.std() > 0 and prior_vol > 0):
        return None
    return {
        "mom": form_r.sum(),
        "resmom": resid.sum() / (resid.std() * np.sqrt(len(resid))),
        "volshock": volume[-5:].mean() / prior_vol,
        "rv": r.std() * np.sqrt(252),  # 1y realized vol, for IV richness (not ranked)
        "ret_1m": close[-1] / close[-1 - SKIP] - 1,  # the skipped month, shown not ranked
    }


def composite(rows: dict[str, dict]) -> dict[str, dict[str, float]]:
    """Cross-sectional percentile ranks (0-100) per signal plus the weighted
    blend, itself re-ranked to a 0-100 percentile under key "signal"."""
    tickers = list(rows)

    def pct(values: list[float]) -> np.ndarray:
        order = np.argsort(np.argsort(values))
        return order / max(len(values) - 1, 1) * 100

    ranks = {k: pct([rows[t][k] for t in tickers]) for k in WEIGHTS}
    blend = pct(sum(ranks[k] * w for k, w in WEIGHTS.items()))
    return {
        t: {**{k: float(ranks[k][i]) for k in WEIGHTS}, "signal": float(blend[i])}
        for i, t in enumerate(tickers)
    }

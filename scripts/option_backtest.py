"""
Backtest the options-plays rules on real option prices.

Alpaca serves daily bars for expired option contracts back to Feb 2024. Every
21 sessions since then, for every name in the liquid universe: rank it on
src/score/signals.py, pick the monthly expiry nearest 45 days out, and buy
calls at three moneyness levels (strike half a 1y-realized-vol standard
deviation in the money, at the money, half out of the money) plus an
at-the-money put. Enter at that day's closing trade, exit 21 sessions later
(about 15 DTE left). Contracts with no trade on the entry day are skipped, and
COST is charged per side because bars carry no bid/ask.

The report splits option returns by signal quintile, so it answers both "does
the ranking pick better calls" and "which moneyness loses least".

Caveats: ~30 overlapping-free months is a small sample dominated by one market
regime, today's constituents (survivorship), and closing trades can be stale.

    .venv/bin/python -m scripts.option_backtest
    OB_DTE=365 OB_HOLD=63 .venv/bin/python -m scripts.option_backtest   # LEAPs, ~3-month hold
"""
from __future__ import annotations

import os
import pickle
import time
from datetime import date, timedelta

import numpy as np
import pandas as pd

from src.bot.alpaca import AlpacaClient
from src.config import CACHE_DIR
from src.score import signals

HOLD = int(os.getenv("OB_HOLD", "21"))          # sessions held
TARGET_DTE = int(os.getenv("OB_DTE", "45"))
LEAPS = TARGET_DTE > 90  # every optionable name lists January LEAPs: use the first one ≥ 270 days out
COST = 0.025         # half-spread paid on entry and again on exit
BUCKETS = {"itm": -0.5, "atm": 0.0, "otm": 0.5}  # strike offset in sd units (calls)
_SFX = "" if (TARGET_DTE, HOLD) == (45, 21) else f"_{TARGET_DTE}d_{HOLD}h"
RAW, TRADES = CACHE_DIR / "research_raw_closes.pkl", CACHE_DIR / f"research_option_trades{_SFX}.pkl"
PARTIAL = CACHE_DIR / f"research_option_trades{_SFX}.partial.pkl"  # saved per entry date so a rerun resumes


def third_friday(d: date) -> date:
    first = d.replace(day=1)
    return first + timedelta(days=(4 - first.weekday()) % 7 + 14)


def monthly_expiry(entry: date) -> date:
    target = entry + timedelta(days=TARGET_DTE)
    months = [third_friday((target.replace(day=1) + timedelta(days=31 * k)).replace(day=1)) for k in (-1, 0, 1)]
    return min(months, key=lambda e: abs((e - target).days))


def leap_expiry(entry: date) -> date:
    return next(e for y in (1, 2) if (e := third_friday(date(entry.year + y, 1, 1))) >= entry + timedelta(days=270))


def occ(ticker: str, expiry: date, kind: str, strike: float) -> str:
    return f"{ticker.replace('-', '')}{expiry:%y%m%d}{kind}{round(strike * 1000):08d}"  # root BRKB, not BRK.B


def collect() -> pd.DataFrame:
    df = pd.read_pickle(CACHE_DIR / "research_ohlcv_10y.pkl")  # from scripts.signal_ic
    close, vol = df["Close"], df["Volume"]
    spy = close["SPY"].to_numpy()
    names = [t for t in close.columns if t != "SPY"]
    days = [d.date() for d in close.index]
    client = AlpacaClient()

    def get(fn, path, params):
        time.sleep(0.32)  # stay under 200 requests/min
        return fn(path, params)

    if RAW.exists():
        raw = pickle.loads(RAW.read_bytes())
    else:  # unadjusted closes: strikes were listed against the price of the day
        bars = client.stock_daily_bars(names, days=(date.today() - date(2024, 1, 15)).days, adjustment="raw")
        raw = {t: {b["date"]: b["close"] for b in bs} for t, bs in bars.items()}
        RAW.write_bytes(pickle.dumps(raw))

    rows: list[dict] = pickle.loads(PARTIAL.read_bytes()) if PARTIAL.exists() else []
    done = {r["date"] for r in rows}
    start = next(i for i, d in enumerate(days) if d >= date(2024, 2, 5))
    for i in range(start, len(days) - HOLD, HOLD):
        entry, exit_ = days[i], days[i + HOLD]
        expiry = leap_expiry(entry) if LEAPS else monthly_expiry(entry)
        if expiry >= date.today():
            break
        if entry in done:
            continue
        sig, picks = {}, {}
        for t in names:
            c = close[t].to_numpy()[i - 252:i + HOLD + 1]
            s0, s1 = raw.get(t, {}).get(str(entry)), raw.get(t, {}).get(str(exit_))
            if np.isnan(c).any() or not s0 or not s1 or abs((s1 / s0) / (c[-1] / c[-HOLD - 1]) - 1) > 0.1:
                continue  # missing data or a split inside the hold
            s = signals.compute(c[:-HOLD], vol[t].to_numpy()[i - 252:i + 1], spy[i - 252:i + 1])
            if s:
                sig[t], picks[t] = s, (s0, s1 / s0 - 1)
        ranks = signals.composite(sig)

        strikes: dict[tuple[str, str], list[float]] = {}
        tick = list(picks)
        for kind in ("call", "put"):
            for j in range(0, len(tick), 50):
                params = {
                    "underlying_symbols": ",".join(t.replace("-", ".") for t in tick[j:j + 50]),
                    "status": "inactive", "type": kind, "limit": 10000,
                    "expiration_date_gte": str(expiry - timedelta(days=1)), "expiration_date_lte": str(expiry),
                }
                while True:
                    data = get(client._get, "/v2/options/contracts", params)
                    for c in data.get("option_contracts") or []:
                        key = (c["underlying_symbol"].replace(".", "-"), kind)
                        strikes.setdefault(key, []).append((c["expiration_date"], float(c["strike_price"])))
                    if not data.get("next_page_token"):
                        break
                    params["page_token"] = data["next_page_token"]

        wanted: dict[str, dict] = {}
        for t, (s0, stock_ret) in picks.items():
            sd = sig[t]["rv"] * np.sqrt(TARGET_DTE / 365)
            for kind, buckets in (("call", BUCKETS), ("put", {"atm": 0.0})):
                listed = strikes.get((t, kind))
                if not listed:
                    continue
                exp = max(e for e, _ in listed)
                ks = [k for e, k in listed if e == exp]
                for bucket, z in buckets.items():
                    k = min(ks, key=lambda x: abs(x - s0 * np.exp(z * sd)))
                    wanted[occ(t, date.fromisoformat(exp), kind[0].upper(), k)] = {
                        "date": entry, "ticker": t, "kind": kind, "bucket": bucket,
                        "signal": ranks[t]["signal"], "stock_ret": stock_ret, "moneyness": k / s0,
                    }

        syms = list(wanted)
        for j in range(0, len(syms), 100):
            data = get(client._data_get, "/v1beta1/options/bars", {
                "symbols": ",".join(syms[j:j + 100]), "timeframe": "1Day", "limit": 10000,
                "start": str(entry), "end": str(exit_ + timedelta(days=1)),
            })
            for sym, bs in (data.get("bars") or {}).items():
                px = {b["t"][:10]: b["c"] for b in bs}
                if str(entry) in px and px[str(entry)] >= 0.10:
                    last = max(px)  # last trade on or before the exit day
                    rows.append({**wanted[sym], "entry": px[str(entry)], "exit": px[last], "exit_date": last})
        PARTIAL.write_bytes(pickle.dumps(rows))
        print(entry, expiry, "names", len(picks), "trades so far", len(rows), flush=True)

    out = pd.DataFrame(rows)
    out.to_pickle(TRADES)
    return out


def report(t: pd.DataFrame) -> None:
    t = t.copy()
    t["ret"] = t["exit"] * (1 - COST) / (t["entry"] * (1 + COST)) - 1
    t["q"] = pd.cut(t["signal"], [-1, 20, 80, 101], labels=["bottom 20%", "middle", "top 20%"])
    t["group"] = t["kind"] + " " + t["bucket"]
    print(f"{t['date'].nunique()} entry dates {t['date'].min()} to {t['date'].max()}, {len(t)} trades, "
          f"cost {COST:.1%}/side\n")
    print("mean option return % per trade, averaged across entry dates (t-stat); win rate")
    for group, g in t.groupby("group"):
        print(f"\n{group}  (avg strike/spot {g['moneyness'].mean():.2f})")
        for q, gq in g.groupby("q", observed=True):
            by_date = gq.groupby("date")["ret"].mean() * 100
            tstat = by_date.mean() / (by_date.std(ddof=1) / np.sqrt(len(by_date)))
            print(f"  {q:<11} n={len(gq):>6}  mean {by_date.mean():>7.1f}  (t {tstat:>5.2f})  "
                  f"median {gq['ret'].median() * 100:>6.1f}  win {(gq['ret'] > 0).mean():>4.0%}  "
                  f"stock {gq['stock_ret'].mean() * 100:>5.1f}")


if __name__ == "__main__":
    report(pd.read_pickle(TRADES) if TRADES.exists() else collect())

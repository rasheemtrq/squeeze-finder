"""Chart datafeed: session filtering, bar timestamps, the in-memory series and the single-name setup score."""
from datetime import UTC, datetime
from datetime import time as dtime

import numpy as np
import pytest

from src import chart_feed
from src.score import signals


class _Client:
    """Alpaca stand-in: serves the bars at or before `end`, and counts the requests."""

    def __init__(self, rows, iex=()):
        self.rows, self.iex, self.calls = rows, list(iex), 0

    def recent_bars(self, symbol, timeframe, end, limit, feed="sip"):
        self.calls += 1
        rows = self.iex if feed == "iex" else self.rows
        return [b for b in rows if datetime.fromisoformat(b["t"].replace("Z", "+00:00")) <= end][-limit:]


def _bar(t: str, c: float = 10.0, v: float = 100.0) -> dict:
    return {"t": t, "o": c, "h": c, "l": c, "c": c, "v": v}


with_live = chart_feed._with_live  # the real one: the fixture below switches it off


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    chart_feed._series.clear()
    monkeypatch.setattr(chart_feed, "_early_closes", lambda today: {"2026-11-27": dtime(13, 0)})
    # _rows overlays live prices by the wall clock: keep the other tests the same in and out of market hours
    monkeypatch.setattr(chart_feed, "_with_live", lambda symbol, resolution, rows, now: rows)


def _serve(monkeypatch, rows) -> _Client:
    client = _Client(rows)
    monkeypatch.setattr(chart_feed, "AlpacaClient", lambda: client)
    return client


def _hhmm(bars) -> list[str]:
    return [datetime.fromtimestamp(b["time"] / 1000, UTC).strftime("%H:%M") for b in bars]


def test_intraday_keeps_regular_session_only(monkeypatch):
    _serve(monkeypatch, [_bar("2026-11-23T13:00:00Z"), _bar("2026-11-23T14:30:00Z"), _bar("2026-11-23T20:55:00Z"),
                         _bar("2026-11-23T21:00:00Z")])  # 08:00, 09:30, 15:55, 16:00 New York
    assert _hhmm(chart_feed._rows("AMD", "5", datetime.now(UTC), 10)) == ["14:30", "20:55"]


def test_early_close_ends_the_session(monkeypatch):
    _serve(monkeypatch, [_bar("2026-11-27T17:55:00Z"), _bar("2026-11-27T18:00:00Z")])  # 12:55, 13:00 New York
    assert _hhmm(chart_feed._rows("AMD", "5", datetime.now(UTC), 10)) == ["17:55"]


def test_daily_bars_are_stamped_at_utc_midnight(monkeypatch):
    _serve(monkeypatch, [_bar("2026-11-27T05:00:00Z")])
    (bar,) = chart_feed._rows("AMD", "1D", datetime.now(UTC), 5)
    assert bar["date"] == "2026-11-27"
    assert datetime.fromtimestamp(bar["time"] / 1000, UTC) == datetime(2026, 11, 27, tzinfo=UTC)


def test_series_is_fetched_once_then_served_from_memory(monkeypatch):
    client = _serve(monkeypatch, [_bar(f"2026-11-{d:02d}T05:00:00Z", c=d) for d in range(2, 21)])
    newest = chart_feed._rows("AMD", "1D", datetime.now(UTC), 3)
    older = chart_feed._rows("AMD", "1D", datetime(2026, 11, 10, tzinfo=UTC), 2)  # paging back
    assert [b["close"] for b in newest] == [18, 19, 20]
    assert [b["close"] for b in older] == [9, 10]
    assert client.calls == 1


def test_live_prices_fill_what_the_delayed_tape_lacks(monkeypatch):
    def bar(t, o, h, low, c, v):
        return {"t": f"2026-11-23T{t}:00Z", "o": o, "h": h, "l": low, "c": c, "v": v}

    # Monday 10:22 New York. SIP has published up to the 10:05 bar; IEX has minutes up to 10:20.
    client = _Client([], iex=[bar("15:06", 10, 12, 9.5, 11, 5), bar("15:10", 11, 11.5, 10.8, 11.2, 3),
                              bar("15:11", 11.2, 11.9, 11.1, 11.8, 4), bar("15:20", 11.8, 12, 11.7, 11.9, 2)])
    monkeypatch.setattr(chart_feed, "AlpacaClient", lambda: client)
    sip = [chart_feed._bar(datetime(2026, 11, 23, 10, 5, tzinfo=chart_feed.NY), False, 10, 10.5, 9.8, 10.2, 5000)]
    out = with_live("AMD", "5", sip, datetime(2026, 11, 23, 15, 22, tzinfo=UTC))

    assert _hhmm(out) == ["15:05", "15:10", "15:20"]
    # the bar SIP already has: its open and full-tape volume stay, the range widens, the close is the newer one
    assert (out[0]["open"], out[0]["high"], out[0]["low"], out[0]["close"], out[0]["volume"]) == (10, 12, 9.5, 11, 5000)
    # bars only IEX has so far: built from its minutes, volume is IEX's own
    assert (out[1]["open"], out[1]["high"], out[1]["low"], out[1]["close"], out[1]["volume"]) == (11, 11.9, 10.8, 11.8, 7)
    assert out[1]["live"] and "live" not in out[0]
    assert len(sip) == 1  # the input is not modified


def test_no_live_overlay_when_the_market_is_closed(monkeypatch):
    client = _serve(monkeypatch, [])
    sip = [chart_feed._bar(datetime(2026, 11, 20, 15, 55, tzinfo=chart_feed.NY), False, 1, 1, 1, 1, 1)]
    assert with_live("AMD", "5", sip, datetime(2026, 11, 22, 15, 0, tzinfo=UTC)) == sip  # a Sunday
    assert client.calls == 0


def test_crypto_reads_coinbase_candles(monkeypatch):
    pages = [[[1796018700, 1.0, 3.0, 2.0, 2.5, 40.0], [1796018400, 1.0, 3.0, 2.0, 2.5, 7.0]], []]  # newest first

    class _Reply:
        status_code = 200

        def __init__(self, body):
            self.body = body

        def raise_for_status(self):
            pass

        def json(self):
            return self.body

    monkeypatch.setattr(chart_feed.httpx, "get", lambda *a, **k: _Reply(pages.pop(0) if pages else []))
    bars = chart_feed._rows("BTC-USD", "5", datetime.now(UTC), 10)
    assert [(b["open"], b["high"], b["low"], b["close"], b["volume"]) for b in bars] == [(2.0, 3.0, 1.0, 2.5, 7.0), (2.0, 3.0, 1.0, 2.5, 40.0)]
    assert chart_feed.bars("SF:BTC-USD", "1D", datetime.now(UTC), 10) == []  # no setup score for crypto


def test_surge_kinds():
    assert chart_feed.surge(1.5, 0.08, True, True, 90) is None          # not enough volume
    assert chart_feed.surge(3.0, -0.04, False, True, 90) == "selling"
    assert chart_feed.surge(3.0, 0.06, False, False, 90) == "buy"       # big up day, top momentum
    assert chart_feed.surge(3.0, 0.02, True, True, 90) == "buy"         # breakout in an uptrend
    assert chart_feed.surge(3.0, 0.02, True, False, 90) == "buying"     # breakout, but downtrend
    assert chart_feed.surge(3.0, 0.08, True, True, 40) == "buying"      # momentum not top 30%


def test_setup_state_flags_a_top_name_that_is_falling():
    assert chart_feed.state(95, 0.05) == "leap"
    assert chart_feed.state(95, -0.30) == "falling"  # the month the score skips
    assert chart_feed.state(50, -0.30) == "neutral"
    assert chart_feed.state(10, 0.10) == "weak"


def test_absolute_score_rises_with_momentum():
    rng = np.random.default_rng(0)
    spy = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.01, 260)))
    vol = np.full(260, 1e6)
    scores = [
        signals.absolute(signals.compute(100 * np.exp(np.cumsum(d + rng.normal(0, 0.01, 260))), vol, spy))["signal"]
        for d in (-0.003, 0.0, 0.003)
    ]
    assert scores == sorted(scores)
    assert all(1 <= s <= 99 for s in scores)

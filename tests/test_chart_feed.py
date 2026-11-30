"""Chart datafeed: session filtering, bar timestamps and the single-name setup score."""
from datetime import UTC, datetime

import numpy as np

from src import chart_feed
from src.score import signals


class _Client:
    def __init__(self, rows):
        self.rows = rows

    def stock_bars(self, symbol, timeframe, end, limit):
        return self.rows[-limit:]


def _bar(t: str, c: float = 10.0, v: float = 100.0) -> dict:
    return {"t": t, "o": c, "h": c, "l": c, "c": c, "v": v}


def test_intraday_keeps_regular_session_only(monkeypatch):
    rows = [_bar("2026-11-23T13:00:00Z"), _bar("2026-11-23T14:30:00Z"), _bar("2026-11-23T20:55:00Z"),
            _bar("2026-11-23T21:00:00Z")]  # 08:00, 09:30, 15:55, 16:00 New York
    monkeypatch.setattr(chart_feed, "AlpacaClient", lambda: _Client(rows))
    out = chart_feed._rows("AMD", "5", datetime.now(UTC), 10)
    assert [datetime.fromtimestamp(b["time"] / 1000, UTC).strftime("%H:%M") for b in out] == ["14:30", "20:55"]


def test_daily_bars_are_stamped_at_utc_midnight(monkeypatch):
    monkeypatch.setattr(chart_feed, "AlpacaClient", lambda: _Client([_bar("2026-11-27T05:00:00Z")]))
    (bar,) = chart_feed._rows("AMD", "1D", datetime.now(UTC), 5)
    assert bar["date"] == "2026-11-27"
    assert datetime.fromtimestamp(bar["time"] / 1000, UTC) == datetime(2026, 11, 27, tzinfo=UTC)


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

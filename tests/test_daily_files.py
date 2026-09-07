"""Regression tests for the daily-file negative cache and the iborrowdesk
circuit breaker — the two fixes that took a cold scan from ~4 min to <1 min."""
from __future__ import annotations

import time

import pytest

from src.data import _dailyfile, iborrowdesk


class _Resp:
    def __init__(self, status: int, text: str = ""):
        self.status_code = status
        self.text = text


def _patch_http(monkeypatch, responses):
    calls: list[str] = []

    def fake_get(url, **kwargs):
        calls.append(url)
        r = responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(_dailyfile.httpx, "get", fake_get)
    return calls


def test_missing_day_is_negative_cached(tmp_path, monkeypatch):
    path = tmp_path / "nasdaqth20260906.txt"
    calls = _patch_http(monkeypatch, [_Resp(302, "<html>redirect</html>")])

    assert _dailyfile.get_daily_file(path, "u", min_size=200) is None
    assert _dailyfile.missing_marker(path).exists()
    # second lookup must not touch the network
    assert _dailyfile.get_daily_file(path, "u", min_size=200) is None
    assert len(calls) == 1
    assert not path.exists()


def test_missing_marker_expires(tmp_path, monkeypatch):
    path = tmp_path / "CNMSshvol20260907.txt"
    body = "x" * 2000
    calls = _patch_http(monkeypatch, [_Resp(403, "denied"), _Resp(200, body)])

    assert _dailyfile.get_daily_file(path, "u", min_size=1000) is None
    marker = _dailyfile.missing_marker(path)
    old = time.time() - _dailyfile.MISSING_TTL - 1
    import os

    os.utime(marker, (old, old))
    assert _dailyfile.get_daily_file(path, "u", min_size=1000) == body
    assert path.exists() and not marker.exists()
    assert len(calls) == 2


def test_present_day_is_downloaded_once(tmp_path, monkeypatch):
    path = tmp_path / "nasdaqth20260904.txt"
    body = "Symbol|Name\n" + "A|x\n" * 100
    calls = _patch_http(monkeypatch, [_Resp(200, body)])

    assert _dailyfile.get_daily_file(path, "u", min_size=200) == body
    assert _dailyfile.get_daily_file(path, "u", min_size=200) == body
    assert len(calls) == 1


def test_network_error_is_not_remembered(tmp_path, monkeypatch):
    path = tmp_path / "nasdaqth20260903.txt"
    body = "x" * 500
    calls = _patch_http(monkeypatch, [ConnectionError("blip"), _Resp(200, body)])

    assert _dailyfile.get_daily_file(path, "u", min_size=200) is None
    assert not _dailyfile.missing_marker(path).exists()
    assert _dailyfile.get_daily_file(path, "u", min_size=200) == body
    assert len(calls) == 2


def test_iborrowdesk_circuit_opens_on_connection_failure(monkeypatch):
    store: dict[str, dict] = {}
    monkeypatch.setattr(
        iborrowdesk._cache, "get", lambda src, key, ttl: store.get(f"{src}/{key}")
    )
    monkeypatch.setattr(
        iborrowdesk._cache, "put", lambda src, key, val: store.__setitem__(f"{src}/{key}", val)
    )
    attempts: list[str] = []

    def dead_get(url, **kwargs):
        attempts.append(url)
        raise RuntimeError("connection reset")

    monkeypatch.setattr(iborrowdesk.curl_requests, "get", dead_get)

    with pytest.raises(iborrowdesk.DataUnavailable):
        iborrowdesk.fetch("GME", force_refresh=True)
    with pytest.raises(iborrowdesk.DataUnavailable, match="circuit open"):
        iborrowdesk.fetch("AMC", force_refresh=True)
    assert len(attempts) == 1
    assert f"iborrowdesk/{iborrowdesk.DOWN_KEY}" in store

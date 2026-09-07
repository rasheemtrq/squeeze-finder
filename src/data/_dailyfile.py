"""
Shared helper for "one file per trading day" sources (Nasdaq Reg SHO threshold
list, FINRA CNMS short-volume).

Both publishers answer with a non-404 status for days that have no file
(Nasdaq 302 → error page, FINRA 403), so a plain `raise_for_status` + retry
loop turned every weekend/holiday into 3 attempts plus backoff (~3.7 s) — and
because nothing remembered "no file that day", that cost was paid again for
EVERY ticker in the scan (~38 s/ticker for Reg SHO, ~17 s for FINRA).

This helper:
  • caches the raw file on disk (one download per day per process cluster)
  • writes a *negative* marker for missing days so they cost one request per
    MISSING_TTL, not one per ticker
  • serialises concurrent downloads of the same day so 16 scan workers don't
    all fetch the same file at startup
"""
from __future__ import annotations

import threading
import time
from typing import TYPE_CHECKING

import httpx

if TYPE_CHECKING:
    from pathlib import Path

MISSING_TTL = 6 * 3600  # re-check a missing day every 6h (today's file may land later)

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        lock = _locks.get(key)
        if lock is None:
            lock = _locks[key] = threading.Lock()
        return lock


def missing_marker(path: Path) -> Path:
    return path.with_name(path.name + ".missing")


def get_daily_file(
    path: Path,
    url: str,
    *,
    min_size: int,
    timeout: float = 15,
    headers: dict[str, str] | None = None,
) -> str | None:
    """Return the file text, or None when the publisher has no file for that day.

    Never retries: a missing day is the common case (weekends, holidays, not yet
    published) and both publishers answer in ~250 ms. Network errors return None
    WITHOUT writing the negative marker, so a transient blip isn't remembered.
    """
    marker = missing_marker(path)
    with _lock_for(str(path)):
        if path.exists() and path.stat().st_size > min_size:
            return path.read_text()
        if marker.exists() and time.time() - marker.stat().st_mtime < MISSING_TTL:
            return None
        try:
            r = httpx.get(url, timeout=timeout, headers=headers, follow_redirects=False)
        except Exception:
            return None
        if r.status_code == 200 and len(r.text) > min_size:
            path.write_text(r.text)
            marker.unlink(missing_ok=True)
            return r.text
        marker.touch()
        return None

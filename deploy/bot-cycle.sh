#!/usr/bin/env bash
#
# One paper-bot cycle on the VPS, invoked from /etc/cron.d/squeeze-finder-bots.
#
#   bot-cycle.sh <log-name> <cli-command> [args...]
#
# Runs `python -m src.cli <cli-command> [args...]` from the install dir and
# appends stdout/stderr to data/<log-name>.log (rotated by
# /etc/logrotate.d/squeeze-finder). `flock -n` skips a cycle while the previous
# one is still running, so a slow yfinance/Alpaca call can't stack 60-second
# scalp cycles on top of each other.
#
# Why the VPS and not the Mac launchd agents in scripts/: macOS TCC blocks
# launchd-spawned bash from reading ~/Documents (every run died with
# "Operation not permitted"), the Mac has to be awake, and the hosted API reads
# data/bot_trades.jsonl from *this* filesystem, so bots running here are the
# only ones the deployed /api/graph "brain" view ever sees.
set -uo pipefail

cd /opt/squeeze-finder || exit 1
name="$1"; shift
log="data/${name}.log"

exec 9>"data/.${name}.lock"
if ! flock -n 9; then
  echo "=== ${name} $(date -u '+%Y-%m-%dT%H:%M:%SZ') skipped — previous cycle still running ===" >> "$log"
  exit 0
fi

{
  echo "=== ${name} $(date -u '+%Y-%m-%dT%H:%M:%SZ') ==="
  NO_COLOR=1 TERM=dumb .venv/bin/python -m src.cli "$@"
  echo "=== exit $? $(date -u '+%H:%M:%S') ==="
} >> "$log" 2>&1

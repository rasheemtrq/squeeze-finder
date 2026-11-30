from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

DATA_DIR = ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
DEEPDIVE_DIR = DATA_DIR / "deepdives"
SCREEN_DIR = DATA_DIR / "screens"
IDEAS_LOG = DATA_DIR / "ideas.jsonl"

for d in (CACHE_DIR, DEEPDIVE_DIR, SCREEN_DIR):
    d.mkdir(parents=True, exist_ok=True)

FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY", "")
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
REDDIT_CLIENT_ID = os.getenv("REDDIT_CLIENT_ID", "")
REDDIT_CLIENT_SECRET = os.getenv("REDDIT_CLIENT_SECRET", "")
REDDIT_USER_AGENT = os.getenv("REDDIT_USER_AGENT", "python:squeeze-finder:0.1")

# Analyst-narrative models (OpenRouter), tried in order — first valid JSON wins.
# Defaults to FREE models that support JSON-mode output. Fallback ordering
# matters more here than with a paid model: free endpoints rate-limit and go
# offline, so a diverse chain (different providers) keeps narratives working.
# Override with OPENROUTER_MODELS=comma,separated,ids — e.g. set it back to
# "anthropic/claude-haiku-4.5" to use the paid model. Free models still require
# an OPENROUTER_API_KEY (a free OpenRouter account).
# Free model chain for all agentic LLM calls. Nov 29 2026 bench: particle-1
# ~2 s, ernie-flash ~3.5 s, Gemma 429s constantly; nemotron-3.5 dropped (~15 s and
# answers in prose, so it only ever turned a blip into a slow 502). Free slugs get retired (Nov 2026: qwen3-next and nemotron-3-super went
# paid-only and every narrative 502'd) — when that happens, pick replacements
# from https://openrouter.ai/api/v1/models (ids ending ":free" that list
# response_format). Free Gemma/Qwen are popular and 429 often, so the
# fallback frequently serves — that's expected. Override via OPENROUTER_MODELS
# (e.g. anthropic/claude-haiku-4.5 for a paid, always-on text model). All must
# support JSON-mode output. Needs an OPENROUTER_API_KEY.
_DEFAULT_OPENROUTER_MODELS = (
    "particle-ai/particle-1:free,"
    "baidu/ernie-5.5-flash-preview:free,"
    "google/gemma-4-31b-it:free"
)
OPENROUTER_MODELS = [
    m.strip()
    for m in os.getenv("OPENROUTER_MODELS", _DEFAULT_OPENROUTER_MODELS).split(",")
    if m.strip()
]
SEC_USER_AGENT = os.getenv("SEC_USER_AGENT", "squeeze-finder local")
ALPHAVANTAGE_API_KEY = os.getenv("ALPHAVANTAGE_API_KEY", "")

# ------------- Paper-trading bot (Alpaca) -------------
# PAPER ONLY. The bot uses the paper endpoint unless ALPACA_PAPER=false is set
# explicitly AND the runner is invoked with an explicit live flag (not enabled
# in this build). Free paper keys: https://alpaca.markets → Paper Trading.
ALPACA_API_KEY = os.getenv("ALPACA_API_KEY", "")
ALPACA_SECRET_KEY = os.getenv("ALPACA_SECRET_KEY", "")
ALPACA_PAPER = os.getenv("ALPACA_PAPER", "true").lower() != "false"  # default: paper
BOT_TRADES_LOG = DATA_DIR / "bot_trades.jsonl"

# Hard risk caps — checked before every order. Override via env.
BOT_PARAMS = {
    "risk_pct_per_trade": float(os.getenv("BOT_RISK_PCT", "1.0")),       # % equity risked/trade (= premium for long calls)
    "max_open_positions": int(os.getenv("BOT_MAX_POSITIONS", "5")),
    "max_daily_loss_pct": float(os.getenv("BOT_MAX_DAILY_LOSS_PCT", "3.0")),
    "max_deploy_pct": float(os.getenv("BOT_MAX_DEPLOY_PCT", "20.0")),    # total premium-at-risk cap
    "min_setup_score": float(os.getenv("BOT_MIN_SCORE", "50")),
    "option_tp_pct": float(os.getenv("BOT_OPTION_TP_PCT", "100")),       # take profit at +100% premium
    "option_sl_pct": float(os.getenv("BOT_OPTION_SL_PCT", "50")),        # stop at -50% premium
    "time_stop_dte": int(os.getenv("BOT_TIME_STOP_DTE", "7")),          # close at <= 7 DTE (theta cliff)
    "default_equity": float(os.getenv("BOT_DEFAULT_EQUITY", "100000")),  # dry-run sizing when no Alpaca account
}

# ------------- Spot-crypto momentum bot (Alpaca) -------------
# PAPER ONLY, same paper account + AlpacaClient as the options bot. Spot crypto
# is plain long exposure (no leverage / liquidation / funding), so risk is
# defined: max loss = notional bought. Sizing is risk-normalized to the ATR/
# volume stop. Crypto trades 24/7 — the crypto runner has no market-hours gate.
# Candidate universe: liquid USD-quoted majors; intersected with Alpaca's live
# tradable set at runtime and skipped if yfinance lacks history.
CRYPTO_UNIVERSE = [
    "BTC/USD", "ETH/USD", "SOL/USD", "AVAX/USD", "LINK/USD", "LTC/USD",
    "BCH/USD", "UNI/USD", "AAVE/USD", "DOGE/USD", "XRP/USD", "DOT/USD",
    "MKR/USD", "CRV/USD", "XTZ/USD", "GRT/USD", "SHIB/USD", "YFI/USD",
    "SUSHI/USD", "BAT/USD",
]

# Hard risk caps for the crypto bot — checked before every order. Override via env.
CRYPTO_BOT_PARAMS = {
    "risk_pct_per_trade": float(os.getenv("CRYPTO_RISK_PCT", "1.0")),        # % equity risked to the stop
    "max_open_positions": int(os.getenv("CRYPTO_MAX_POSITIONS", "5")),
    "max_daily_loss_pct": float(os.getenv("CRYPTO_MAX_DAILY_LOSS_PCT", "5.0")),
    "max_deploy_pct": float(os.getenv("CRYPTO_MAX_DEPLOY_PCT", "30.0")),     # total notional-at-risk cap
    "max_position_pct": float(os.getenv("CRYPTO_MAX_POSITION_PCT", "10.0")), # per-name notional cap
    "min_setup_score": float(os.getenv("CRYPTO_MIN_SCORE", "55")),          # momentum composite floor
    "time_stop_days": int(os.getenv("CRYPTO_TIME_STOP_DAYS", "21")),        # close after N days held
    "min_notional": float(os.getenv("CRYPTO_MIN_NOTIONAL", "10")),          # skip orders below this
    "default_equity": float(os.getenv("CRYPTO_DEFAULT_EQUITY", "100000")),  # dry-run sizing fallback
}

# ------------- Intraday crypto SCALP bot (Alpaca) -------------
# PAPER ONLY, same account. Fast intraday momentum on 1-minute bars: holds
# minutes, fires every ~60s. The hard constraint is COST — Alpaca crypto is
# 0.15%/0.25% maker/taker, so a market round-trip is ~0.5% before spread. Targets
# must clear that, and every outcome is logged NET of fees+spread so paper P&L is
# honest. Exits trigger on the gross move but are recorded net.
SCALP_PARAMS = {
    "risk_pct_per_trade": float(os.getenv("SCALP_RISK_PCT", "0.5")),        # tighter risk; more trades
    "max_open_positions": int(os.getenv("SCALP_MAX_POSITIONS", "3")),
    "max_daily_loss_pct": float(os.getenv("SCALP_MAX_DAILY_LOSS_PCT", "4.0")),
    "max_deploy_pct": float(os.getenv("SCALP_MAX_DEPLOY_PCT", "40.0")),
    "max_position_pct": float(os.getenv("SCALP_MAX_POSITION_PCT", "15.0")),
    "min_score": float(os.getenv("SCALP_MIN_SCORE", "60")),                 # entry score floor (0-100)
    "tp_pct": float(os.getenv("SCALP_TP_PCT", "2.0")),                      # gross take-profit %
    "sl_pct": float(os.getenv("SCALP_SL_PCT", "1.0")),                      # gross stop %
    "time_stop_minutes": int(os.getenv("SCALP_TIME_STOP_MIN", "45")),      # bail if neither hit
    "min_atr_pct": float(os.getenv("SCALP_MIN_ATR_PCT", "0.15")),          # 1-min ATR floor so TP is reachable
    "bars_lookback": int(os.getenv("SCALP_BARS", "60")),                   # 1-min bars per signal
    "taker_fee_pct": float(os.getenv("SCALP_TAKER_FEE_PCT", "0.25")),      # per side; round-trip = 2x
    "min_notional": float(os.getenv("SCALP_MIN_NOTIONAL", "10")),
    "default_equity": float(os.getenv("SCALP_DEFAULT_EQUITY", "100000")),
}

# ------------- Swing-share bot (Alpaca equities) -------------
# PAPER ONLY, same account. Buys actual SHARES on the swing scanner's setups
# (Stage-2 trend + volume breakout + RS vs SPY), sized to the trade plan's ATR/
# structural stop, held for weeks with R-multiple targets. Trades during regular
# hours only (the runner gates on the Alpaca clock). This is the stock strategy;
# the options-on-squeeze bot is retired.
SWING_BOT_PARAMS = {
    "risk_pct_per_trade": float(os.getenv("SWING_RISK_PCT", "1.0")),        # % equity risked to the stop
    "max_open_positions": int(os.getenv("SWING_MAX_POSITIONS", "8")),
    "max_daily_loss_pct": float(os.getenv("SWING_MAX_DAILY_LOSS_PCT", "4.0")),
    "max_deploy_pct": float(os.getenv("SWING_MAX_DEPLOY_PCT", "80.0")),     # shares = defined exposure; can run high
    "max_position_pct": float(os.getenv("SWING_MAX_POSITION_PCT", "15.0")),
    "min_setup_score": float(os.getenv("SWING_MIN_SCORE", "55")),
    "time_stop_days": int(os.getenv("SWING_TIME_STOP_DAYS", "40")),         # ~8 weeks max hold
    "min_notional": float(os.getenv("SWING_MIN_NOTIONAL", "10")),
    "scan_limit": int(os.getenv("SWING_SCAN_LIMIT", "40")),
    "default_equity": float(os.getenv("SWING_DEFAULT_EQUITY", "100000")),
}

CACHE_TTL = {
    "prices_intraday": 300,
    "prices_eod": 86400,
    "fundamentals": 604800,
    "si": 86400 * 3,
    "options": 900,
    "stocktwits": 600,
    "earnings": 21600,
    "finra": 21600,
}

STALE_THRESHOLD_DAYS = {
    "si": 20,
    "prices": 1,
    "options": 1 / 24,
    "stocktwits": 1 / 24,
    "earnings": 1,
}

DEFAULT_WEIGHTS = {
    "sentiment": 0.30,
    "options": 0.25,
    "si": 0.20,
    "ta": 0.15,
    "catalyst": 0.10,
}

DEFAULT_UNIVERSE = [
    "GME", "AMC", "BBAI", "SOFI", "PLTR", "HOOD",
    "MARA", "RIOT", "CLSK",
    "CVNA", "WOLF", "UPST",
    "RKLB", "ASTS",
    "IONQ",
    "MSTR", "COIN",
    "ARCT",
    "SMCI", "IREN",
]

# Concurrency for fetching the ~10-12 data sources *inside* one ticker.
# Small value to avoid hammering yfinance (the main throttle) while still
# overlapping I/O for StockTwits, EDGAR, Finnhub, etc.
INNER_FETCH_CONCURRENCY = 5

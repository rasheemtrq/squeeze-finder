// Advanced Charts datafeed over the backend's /api/chart endpoints, plus the
// "SF Setups" indicator. Typed loosely on purpose: the library's .d.ts is
// licensed and stays out of the repo together with the library itself.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { API_BASE } from "./api";

const RESOLUTIONS = ["1", "5", "15", "30", "60", "240", "1D", "1W", "1M"];
const SCORE_PREFIX = "SF:"; // synthetic series: close = the stock's 0-100 setup score
const POLL_MS = 30_000; // bars are 15 minutes delayed, so polling is plenty

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type SetupDay = {
  date: string;
  time: number;
  signal: number;
  mom: number;
  resmom: number;
  volshock: number;
  mom_ret: number;
  ret_1m: number;
  rv: number;
  rvol: number | null;
  squeeze_watch: boolean;
};

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API_BASE}/api/chart/${path}`, { cache: "no-store" });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
  return r.json();
}

/** "NASDAQ:AMD" → "AMD" */
export const bareTicker = (s: string) => s.split(":").pop()!.toUpperCase();

export const fetchSetup = (symbol: string, days = 1) =>
  get<{ ticker: string; days: SetupDay[] }>(`setup/${encodeURIComponent(symbol)}?days=${days}`).then((d) => d.days);

const bars = (ticker: string, resolution: string, to: number, countback: number) =>
  get<{ bars: Bar[] }>(
    `bars?symbol=${encodeURIComponent(ticker)}&resolution=${resolution}&to=${to}&countback=${countback}`,
  ).then((d) => d.bars);

export function createDatafeed() {
  const newest = new Map<string, number>(); // "ticker|resolution" → time of the newest bar served
  const timers = new Map<string, ReturnType<typeof setInterval>>();

  return {
    onReady: (cb: any) =>
      setTimeout(() => cb({ supported_resolutions: RESOLUTIONS, supports_marks: true })),

    searchSymbols: (input: string, _exchange: string, _type: string, onResult: any) =>
      get<{ results: { symbol: string; name: string; exchange: string }[] }>(`search?q=${encodeURIComponent(input)}`)
        .then((d) =>
          onResult(
            d.results.map((a) => ({
              symbol: a.symbol, full_name: a.symbol, ticker: a.symbol,
              description: a.name, exchange: a.exchange, type: "stock",
            })),
          ),
        )
        .catch(() => onResult([])),

    resolveSymbol: (name: string, onResolve: any, onError: any) => {
      const upper = name.toUpperCase();
      const score = upper.startsWith(SCORE_PREFIX);
      const ticker = score ? upper : bareTicker(upper);
      get<{ symbol: string; name: string; exchange: string }>(`symbol?symbol=${encodeURIComponent(ticker)}`)
        .then((a) =>
          onResolve({
            name: a.symbol, ticker: a.symbol, full_name: a.symbol,
            description: score ? `${a.name}: setup score` : a.name,
            type: score ? "index" : "stock",
            exchange: a.exchange, listed_exchange: a.exchange,
            session: "0930-1600", timezone: "America/New_York",
            minmov: 1, pricescale: 100, format: "price",
            has_intraday: true, intraday_multipliers: ["1", "5", "15", "30"],
            has_daily: true, daily_multipliers: ["1"], has_weekly_and_monthly: false,
            supported_resolutions: RESOLUTIONS,
            visible_plots_set: score ? "c" : "ohlcv", volume_precision: 0,
            data_status: "delayed_streaming", delay: 900,
          }),
        )
        .catch((e) => onError(String(e.message ?? e)));
    },

    getBars: (info: any, resolution: string, period: { to: number; countBack: number }, onResult: any, onError: any) =>
      bars(info.ticker, resolution, period.to, period.countBack)
        .then((rows) => {
          if (rows.length) {
            const key = `${info.ticker}|${resolution}`;
            newest.set(key, Math.max(newest.get(key) ?? 0, rows[rows.length - 1].time));
          }
          onResult(rows, { noData: rows.length === 0 });
        })
        .catch((e) => onError(String(e.message ?? e))),

    subscribeBars: (info: any, resolution: string, onTick: (b: Bar) => void, guid: string) => {
      const key = `${info.ticker}|${resolution}`;
      timers.set(
        guid,
        setInterval(async () => {
          try {
            for (const b of await bars(info.ticker, resolution, Math.floor(Date.now() / 1000), 2)) {
              if (b.time >= (newest.get(key) ?? 0)) {
                newest.set(key, b.time);
                onTick(b);
              }
            }
          } catch {} // transient: the next poll retries
        }, POLL_MS),
      );
    },

    unsubscribeBars: (guid: string) => {
      clearInterval(timers.get(guid));
      timers.delete(guid);
    },

    // Squeeze-watch days as marks above the daily bars.
    getMarks: (info: any, from: number, to: number, onData: any, resolution: string) => {
      if (resolution !== "1D" || info.ticker.startsWith(SCORE_PREFIX)) return;
      const days = Math.min(2772, Math.ceil((Date.now() / 1000 - from) / 86400) + 5);
      fetchSetup(info.ticker, days)
        .then((rows) =>
          onData(
            rows
              .filter((d) => d.squeeze_watch && d.time / 1000 >= from && d.time / 1000 <= to)
              .map((d) => ({
                id: d.date, time: d.time / 1000, color: "yellow", label: "S", labelFontColor: "#000000", minSize: 18,
                text: `Squeeze watch: closed above its 20-day high on ${d.rvol?.toFixed(1)}× average volume. Check short interest before buying short-dated calls.`,
              })),
          ),
        )
        .catch(() => {});
    },
  };
}

export const SF_STUDY = "SF Setups";

/** The setup score as a chart indicator: it plots the stock's "SF:" series in its own pane. */
export function customIndicators(PineJS: any) {
  return Promise.resolve([
    {
      name: SF_STUDY,
      metainfo: {
        _metainfoVersion: 53,
        id: "SFSetups@tv-basicstudies-1",
        description: SF_STUDY,
        shortDescription: SF_STUDY,
        is_price_study: false,
        isCustomIndicator: true,
        format: { type: "price", precision: 0 },
        plots: [{ id: "score", type: "line" }],
        styles: { score: { title: "Score", histogramBase: 0 } },
        bands: [
          { id: "leap", name: "LEAP setup (70+)" },
          { id: "weak", name: "Weak (20 or less)" },
        ],
        defaults: {
          styles: { score: { linestyle: 0, linewidth: 2, plottype: 0, trackPrice: false, color: "#27c98b" } },
          bands: [
            { color: "#27c98b", linestyle: 2, linewidth: 1, visible: true, value: 70 },
            { color: "#f0616d", linestyle: 2, linewidth: 1, visible: true, value: 20 },
          ],
          inputs: {},
        },
        inputs: [],
      },
      constructor: function (this: any) {
        this.init = function (context: any) {
          context.new_sym(SCORE_PREFIX + bareTicker(PineJS.Std.ticker(context)), PineJS.Std.period(context));
        };
        this.main = function (context: any) {
          context.select_sym(0);
          const mainTime = context.new_var(context.symbol.time);
          context.select_sym(1);
          const scoreTime = context.new_var(context.symbol.time);
          const score = context.new_var(PineJS.Std.close(context));
          const aligned = score.adopt(scoreTime, mainTime, 1);
          context.select_sym(0);
          return [aligned];
        };
      },
    },
  ]);
}

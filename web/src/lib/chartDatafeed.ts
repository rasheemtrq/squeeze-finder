// Advanced Charts datafeed over the backend's /api/chart endpoints, plus the
// "SF Setups" indicator. Typed loosely on purpose: the library's .d.ts is
// licensed and stays out of the repo together with the library itself.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { API_BASE } from "./api";

const RESOLUTIONS = ["1", "5", "15", "30", "60", "240", "1D", "1W", "1M"];
// Synthetic series for our indicators, by ticker prefix: the close is the stock's
// 0-100 setup score ("SF:") or the index of that day's setup state in STATES ("SFZ:").
const SCORE_PREFIX = "SF:", ZONE_PREFIX = "SFZ:";
const isSynthetic = (ticker: string) => ticker.startsWith(SCORE_PREFIX) || ticker.startsWith(ZONE_PREFIX);
export const STATES = ["leap", "falling", "neutral", "weak"] as const;
export type SetupState = (typeof STATES)[number];
export type Surge = "buy" | "buying" | "selling";

/** The chart's volume bubbles: colour by kind, size by how many times normal volume. */
export const SURGES: Record<Surge, { label: string; color: string; fill: string; why: string }> = {
  buy: {
    label: "Buy setup", color: "#27c98b", fill: "rgba(39, 201, 139, 0.85)",
    why: "Big up day or breakout on heavy volume, in a top-30% momentum stock. Since 2017 these gained 25%+ over 3 months three times as often as an average day, but only half beat the market at all.",
  },
  buying: {
    label: "Buying surge", color: "#3773f5", fill: "rgba(55, 115, 245, 0.55)",
    why: "Up day on heavy volume without the momentum or breakout behind it: a weaker edge.",
  },
  selling: {
    label: "Selling surge", color: "#f0616d", fill: "rgba(240, 97, 109, 0.5)",
    why: "Down day on heavy volume. No edge either way on its own.",
  },
};
const bubbleSize = (rvol: number) => Math.round(Math.min(32, 6 + 5 * rvol)); // 2x 16px, 3x 21px, 5x+ 31px
const RUN_GAP = 3; // daily: surges this many sessions apart or closer share one bubble

/**
 * Every surge is its own bubble; surges close together (a few sessions apart on a daily chart,
 * the same bar on weekly/monthly) share their cluster's first bar, where the library stacks
 * them in a column instead of piling them up side by side.
 */
function bubbles(rows: SetupDay[], resolution: string) {
  const bucket = (d: SetupDay, i: number) => {
    if (resolution.endsWith("M")) return d.date.slice(0, 7);
    if (resolution.endsWith("W")) {
      const t = new Date(`${d.date}T00:00:00Z`);
      t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); // that week's Monday
      return t.toISOString().slice(0, 10);
    }
    return i;
  };
  const groups: { key: string | number; last: number; days: SetupDay[] }[] = [];
  rows.forEach((d, i) => {
    if (!d.surge || !d.rvol) return;
    const key = bucket(d, i), g = groups[groups.length - 1];
    const same = g && (typeof key === "number" ? i - g.last <= RUN_GAP : key === g.key);
    if (same) {
      g.days.push(d);
      g.last = i;
    } else groups.push({ key, last: i, days: [d] });
  });
  return groups.flatMap(({ days }) =>
    days.map((d) => {
      const k = SURGES[d.surge!];
      return {
        id: d.date, time: days[0].time / 1000,
        label: d.rvol! >= 3 ? `${Math.round(d.rvol!)}` : "",
        color: { border: k.color, background: k.fill }, labelFontColor: "#ffffff", minSize: bubbleSize(d.rvol!),
        text: `${k.label}, ${d.date}: ${d.rvol!.toFixed(1)}× normal volume, ${d.ret_1d >= 0 ? "+" : ""}${(d.ret_1d * 100).toFixed(1)}% on the day.\n\n${k.why}`,
      };
    }),
  );
}

const POLL_MS = 15_000; // the backend refreshes a series at most every 15 s

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type SetupDay = {
  date: string;
  time: number;
  state: SetupState;
  signal: number;
  mom: number;
  resmom: number;
  volshock: number;
  mom_ret: number;
  ret_1m: number;
  rv: number;
  rvol: number | null;
  ret_1d: number;
  surge: Surge | null;
};

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API_BASE}/api/chart/${path}`, { cache: "no-store" });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
  return r.json();
}

export type SymbolHit = { symbol: string; name: string; exchange: string };
export const searchSymbols = (q: string) =>
  get<{ results: SymbolHit[] }>(`search?q=${encodeURIComponent(q)}`).then((d) => d.results);

/** "BTC-USD", also behind the score prefix */
export const isCrypto = (symbol: string) => symbol.endsWith("-USD");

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
      const ticker = isSynthetic(upper) ? upper : bareTicker(upper);
      type Asset = { symbol: string; name: string; exchange: string; kind: "stock" | "crypto" | "score"; pricescale: number };
      get<Asset>(`symbol?symbol=${encodeURIComponent(ticker)}`)
        .then((a) => {
          const crypto = isCrypto(a.symbol);
          onResolve({
            name: a.symbol, ticker: a.symbol, full_name: a.symbol,
            description: a.kind === "score" ? `${a.name}: setup score` : a.name,
            type: a.kind === "score" ? "index" : a.kind,
            exchange: a.exchange, listed_exchange: a.exchange,
            session: crypto ? "24x7" : "0930-1600", timezone: crypto ? "Etc/UTC" : "America/New_York",
            minmov: 1, pricescale: a.pricescale, format: "price",
            // what the backend serves natively; the library builds the other intervals from these
            has_intraday: true, intraday_multipliers: crypto ? ["1", "5", "15", "60"] : ["1", "5", "15", "30"],
            has_daily: true, daily_multipliers: ["1"], has_weekly_and_monthly: false,
            supported_resolutions: RESOLUTIONS,
            visible_plots_set: a.kind === "score" ? "c" : "ohlcv", volume_precision: crypto ? 2 : 0,
            data_status: "streaming", // stocks: real-time IEX prices over the 15-minute-delayed full tape
          });
        })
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

    // Volume surges as bubbles above the bars (daily and longer: the library folds them into weekly bars).
    getMarks: (info: any, from: number, to: number, onData: any, resolution: string) => {
      if (/^\d+$/.test(resolution) || isSynthetic(info.ticker) || isCrypto(info.ticker)) return;
      const days = Math.min(2772, Math.ceil((Date.now() / 1000 - from) / 86400) + 5);
      fetchSetup(info.ticker, days)
        .then((rows) => onData(bubbles(rows, resolution).filter((m) => m.time >= from && m.time <= to)))
        .catch(() => {});
    },
  };
}

export const ZONES_STUDY = "Setup zones";
export const RANK_STUDY = "Momentum rank";
const GREEN = "#27c98b", RED = "#f0616d";

/** A study that plots one of the stock's synthetic series, aligned to the chart's own bars. */
function synthetic(PineJS: any, prefix: string) {
  return function (this: any) {
    this.init = function (context: any) {
      context.new_sym(prefix + bareTicker(PineJS.Std.ticker(context)), PineJS.Std.period(context));
    };
    this.main = function (context: any) {
      context.select_sym(0);
      const mainTime = context.new_var(context.symbol.time);
      context.select_sym(1);
      const scoreTime = context.new_var(context.symbol.time);
      const value = context.new_var(PineJS.Std.close(context));
      const aligned = value.adopt(scoreTime, mainTime, 1);
      context.select_sym(0);
      return [aligned];
    };
  };
}

export function customIndicators(PineJS: any) {
  return Promise.resolve([
    // The default: the setup state shaded onto the price chart itself.
    {
      name: ZONES_STUDY,
      metainfo: {
        _metainfoVersion: 53,
        id: "SFZones@tv-basicstudies-1",
        description: ZONES_STUDY,
        shortDescription: "Setup: green strong year · amber falling now · red weak",
        is_price_study: true,
        isCustomIndicator: true,
        format: { type: "inherit" },
        plots: [{ id: "zone", type: "bg_colorer", palette: "zones" }],
        palettes: {
          zones: {
            colors: {
              0: { name: "LEAP setup: top 30% on momentum" },
              1: { name: "Strong year, but down 20%+ in the last month" },
              2: { name: "Neutral" },
              3: { name: "Weak: bottom 20% on momentum" },
            },
          },
        },
        defaults: {
          palettes: {
            zones: {
              colors: {
                0: { color: "rgba(39, 201, 139, 0.13)", width: 1, style: 0 },
                1: { color: "rgba(244, 198, 87, 0.16)", width: 1, style: 0 },
                2: { color: "rgba(0, 0, 0, 0)", width: 1, style: 0 },
                3: { color: "rgba(240, 97, 109, 0.14)", width: 1, style: 0 },
              },
            },
          },
          inputs: {},
        },
        inputs: [],
      },
      constructor: synthetic(PineJS, ZONE_PREFIX),
    },
    // Optional (Indicators menu): the 0-100 rank itself as a line in its own pane.
    {
      name: RANK_STUDY,
      metainfo: {
        _metainfoVersion: 53,
        id: "SFSetups@tv-basicstudies-1",
        description: RANK_STUDY,
        shortDescription: "Momentum rank (0-100 vs ~500 stocks)",
        is_price_study: false,
        isCustomIndicator: true,
        format: { type: "price", precision: 0 },
        plots: [{ id: "score", type: "line" }],
        styles: { score: { title: "Rank", histogramBase: 0 } },
        // the 0 and 100 rails also pin the pane's auto-scale to the full range
        bands: [
          { id: "leap", name: "LEAP setup (70+)" },
          { id: "weak", name: "Weak (20 or less)" },
          { id: "max", name: "Highest (100)" },
          { id: "min", name: "Lowest (0)" },
        ],
        defaults: {
          styles: { score: { linestyle: 0, linewidth: 2, plottype: 0, trackPrice: false, color: GREEN } },
          bands: [
            { color: GREEN, linestyle: 2, linewidth: 1, visible: true, value: 70 },
            { color: RED, linestyle: 2, linewidth: 1, visible: true, value: 20 },
            { color: "#32353d", linestyle: 0, linewidth: 1, visible: true, value: 100 },
            { color: "#32353d", linestyle: 0, linewidth: 1, visible: true, value: 0 },
          ],
          inputs: {},
        },
        inputs: [],
      },
      constructor: synthetic(PineJS, SCORE_PREFIX),
    },
  ]);
}

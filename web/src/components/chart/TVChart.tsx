"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { fmtPrice } from "./lists";
import { bareTicker, createDatafeed, customIndicators, RANK_STUDY, ZONES_STUDY } from "@/lib/chartDatafeed";

declare global {
  interface Window {
    TradingView?: any;
  }
}

// Served by the backend through the /charting_library rewrite (see next.config.ts).
const LIBRARY_PATH = "/charting_library/";
// globals.css tokens, repeated because the chart lives in its own iframe
const SURFACE = "#141519", SURFACE_2 = "#1e2025", MUTED = "#8a919e", ACCENT = "#3773f5", UP = "#27c98b", DOWN = "#f0616d";
const LOOK = {
  "paneProperties.backgroundType": "solid",
  "paneProperties.background": SURFACE,
  "paneProperties.vertGridProperties.color": SURFACE_2,
  "paneProperties.horzGridProperties.color": SURFACE_2,
  "scalesProperties.textColor": MUTED,
  "mainSeriesProperties.candleStyle.upColor": UP,
  "mainSeriesProperties.candleStyle.borderUpColor": UP,
  "mainSeriesProperties.candleStyle.wickUpColor": UP,
  "mainSeriesProperties.candleStyle.downColor": DOWN,
  "mainSeriesProperties.candleStyle.borderDownColor": DOWN,
  "mainSeriesProperties.candleStyle.wickDownColor": DOWN,
};
const CSS_VARS = {
  "--tv-color-platform-background": SURFACE,
  "--tv-color-pane-background": SURFACE,
  "--tv-color-toolbar-button-background-hover": SURFACE_2,
  "--tv-color-toolbar-button-background-expanded": SURFACE_2,
  "--tv-color-toolbar-button-text": MUTED,
  "--tv-color-toolbar-button-text-active": ACCENT,
  "--tv-color-item-active-text": ACCENT,
  "--tv-color-toolbar-toggle-button-background-active": ACCENT,
  "--tv-color-popup-background": SURFACE_2,
};

/** Where a chart records which default indicators it has been given (see onChartReady). */
export const lookKey = (storageKey: string) => `${storageKey}:look`;
const DEFAULT_INDICATORS = "bubbles";

let library: Promise<void> | null = null;
function loadLibrary(): Promise<void> {
  library ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `${LIBRARY_PATH}charting_library.standalone.js`;
    s.onload = () => resolve();
    s.onerror = () => {
      library = null;
      reject(new Error("charting library not found"));
    };
    document.head.appendChild(s);
  });
  return library;
}

/**
 * One Advanced Charts widget. Drawings and indicators auto-save to localStorage
 * under `storageKey`; symbol and interval are controlled by the parent.
 */
export function TVChart({
  storageKey,
  symbol,
  interval,
  onChange,
  onFocus,
}: {
  storageKey: string;
  symbol: string;
  interval: string;
  onChange: (next: { symbol?: string; interval?: string }) => void;
  onFocus: () => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const widget = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlers = useRef({ onChange, onFocus });
  handlers.current = { onChange, onFocus };
  const initial = useRef({ symbol, interval });

  const [quote, setQuote] = useState<Quote | null>(null);

  useEffect(() => {
    let dead = false;
    let quoteTimer: ReturnType<typeof setInterval> | undefined;
    loadLibrary()
      .then(() => {
        if (dead || !el.current) return;
        let saved: object | undefined;
        try {
          saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? undefined;
        } catch {}
        const w = new window.TradingView.widget({
          container: el.current,
          library_path: LIBRARY_PATH,
          datafeed: createDatafeed(),
          symbol: initial.current.symbol,
          interval: initial.current.interval,
          locale: "en",
          timezone: "America/New_York",
          theme: "dark",
          autosize: true,
          saved_data: saved,
          auto_save_delay: 2,
          custom_indicators_getter: customIndicators,
          disabled_features: ["header_saveload"],
          custom_css_url: "/tv-chart.css",
          loading_screen: { backgroundColor: SURFACE, foregroundColor: ACCENT },
          overrides: LOOK,
          // rgba, not 8-digit hex: the library's colour parser rejects #rrggbbaa
          studies_overrides: { "volume.volume.color.0": "rgba(240, 97, 109, 0.5)", "volume.volume.color.1": "rgba(39, 201, 139, 0.5)" },
        });
        widget.current = w;
        w.onChartReady(() => {
          if (dead) return;
          for (const [k, v] of Object.entries(CSS_VARS)) w.setCSSCustomProperty(k, v);
          w.applyOverrides(LOOK); // a saved layout carries its own colours: keep the look current
          const chart = w.activeChart();
          // A saved layout can carry a hand-dragged price scale: start every pane fitted to its data.
          for (const pane of chart.getPanes()) pane.getMainSourcePriceScale()?.setAutoScale(true);
          // The volume bubbles come with the datafeed, so a chart needs no indicator of ours by default.
          // Charts saved with the earlier shading or score pane get it removed once.
          if (localStorage.getItem(lookKey(storageKey)) !== DEFAULT_INDICATORS) {
            for (const x of chart.getAllStudies() as { id: string; name: string }[])
              if ([ZONES_STUDY, RANK_STUDY, "SF Setups"].includes(x.name)) chart.removeEntity(x.id);
            localStorage.setItem(lookKey(storageKey), DEFAULT_INDICATORS);
          }
          chart.onSymbolChanged().subscribe(null, () => handlers.current.onChange({ symbol: bareTicker(chart.symbol()) }));
          chart.onIntervalChanged().subscribe(null, (i: string) => handlers.current.onChange({ interval: i }));
          w.subscribe("mouse_down", () => handlers.current.onFocus());
          w.subscribe("onAutoSaveNeeded", () =>
            w.save((state: object) => {
              try {
                localStorage.setItem(storageKey, JSON.stringify(state));
              } catch {} // storage full: keep charting, lose only this save
            }),
          );
          // exportData throws until the time scale has points (right after a switch): the next event or retry catches up
          const refresh = () => quoteOf(chart).then((q) => !dead && setQuote(q)).catch(() => {});
          chart.onDataLoaded().subscribe(null, refresh);
          chart.onVisibleRangeChanged().subscribe(null, refresh);
          chart.onSymbolChanged().subscribe(null, () => setQuote(null));
          // switching to a resolution built from bars already loaded fires no data event
          chart.onIntervalChanged().subscribe(null, () => [300, 1000, 2500].forEach((ms) => setTimeout(refresh, ms)));
          quoteTimer = setInterval(refresh, 15_000); // the datafeed polls new bars every 15 s
          refresh();
          setReady(true);
        });
      })
      .catch((e) => !dead && setError((e as Error).message));
    return () => {
      dead = true;
      clearInterval(quoteTimer);
      setReady(false);
      widget.current?.remove();
      widget.current = null;
    };
  }, [storageKey]);

  // Parent → chart (watchlist click, synced sibling, restored tab).
  useEffect(() => {
    if (!ready) return;
    const chart = widget.current.activeChart();
    if (bareTicker(chart.symbol()) !== symbol) chart.setSymbol(symbol);
    if (chart.resolution() !== interval) chart.setResolution(interval);
  }, [ready, symbol, interval]);

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-1 text-center px-6">
        <div className="text-sm text-[var(--danger-fg)]">chart unavailable</div>
        <div className="text-xs text-[var(--muted)]">
          {error}. The backend serves it from <span className="mono">data/charting_library</span>.
        </div>
      </div>
    );
  }
  const up = (quote?.change ?? 0) >= 0;
  return (
    <div className="h-full w-full flex flex-col">
      <div className="flex items-baseline gap-3 px-4 pt-3 pb-1 min-h-11 tabular-nums">
        <span className="text-sm font-semibold text-[var(--muted)]">{symbol}</span>
        {quote && (
          <>
            <span className="text-2xl font-semibold">{fmtPrice(quote.last)}</span>
            <span className={clsx("text-sm font-medium", up ? "text-[var(--success-fg)]" : "text-[var(--danger-fg)]")}>
              {up ? "+" : ""}{quote.change.toFixed(quote.last < 1 ? 4 : 2)} ({up ? "+" : ""}{quote.pct.toFixed(2)}%)
            </span>
            <span className="text-xs text-[var(--muted)]">{quote.label}</span>
          </>
        )}
      </div>
      <div ref={el} className="flex-1 min-h-0 w-full" />
    </div>
  );
}

type Quote = { last: number; change: number; pct: number; label: string };

/** Last price and its change across the bars in view: the close before the first visible bar → the latest close. */
async function quoteOf(chart: any): Promise<Quote | null> {
  const { schema, data } = await chart.exportData({ includedStudies: [], includeTime: true });
  const col = (name: string) => schema.findIndex((f: { type?: string; sourceType?: string; plotTitle?: string }) =>
    name === "time" ? f.type === "time" : f.plotTitle?.toLowerCase() === name);
  const [t, o, c] = [col("time"), col("open"), col("close")];
  const rows = (data as Float64Array[]).filter((r) => Number.isFinite(r[c]));
  if (!rows.length || t < 0 || c < 0) return null;
  const { from } = chart.getVisibleRange();
  const first = rows.findIndex((r) => r[t] >= from);
  const base = first > 0 ? rows[first - 1][c] : rows[Math.max(first, 0)][o];
  const last = rows[rows.length - 1][c];
  const start = first >= 0 ? rows[first][t] : rows[0][t];
  return { last, change: last - base, pct: ((last - base) / base) * 100, label: `past ${span(rows[rows.length - 1][t] - start)}` };
}

function span(seconds: number): string {
  const units: [number, string][] = [[365 * 86400, "year"], [30 * 86400, "month"], [7 * 86400, "week"], [86400, "day"], [3600, "hour"]];
  for (const [size, name] of units) {
    const n = Math.round(seconds / size);
    if (n >= 1 && seconds >= size * 0.9) return n === 1 ? name : `${n} ${name}s`;
  }
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

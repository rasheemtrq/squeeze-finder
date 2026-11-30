"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useRef, useState } from "react";
import { bareTicker, createDatafeed, customIndicators, SF_STUDY } from "@/lib/chartDatafeed";

declare global {
  interface Window {
    TradingView?: any;
  }
}

// Served by the backend through the /charting_library rewrite (see next.config.ts).
const LIBRARY_PATH = "/charting_library/";
const BG = "#0a0b0d";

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

  useEffect(() => {
    let dead = false;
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
          loading_screen: { backgroundColor: BG, foregroundColor: "#3773f5" },
          overrides: { "paneProperties.backgroundType": "solid", "paneProperties.background": BG },
        });
        widget.current = w;
        w.onChartReady(() => {
          if (dead) return;
          w.setCSSCustomProperty("--tv-color-platform-background", BG);
          w.setCSSCustomProperty("--tv-color-pane-background", BG);
          const chart = w.activeChart();
          if (!saved) chart.createStudy(SF_STUDY, false, false);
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
          setReady(true);
        });
      })
      .catch((e) => !dead && setError((e as Error).message));
    return () => {
      dead = true;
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
  return <div ref={el} className="h-full w-full" />;
}

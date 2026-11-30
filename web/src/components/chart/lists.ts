// The scans that used to be top-nav pages, each reduced to a compact list for the
// chart's side panel. `href` is the full table for when the columns matter.
import {
  fetchBigFish, fetchCryptoScan, fetchGraph, fetchIdeas, fetchOptionsScan, fetchScan, fetchSwingScan, fetchZeroDte,
} from "@/lib/api";

export type ListRow = {
  label: string;
  price?: number | null;
  pick?: string; // symbol to load in the chart; rows without one are not clickable
  tag?: string;
  tone?: "green" | "red" | "yellow";
  value?: string;
};
export type ListSource = {
  key: string;
  label: string;
  href: string;
  load: () => Promise<{ rows: ListRow[]; note?: string }>;
};

const score = (n: number) => n.toFixed(0);
export const fmtPrice = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 })}`;
const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : `$${(n / 1e6).toFixed(0)}M`);
const ZERO_DTE_PARKED: Record<string, string> = {
  closed: "Parked: the market is closed.",
  pre_open: "Parked until the 9:30 ET open.",
  auction_noise: "Parked until 9:45 ET (opening auction).",
  midday_chop: "Parked after 1:00 pm ET (midday chop).",
  theta_cliff: "Parked after 3:30 pm ET.",
};

export const LISTS: ListSource[] = [
  {
    key: "options", label: "Options", href: "/options",
    load: async () => ({
      rows: (await fetchOptionsScan(30)).results.map((p) => ({
        label: p.ticker, price: p.spot, pick: p.ticker, tag: p.side, tone: p.side === "call" ? "green" : "red", value: score(p.score),
      })),
    }),
  },
  {
    key: "0dte", label: "0DTE", href: "/0dte",
    load: async () => {
      const d = await fetchZeroDte();
      return {
        note: d.ok ? undefined : ZERO_DTE_PARKED[d.blocked_reason ?? "closed"],
        rows: d.results.map((r) => {
          const best = [...r.calls, ...r.puts].sort((a, b) => b.score - a.score)[0];
          return {
            label: r.ticker, price: r.spot, pick: r.ticker,
            ...(best && { tag: `${best.strike} ${best.side}`, tone: best.side === "call" ? "green" : "red", value: score(best.score) }),
          } as ListRow;
        }),
      };
    },
  },
  {
    key: "swings", label: "Swings", href: "/swings",
    load: async () => ({
      rows: (await fetchSwingScan({ limit: 25 })).results.map((r) => ({ label: r.ticker, price: r.price, pick: r.ticker, value: score(r.score) })),
    }),
  },
  {
    key: "squeeze", label: "Squeeze", href: "/squeeze",
    load: async () => {
      const d = await fetchScan({ limit: 25, sort_by: "composite" });
      return {
        // the scan only lists names trading on unusually heavy volume
        note: d.results.length ? undefined : `None of the ${d.scored} names is above ${d.min_rvol}× its normal volume.`,
        rows: d.results.map((r) => ({ label: r.ticker, price: r.price, pick: r.ticker, value: score(r.score) })),
      };
    },
  },
  {
    key: "big-fish", label: "Big fish", href: "/big-fish",
    load: async () => ({
      rows: (await fetchBigFish({ top: 30 })).rows.map((r) => ({
        label: r.symbol, price: r.price, pick: r.symbol, value: usd(r.dollar_volume),
        tag: `${r.change_pct >= 0 ? "+" : ""}${r.change_pct.toFixed(1)}%`, tone: r.change_pct >= 0 ? "green" : "red",
      })),
    }),
  },
  {
    key: "crypto", label: "Crypto", href: "/crypto",
    load: async () => ({
      rows: (await fetchCryptoScan({ limit: 25 })).results.map((r) => ({ label: r.ticker, price: r.price, pick: r.yf_symbol, value: score(r.score) })),
    }),
  },
  {
    key: "ideas", label: "Ideas", href: "/ideas",
    load: async () => {
      const { ideas } = await fetchIdeas();
      return {
        note: ideas.length ? undefined : "No ideas logged yet.",
        rows: ideas.map((i) => ({
          label: i.ticker, pick: i.ticker, tag: i.status, tone: i.status === "open" ? "green" : undefined, value: score(i.score_at_entry),
        })),
      };
    },
  },
  {
    key: "brain", label: "Bot brain", href: "/brain",
    load: async () => {
      const g = await fetchGraph();
      return {
        note: `${g.n_trades} paper trades logged${g.insights.summary.underpowered ? ": too few to trust yet" : ""}.`,
        rows: g.nodes
          .filter((n) => n.type === "ticker")
          .sort((a, b) => b.n - a.n)
          .map((n) => ({
            label: n.label, pick: n.label, value: `${n.n} trades`,
            tag: `${Math.round(n.win_rate * 100)}% win`, tone: n.win_rate >= 0.5 ? "green" : "red",
          })),
      };
    },
  },
];

"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Zap, Info, Wallet, Clock } from "lucide-react";
import { fetchOptions, type OptionsMode, type OptionsRec, type OptionContract } from "@/lib/api";

type Sizing = {
  contracts: number;
  actualCost: number;
  unused: number;
  maxLoss: number;
  pnl: (targetSpot: number) => { value: number; profit: number; roi: number };
};

// Over budget: size one contract so the numbers show what a single one would do, not "0 for $0".
function computeSizing(c: OptionContract, capital: number): Sizing {
  const contracts = Math.max(1, Math.floor(capital / Math.max(c.cost_per_contract, 0.01)));
  const actualCost = contracts * c.cost_per_contract;
  const unused = capital - actualCost;
  return {
    contracts,
    actualCost,
    unused,
    maxLoss: actualCost,
    pnl: (targetSpot: number) => {
      const intrinsic = Math.max(0, targetSpot - c.strike);
      const value = intrinsic * 100 * contracts;
      const profit = value - actualCost;
      const roi = actualCost > 0 ? profit / actualCost : 0;
      return { value, profit, roi };
    },
  };
}

function fmtMoney(n: number): string {
  if (!isFinite(n)) return "–";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${(abs / 1000).toFixed(1)}K`;
  if (abs >= 1000) return `${sign}$${abs.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtMultiple(roi: number): string {
  if (!isFinite(roi)) return "–";
  const mult = 1 + roi;
  if (mult >= 100) return `${mult.toFixed(0)}×`;
  if (mult >= 10) return `${mult.toFixed(1)}×`;
  if (mult >= 2) return `${mult.toFixed(2)}×`;
  if (roi >= 0) return `+${(roi * 100).toFixed(0)}%`;
  return `${(roi * 100).toFixed(0)}%`;
}

// Stock moves by expiry shown in the cards and table (fractions of today's price).
const SCENARIOS = [0, 0.25, 0.5, 1];

function scenarioLabel(m: number, spot: number): string {
  const px = `$${(spot * (1 + m)).toFixed(2)}`;
  return m === 0 ? `${px} (unchanged)` : `${px} (+${(m * 100).toFixed(0)}%)`;
}

function fmtExpiry(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const year = d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year });
}

const CAPITAL_KEY = "squeeze-finder:capital";

export function OptionsRecommendations({ symbol }: { symbol: string }) {
  const [data, setData] = useState<OptionsRec | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [capital, setCapital] = useState(1000);
  const [capitalInput, setCapitalInput] = useState("1000");
  const [mode, setMode] = useState<OptionsMode | undefined>(); // undefined = let the server pick

  useEffect(() => {
    try {
      const saved = typeof window !== "undefined" ? localStorage.getItem(CAPITAL_KEY) : null;
      if (saved) {
        const n = Number(saved);
        if (!Number.isNaN(n) && n > 0) {
          setCapital(n);
          setCapitalInput(String(n));
        }
      }
    } catch {}
  }, []);

  function commitCapital(v: string) {
    const n = Number(v.replace(/[,$\s]/g, ""));
    if (Number.isNaN(n) || n <= 0) {
      setCapitalInput(String(capital));
      return;
    }
    setCapital(n);
    setCapitalInput(String(n));
    try {
      localStorage.setItem(CAPITAL_KEY, String(n));
    } catch {}
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchOptions(symbol, 8, mode)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError((e as Error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [symbol, mode]);

  const shown = mode ?? data?.mode;

  return (
    <div className="rounded-md ring-border bg-[var(--surface)] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
          <div className="text-[10px] mono uppercase tracking-wider text-[var(--muted)]">
            options · {shown === "squeeze" ? "squeeze calls" : "LEAP calls"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-[10px] mono uppercase tracking-wider text-[var(--muted)]">
            <Wallet className="w-3 h-3" />
            capital
          </label>
          <div className="flex items-center gap-1">
            <span className="text-[var(--muted)] mono text-xs">$</span>
            <input
              value={capitalInput}
              onChange={(e) => setCapitalInput(e.target.value)}
              onBlur={(e) => commitCapital(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className="w-24 bg-[var(--background)] ring-border rounded px-2 py-1 mono text-xs outline-none focus:ring-white/40 tabular-nums"
              inputMode="numeric"
            />
          </div>
          {data && (
            <div className="text-[10px] mono text-[var(--muted)]">
              spot ${data.spot.toFixed(2)} · {data.candidates_total} candidates
            </div>
          )}
        </div>
      </div>

      {data && (
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-start justify-between gap-4 flex-wrap">
          <p className="text-[11px] leading-relaxed text-[var(--muted)] max-w-2xl">
            {shown === "squeeze" ? (
              <>
                <span className="text-white">Short-dated calls.</span>{" "}
                {data.squeeze_setup
                  ? "This stock has a squeeze setup (heavy short interest, shorts slow to cover), so a cheap call can pay off fast if shorts are forced to buy."
                  : "No squeeze setup is flagged here, so these are lottery tickets."}{" "}
                They expire within weeks and go to zero if the squeeze doesn't come.
              </>
            ) : (
              <>
                <span className="text-white">LEAPs: calls 1–2 years out, in the money.</span>{" "}
                No squeeze setup here, so this is the slower, safer way to bet on the stock rising:
                it moves almost like owning shares for a fraction of the cash, and loses little to
                time decay over the months the trend needs.
              </>
            )}
          </p>
          <div className="switcher" role="tablist" aria-label="Option type">
            {(["leaps", "squeeze"] as const).map((m) => (
              <button key={m} role="tab" aria-selected={shown === m} onClick={() => setMode(m)}>
                {m === "leaps" ? "LEAPs" : "squeeze"}
                {(data.squeeze_setup ? "squeeze" : "leaps") === m ? " · suggested" : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div className="h-48 flex items-center justify-center">
          <div className="text-[10px] mono text-[var(--muted)] animate-pulse">
            pulling option chain + computing greeks...
          </div>
        </div>
      )}

      {error && (
        <div className="h-48 flex flex-col items-center justify-center gap-1 px-6 text-center">
          <div className="text-sm text-[var(--danger-fg)]">options unavailable</div>
          <div className="text-[10px] mono text-[var(--muted)]">{error}</div>
        </div>
      )}

      {data && !loading && !error && (
        <>
          {data.recommendations.length === 0 && (
            <div className="h-48 flex flex-col items-center justify-center gap-1 text-center">
              <div className="text-sm">no viable contracts</div>
              <div className="text-[10px] mono text-[var(--muted)]">
                no calls passed filters ({data.filters.dte_min}–{data.filters.dte_max} DTE, OI ≥{" "}
                {data.filters.min_open_interest}, spread ≤ {data.filters.max_spread_pct * 100}%, Δ{" "}
                {data.filters.delta_min}–{data.filters.delta_max})
              </div>
            </div>
          )}

          {data.recommendations.length > 0 && (
            <>
              {data.stale_quotes && (
                <div className="flex items-start gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--warning)]/10">
                  <Clock className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-[var(--warning-fg)]" />
                  <div className="text-[11px] mono leading-relaxed">
                    <span className="text-[var(--warning-fg)] font-medium">market closed</span>
                    <span className="text-[var(--muted)]">
                      {" "}— quotes show last-trade prices from prior session.
                      bid/ask, OI, and IV refresh after 9:30 ET. Greeks computed with 60% IV
                      fallback for stale chains. Confirm at your broker before entry.
                    </span>
                  </div>
                </div>
              )}
              <RecommendationCards
                contracts={data.recommendations.slice(0, 3)}
                spot={data.spot}
                capital={capital}
              />

              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead className="border-t border-b border-[var(--border)] bg-[var(--surface-2)]">
                    <tr>
                      <th className="text-left">#</th>
                      <th className="text-left">expiry</th>
                      <th className="text-right">strike</th>
                      <th className="text-right">mid</th>
                      <th className="text-right">contracts</th>
                      <th className="text-right">cost</th>
                      <th className="text-right">Δ</th>
                      <th className="text-right">γ</th>
                      <th className="text-right">θ/d</th>
                      <th className="text-right">IV</th>
                      <th className="text-right">OI</th>
                      <th className="text-right">BE</th>
                      {SCENARIOS.slice(1).map((m) => (
                        <th key={m} className="text-right">@+{(m * 100).toFixed(0)}%</th>
                      ))}
                      <th className="text-right">score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recommendations.map((c, i) => {
                      const s = computeSizing(c, capital);
                      return (
                        <tr
                          key={`${c.expiry}-${c.strike}`}
                          className={clsx(
                            "border-b border-[var(--border)] last:border-b-0 hover:bg-white/[0.02]",
                            i === 0 && "bg-[var(--accent)]/[0.04]",
                          )}
                        >
                          <td className="mono tabular-nums text-[var(--muted)]">
                            {i + 1}
                          </td>
                          <td>
                            <div className="flex flex-col">
                              <span className="mono tabular-nums text-xs">{c.expiry}</span>
                              <span className="mono text-[10px] text-[var(--muted)]">
                                {c.dte}d
                              </span>
                            </div>
                          </td>
                          <td className="text-right">
                            <div className="flex flex-col items-end">
                              <span className="mono tabular-nums">${c.strike.toFixed(2)}</span>
                              <span className="mono text-[10px] text-[var(--muted)]">
                                {c.pct_otm >= 0 ? "+" : ""}
                                {(c.pct_otm * 100).toFixed(1)}%
                              </span>
                            </div>
                          </td>
                          <td className="mono tabular-nums text-right font-medium">
                            ${c.mid.toFixed(2)}
                          </td>
                          <td className="mono tabular-nums text-right">
                            {s.contracts}
                          </td>
                          <td className={clsx("mono tabular-nums text-right", s.unused < 0 && "text-[var(--warning-fg)]")}>
                            {fmtMoney(s.actualCost)}
                          </td>
                          <td className="mono tabular-nums text-right">
                            {c.delta.toFixed(2)}
                          </td>
                          <td className="mono tabular-nums text-right text-[var(--muted)]">
                            {c.gamma?.toFixed(3) ?? "–"}
                          </td>
                          <td className="mono tabular-nums text-right text-[var(--danger-fg)]">
                            {c.theta?.toFixed(2) ?? "–"}
                          </td>
                          <td className="mono tabular-nums text-right text-[var(--muted)]">
                            {(c.iv * 100).toFixed(0)}%
                          </td>
                          <td className="mono tabular-nums text-right text-[var(--muted)]">
                            {c.open_interest.toLocaleString()}
                          </td>
                          <td className="mono tabular-nums text-right">
                            ${c.breakeven.toFixed(2)}
                          </td>
                          {SCENARIOS.slice(1).map((m) => (
                            <PnLCell key={m} p={s.pnl(data.spot * (1 + m))} />
                          ))}
                          <td className="mono tabular-nums text-right font-medium">
                            {c.score.toFixed(0)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-[var(--border)] bg-[var(--surface-2)] text-[10px] text-[var(--muted)] leading-relaxed space-y-1">
                <div className="flex items-start gap-1.5">
                  <Info className="w-3 h-3 mt-0.5 flex-shrink-0" />
                  <div>
                    <span className="text-white">@+25%/+50%/+100%</span> = profit if the stock is up
                    that much <em>at expiry</em>. If hit earlier, real value is typically higher
                    due to remaining time value. Max loss = what you pay. Cost in amber = one
                    contract is more than your ${capital.toLocaleString()} budget. Greeks via Black-Scholes; prices are yfinance mid — verify
                    at your broker before entry.
                  </div>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function PnLCell({ p }: { p: { profit: number; roi: number } }) {
  const pos = p.profit > 0;
  return (
    <td
      className={clsx(
        "mono tabular-nums text-right",
        pos ? "text-[var(--success-fg)]" : "text-[var(--muted)]",
      )}
    >
      <div className="flex flex-col items-end">
        <span className={pos ? "font-bold" : ""}>{pos ? "+" : ""}{fmtMoney(p.profit)}</span>
        <span className="text-[10px] opacity-70">{fmtMultiple(p.roi)}</span>
      </div>
    </td>
  );
}

function RecommendationCards({
  contracts,
  spot,
  capital,
}: {
  contracts: OptionContract[];
  spot: number;
  capital: number;
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-0 border-b border-[var(--border)]">
      {contracts.slice(0, 3).map((c, i) => {
        const s = computeSizing(c, capital);
        const overBudget = s.unused < 0;
        const exp = fmtExpiry(c.expiry);
        return (
          <div
            key={`${c.expiry}-${c.strike}`}
            className={clsx(
              "p-4 space-y-3",
              i < 2 && "md:border-r border-[var(--border)]",
              i === 0 && "bg-[var(--accent)]/[0.05]",
            )}
          >
            <div className="flex items-center justify-between">
              <div className="text-[10px] mono uppercase tracking-wider text-[var(--muted)]">
                {i === 0 ? "top pick" : `option ${i + 1}`}
              </div>
              <div className="mono text-[10px] text-[var(--muted)]">score {c.score.toFixed(0)}</div>
            </div>

            <div>
              <div className="mono text-base font-medium tabular-nums">
                {c.ticker} ${c.strike.toFixed(2)} call
              </div>
              <div className="mono text-[11px] text-[var(--muted)]">
                expires {exp} · {c.dte} days left
              </div>
            </div>

            <div className="text-[11px] mono leading-relaxed">
              <span className="text-[var(--muted)]">Profits if {c.ticker} closes above </span>
              <span className="font-medium">${c.breakeven.toFixed(2)}</span>
              <span className="text-[var(--muted)]"> on {exp}: a </span>
              <span className="font-medium">
                {(c.breakeven_pct_from_spot * 100).toFixed(1)}% rise
              </span>
              <span className="text-[var(--muted)]"> from ${spot.toFixed(2)} today.</span>
            </div>

            <div className="pt-2 border-t border-[var(--border)] flex justify-between items-end">
              <div>
                <div className="text-[10px] mono uppercase text-[var(--muted)]">you pay</div>
                <div className="mono text-xl tabular-nums">{fmtMoney(s.actualCost)}</div>
                <div className="mono text-[10px] text-[var(--muted)]">
                  {s.contracts} contract{s.contracts === 1 ? "" : "s"} × ${c.mid.toFixed(2)} × 100
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] mono uppercase text-[var(--muted)]">most you can lose</div>
                <div className="mono text-xl tabular-nums text-[var(--danger-fg)]">
                  {fmtMoney(s.maxLoss)}
                </div>
                <div className="mono text-[10px] text-[var(--muted)]">
                  {overBudget
                    ? `over your $${capital.toLocaleString()} budget`
                    : `${fmtMoney(s.unused)} of budget left`}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border)] space-y-1">
              <div className="text-[10px] mono uppercase tracking-wider text-[var(--muted)]">
                if {c.ticker} is at… on {exp}
              </div>
              {SCENARIOS.map((m) => {
                const p = s.pnl(spot * (1 + m));
                return <Row key={m} label={scenarioLabel(m, spot)} profit={p.profit} roi={p.roi} />;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Row({ label, profit, roi }: { label: string; profit: number; roi: number }) {
  const pos = profit > 0;
  return (
    <div className="flex justify-between items-center text-[11px] mono">
      <span className="text-[var(--muted)]">{label}</span>
      <span className={clsx("tabular-nums flex gap-2", pos ? "text-[var(--success-fg)]" : "text-[var(--danger-fg)]")}>
        <span className={pos ? "text-sm font-bold" : "font-medium"}>
          {pos ? "+" : ""}
          {fmtMoney(profit)}
        </span>
        <span className="opacity-70 text-[10px] w-12 text-right">
          {roi <= -0.999 ? "lose all" : fmtMultiple(roi)}
        </span>
      </span>
    </div>
  );
}

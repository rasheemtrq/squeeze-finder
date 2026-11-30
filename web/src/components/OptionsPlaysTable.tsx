"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import { formatPrice, type OptionsPlay } from "@/lib/api";
import { ScoreBadge, FactorBar } from "./ScoreBadge";
import { Flag } from "./Flag";
import { Logo } from "./Logo";
import { type Column, expiryLabel, pct, usd, useSort } from "./sortable";

const SIDES = ["all", "call", "put"] as const;
const COLUMNS: Column<OptionsPlay>[] = [
  { key: "score", label: "Score", value: (p) => p.score },
  { key: "cost", label: "Cost", title: "Mid price × 100: the most one contract can lose", value: (p) => p.contract.cost_per_contract },
  { key: "be", label: "Break-even", title: "Move in the stock needed to break even at expiry", value: (p) => p.contract.breakeven_pct_from_spot },
  { key: "ivrv", label: "IV / RV", title: "Implied vol ÷ 1-year realized vol. Above ~1.3 the option is priced rich.", value: (p) => p.iv_rv },
  { key: "win", label: "+1σ", title: "Modelled option return after 3 months if the stock moves one standard deviation your way, at unchanged IV", value: (p) => p.ret_win_pct },
  { key: "lose", label: "−1σ", title: "Modelled option return after 3 months if the stock moves one standard deviation against you", value: (p) => p.ret_lose_pct },
];

export function OptionsPlaysTable({ plays }: { plays: OptionsPlay[] }) {
  const [side, setSide] = useState<(typeof SIDES)[number]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const { sorted, headers } = useSort(COLUMNS, "score");
  const rows = sorted(plays.filter((p) => side === "all" || p.side === side));

  return (
    <div className="rounded-lg overflow-hidden bg-[var(--surface)]">
      <div className="table-header">
        <h2>Top plays</h2>
        <p>
          Long calls on the strongest momentum names, each paired with an in-the-money LEAP
          (1–2 years out): it moves almost like the stock and loses little to time decay over the
          ~3 months the momentum edge needs. Short-dated calls only make sense on a squeeze setup —
          see the Squeeze page. The line under each play is the suggested structure: a plain
          long option, a debit spread when the option is priced rich, or wait when earnings are
          days away. Puts are scored at half: that side lost money in both backtests.
        </p>
      </div>
      <div className="px-4 pb-4">
        <div className="switcher" role="tablist" aria-label="Side">
          {SIDES.map((s) => (
            <button key={s} role="tab" aria-selected={side === s} onClick={() => setSide(s)} className="capitalize">
              {s === "all" ? "all" : `${s}s`} ({plays.filter((p) => s === "all" || p.side === s).length})
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-10" />
              <th className="text-left">Name</th>
              <th className="text-left">Play</th>
              {headers}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="py-12 text-center text-[var(--muted)]">
                  No plays passed the signal, liquidity and pricing gates
                </td>
              </tr>
            )}
            {rows.map((p) => {
              const c = p.contract;
              const key = `${p.ticker}-${p.side}`;
              const expanded = open === key;
              return (
                <Fragment key={key}>
                  <tr onClick={() => setOpen(expanded ? null : key)} className="cursor-pointer">
                    <td>
                      <button aria-expanded={expanded} aria-label={`Details for ${p.ticker}`} className="flex">
                        <ChevronRight className={clsx("w-4 h-4 transition-transform", expanded && "rotate-90")} />
                      </button>
                    </td>
                    <td>
                      <Link
                        href={`/t/${p.ticker}`}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-3 hover:text-[var(--accent)]"
                      >
                        <Logo ticker={p.ticker} size={32} />
                        <div className="flex flex-col">
                          <span className="font-semibold">{p.ticker}</span>
                          <span className="mono text-xs text-[var(--muted)]">{formatPrice(p.spot)}</span>
                        </div>
                      </Link>
                    </td>
                    <td>
                      <div className="flex items-center gap-2 mono whitespace-nowrap">
                        <span className={clsx("tag uppercase font-semibold", p.side === "call" ? "tag-green" : "tag-red")}>
                          {p.side}
                        </span>
                        <span className="font-medium">${c.strike}</span>
                        <span className="text-[var(--muted)] text-xs">
                          {expiryLabel(c.expiry)} · {c.dte}d · Δ{Math.abs(c.delta ?? 0).toFixed(2)}
                        </span>
                      </div>
                      <div className="mono mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
                        <span className="whitespace-nowrap">
                          {p.strategy}
                          {p.spread && (
                            <>
                              : sell ${p.spread.short_strike} · net ${p.spread.net_debit.toFixed(2)} · max{" "}
                              <span className="font-bold text-[var(--success-fg)]">+${p.spread.max_profit.toFixed(2)}</span>
                            </>
                          )}
                        </span>
                        {p.flags.map((f) => <Flag key={f} flag={f} />)}
                      </div>
                    </td>
                    <td className="text-right"><ScoreBadge score={p.score} /></td>
                    <td className="mono text-right font-medium">
                      {usd(c.cost_per_contract)}
                    </td>
                    <td className="mono text-right text-[var(--muted)]">{pct(c.breakeven_pct_from_spot * 100, 1)}</td>
                    <td
                      className={clsx("mono text-right", {
                        "text-[var(--success-fg)]": p.iv_rv != null && p.iv_rv < 0.9,
                        "text-[var(--danger-fg)]": p.iv_rv != null && p.iv_rv > 1.3,
                      })}
                    >
                      {p.iv_rv?.toFixed(2) ?? "–"}
                    </td>
                    <td className="mono text-right profit">{pct(p.ret_win_pct)}</td>
                    <td className="mono text-right text-[var(--danger-fg)]">{pct(p.ret_lose_pct)}</td>
                  </tr>
                  {expanded && (
                    <tr className="!bg-[var(--surface-2)]">
                      <td />
                      <td colSpan={8} className="!py-4">
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-8 gap-y-3 mono text-xs max-w-3xl">
                          {Object.entries({ ...p.factors, ...p.signals }).map(([k, v]) => (
                            <div key={k}>
                              <div className="flex justify-between text-[var(--muted)] mb-1">
                                <span>{k.replaceAll("_", " ")}</span>
                                <span>{v.toFixed(0)}</span>
                              </div>
                              <FactorBar score={v} />
                            </div>
                          ))}
                        </div>
                        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 mono text-xs text-[var(--muted)]">
                          <span>bid {c.bid.toFixed(2)} / ask {c.ask.toFixed(2)}</span>
                          <span>spread {c.spread_pct == null ? "–" : `${(c.spread_pct * 100).toFixed(1)}%`}</span>
                          <span>oi {c.open_interest.toLocaleString()}</span>
                          <span>vol {c.volume.toLocaleString()}</span>
                          <span>iv {(c.iv * 100).toFixed(0)}%</span>
                          <span>rv {(p.rv * 100).toFixed(0)}%</span>
                          <span>θ {c.theta?.toFixed(3) ?? "–"}/day</span>
                          <span>b/e {formatPrice(c.breakeven)}</span>
                          {p.earnings_date && <span>earnings {p.earnings_date}</span>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { formatPrice, type PremiumPlay } from "@/lib/api";
import { ScoreBadge } from "./ScoreBadge";
import { Flag } from "./Flag";
import { Logo } from "./Logo";
import { type Column, expiryLabel, pct, usd, useSort } from "./sortable";

const COLUMNS: Column<PremiumPlay>[] = [
  { key: "score", label: "Score", value: (p) => p.score },
  { key: "credit", label: "Credit", title: "Premium collected per spread at mid prices: the most it can make", value: (p) => p.credit },
  { key: "loss", label: "Max loss", title: "Spread width minus the credit, per spread", value: (p) => p.max_loss },
  { key: "ror", label: "Return", title: "Credit ÷ max loss", value: (p) => p.return_on_risk_pct },
  { key: "pop", label: "Win est.", title: "1 − short-strike delta: roughly the odds the short put expires worthless", value: (p) => p.pop_pct },
  { key: "be", label: "Break-even", title: "How far the stock can fall before the spread loses money at expiry", value: (p) => p.breakeven_pct_from_spot },
  { key: "ivrv", label: "IV / RV", title: "Implied vol ÷ 1-year realized vol. Higher = more premium for the risk taken.", value: (p) => p.iv_rv },
];

export function PremiumTable({ plays }: { plays: PremiumPlay[] }) {
  const { sorted, headers } = useSort(COLUMNS, "score");
  return (
    <div className="rounded-lg overflow-hidden bg-[var(--surface)]">
      <div className="table-header">
        <h2>Premium selling</h2>
        <p>
          Put credit spreads on the most liquid names that are not in a downtrend and whose options
          are priced above realized volatility, with earnings outside the expiry. Profit is capped
          at the credit and the loss is several times larger when it happens, so size to the max
          loss. Not backtested here.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th className="text-left">Name</th>
              <th className="text-left">Spread</th>
              {headers}
            </tr>
          </thead>
          <tbody>
            {plays.length === 0 && (
              <tr>
                <td colSpan={9} className="py-12 text-center text-[var(--muted)]">
                  No spreads passed the richness, trend and liquidity gates
                </td>
              </tr>
            )}
            {sorted(plays).map((p) => (
              <tr key={p.ticker}>
                <td>
                  <Link href={`/t/${p.ticker}`} className="flex items-center gap-3 hover:text-[var(--accent)]">
                    <Logo ticker={p.ticker} size={32} />
                    <div className="flex flex-col">
                      <span className="font-semibold">{p.ticker}</span>
                      <span className="mono text-xs text-[var(--muted)]">{formatPrice(p.spot)}</span>
                    </div>
                  </Link>
                </td>
                <td>
                  <div className="flex items-center gap-2 mono whitespace-nowrap">
                    <span className="tag tag-yellow uppercase font-semibold">sell put</span>
                    <span className="font-medium">${p.short_strike}</span>
                    <span className="text-[var(--muted)] text-xs">
                      {expiryLabel(p.expiry)} · {p.dte}d · Δ{Math.abs(p.short_delta).toFixed(2)}
                    </span>
                  </div>
                  <div className="mono mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
                    <span className="whitespace-nowrap">{p.strategy}: buy ${p.long_strike} put</span>
                    {p.flags.map((f) => <Flag key={f} flag={f} />)}
                  </div>
                </td>
                <td className="text-right"><ScoreBadge score={p.score} /></td>
                <td className="mono text-right profit">{usd(p.credit)}</td>
                <td className="mono text-right text-[var(--danger-fg)]">{usd(p.max_loss)}</td>
                <td className="mono text-right font-bold text-[var(--success-fg)]">{pct(p.return_on_risk_pct)}</td>
                <td className="mono text-right">{p.pop_pct}%</td>
                <td className="mono text-right text-[var(--muted)]">{pct(p.breakeven_pct_from_spot, 1)}</td>
                <td className="mono text-right">{p.iv_rv.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { fetchTicker, formatMarketCap, formatPrice } from "@/lib/api";
import { ScoreBadge, FactorBar } from "@/components/ScoreBadge";
import { Flag } from "@/components/Flag";
import { NarrativeCard } from "@/components/NarrativeCard";
import { LogIdeaDialog } from "@/components/LogIdeaDialog";
import { Logo } from "@/components/Logo";
import { PriceChart } from "@/components/PriceChart";
import { OptionsRecommendations } from "@/components/OptionsRecommendations";

function fmtSignal(v: unknown): string {
  if (typeof v === "number") {
    if (!isFinite(v)) return "–";
    if (Number.isInteger(v)) return v.toLocaleString();
    const abs = Math.abs(v);
    if (abs >= 100) return v.toFixed(0);
    if (abs >= 1) return v.toFixed(2);
    if (abs > 0) return v.toFixed(4);
    return "0";
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v == null) return "–";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

async function TickerDetail({ symbol }: { symbol: string }) {
  let data;
  try {
    data = await fetchTicker(symbol);
  } catch (e) {
    return (
      <div className="notification">
        <div className="text-[var(--danger-fg)] font-medium mb-1">fetch failed</div>
        <div className="text-[var(--muted)] mono text-xs">{(e as Error).message}</div>
      </div>
    );
  }

  const f = data.factors;
  const weights = data.weights ?? {
    sentiment: 0.30,
    options: 0.25,
    si: 0.20,
    ta: 0.15,
    catalyst: 0.10,
  };

  const factorKeys = ["sentiment", "options", "si", "ta", "catalyst"] as const;
  const pressure = data.pressure_score;
  const row = "grid grid-cols-[5.5rem_1fr_2.25rem] items-center gap-3";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/" aria-label="Back to scan" className="text-[var(--muted)] hover:text-white">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <Logo ticker={data.ticker} size={36} />
        <h1 className="text-2xl font-semibold tracking-tight">{data.ticker}</h1>
        <span className="text-sm text-[var(--muted)]">{data.name}</span>
        <span className="mono text-sm">{formatPrice(data.price)}</span>
        <span className="mono text-sm text-[var(--muted)]">{formatMarketCap(data.market_cap)} mcap</span>
        <div className="flex flex-wrap gap-1.5">
          {data.flags.map((flag) => (
            <Flag key={flag} flag={flag} />
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs text-[var(--muted)]">Composite</span>
          <ScoreBadge score={data.score} />
          <Link href={`/chart?symbol=${data.ticker}`} className="btn btn-sm btn-ghost">Open chart</Link>
          <LogIdeaDialog ticker={data} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-7 flex">
          <PriceChart symbol={data.ticker} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-3">
          {pressure && (
            <div
              className="rounded-md ring-border bg-[var(--surface)] p-4 space-y-2 mono text-xs"
              title="Lending × gamma × social, geometric mean: all three pressures must fire."
            >
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">Squeeze pressure</span>
                <ScoreBadge score={pressure.score} />
              </div>
              {(["lending", "gamma", "social"] as const).map((k) => (
                <div key={k} className={row}>
                  <span className="text-[var(--muted)]">{k}</span>
                  <FactorBar score={pressure.components[k]} />
                  <span className="text-right">{pressure.components[k].toFixed(0)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex-1 rounded-md ring-border bg-[var(--surface)] p-4 space-y-2 mono text-xs">
            <div className="text-sm font-semibold">Factors</div>
            {factorKeys.map((k) => (
              <div key={k} className={row}>
                <span className="text-[var(--muted)]">
                  {k} <span className="opacity-60">{(weights[k] * 100).toFixed(0)}%</span>
                </span>
                <FactorBar score={f[k].score} />
                <span className="text-right">{f[k].score.toFixed(0)}</span>
              </div>
            ))}
            <details>
              <summary className="cursor-pointer text-[var(--muted)] hover:text-white">All signals</summary>
              <div className="mt-2 max-h-56 overflow-y-auto space-y-3">
                {factorKeys.map((k) => (
                  <div key={k} className="space-y-0.5">
                    <div className="font-semibold">{k}</div>
                    {Object.entries(f[k].signals as Record<string, unknown>)
                      .filter(([key]) => key !== "flag")
                      .map(([key, val]) => (
                        <div key={key} className="flex justify-between gap-2">
                          <span className="text-[var(--muted)]">{key}</span>
                          <span className="truncate">{fmtSignal(val)}</span>
                        </div>
                      ))}
                  </div>
                ))}
              </div>
            </details>
            {Object.entries(data.errors).map(([src, msg]) => (
              <div key={src} className="flex gap-2" title={msg}>
                <span className="text-[var(--danger-fg)]">{src}</span>
                <span className="text-[var(--muted)] truncate">{msg}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <NarrativeCard symbol={data.ticker} />

      <OptionsRecommendations symbol={data.ticker} />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-3 animate-pulse">
      <div className="h-9 w-80 bg-white/5 rounded" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-7 h-[360px] rounded-md bg-[var(--surface)]" />
        <div className="lg:col-span-5 h-[360px] rounded-md bg-[var(--surface)]" />
      </div>
      <div className="h-40 rounded-md bg-[var(--surface)]" />
    </div>
  );
}

export default async function TickerPage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;

  return (
    <div className="mx-auto max-w-7xl px-6 py-6">
      <Suspense fallback={<DetailSkeleton />}>
        <TickerDetail symbol={symbol.toUpperCase()} />
      </Suspense>
    </div>
  );
}

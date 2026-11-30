import { Suspense } from "react";
import { fetchOptionsScan } from "@/lib/api";
import { OptionsTabs } from "@/components/OptionsTabs";
import { TableSkeleton } from "@/components/TableSkeleton";

export const dynamic = "force-dynamic";
export const metadata = { title: "options plays" };

async function Plays() {
  let data;
  try {
    data = await fetchOptionsScan();
  } catch (e) {
    return (
      <div className="notification">
        <div className="text-[var(--danger-fg)] font-medium mb-1">options scan failed</div>
        <div className="text-[var(--muted)] mono text-xs">{(e as Error).message}</div>
      </div>
    );
  }
  const age = data.cache_age_seconds;
  return (
    <div>
      <div className="mb-5 px-1 text-sm text-[var(--muted)] mono flex flex-wrap justify-between gap-2">
        <span>
          {data.universe_size} names scanned · regime{" "}
          <span className={data.regime.multiplier < 1 ? "text-[var(--warning-fg)]" : ""}>
            {data.regime.regime}
            {data.regime.multiplier < 1 && ` (scores ×${data.regime.multiplier})`}
          </span>
        </span>
        <span className={data.cache_stale ? "text-[var(--warning-fg)]" : ""}>
          {age != null && `${data.cache_stale ? "refreshing · " : ""}${Math.round(age / 60)}m ago · `}
          as of {new Date(data.as_of).toLocaleString()}
        </span>
      </div>
      <OptionsTabs data={data} />
    </div>
  );
}

export default function OptionsPage() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-6">
      <h1 className="text-4xl font-semibold tracking-tight mb-8">Options plays</h1>
      <Suspense fallback={<TableSkeleton rows={12} />}>
        <Plays />
      </Suspense>
    </div>
  );
}

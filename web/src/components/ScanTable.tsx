import { fetchScan } from "@/lib/api";
import { ScanRow } from "./ScanRow";

export async function ScanTable({
  limit = 20,
  sort_by = "composite",
}: {
  limit?: number;
  sort_by?: "composite" | "pressure" | "volume";
}) {
  let data;
  try {
    data = await fetchScan({ limit, sort_by });
  } catch (e) {
    return (
      <div className="notification">
        <div className="text-[var(--danger-fg)] font-medium mb-1">scan failed</div>
        <div className="text-[var(--muted)] mono text-xs">{(e as Error).message}</div>
        <div className="text-[var(--muted)] text-xs mt-2">
          Is the API running? <span className="mono">uv run squeeze serve</span>
        </div>
      </div>
    );
  }

  const { results, as_of, scored, universe_size, cache_age_seconds, cache_stale, min_rvol, volume_gated } = data;
  const ageLabel = cache_age_seconds == null
    ? null
    : cache_age_seconds < 60
      ? `${Math.round(cache_age_seconds)}s ago`
      : `${Math.round(cache_age_seconds / 60)}m ago`;

  return (
    <div>
      <div className="flex items-end justify-between mb-3 px-1">
        <div>
          <div className="text-[11px] mono uppercase tracking-wider text-[var(--muted)]">
            top candidates
          </div>
          <div className="text-sm text-[var(--muted)] mono">
            {results.length}/{scored} scored · {universe_size} in universe
            {min_rvol ? (
              <> · volume gate ≥{min_rvol}× rvol{volume_gated ? ` (${volume_gated} cut)` : ""}</>
            ) : null}
          </div>
        </div>
        <div className="text-[11px] mono text-[var(--muted)] flex items-center gap-2">
          {ageLabel && (
            <span className={cache_stale ? "text-[var(--warning-fg)]" : ""}>
              {cache_stale ? "stale (refreshing) · " : "cached · "}
              {ageLabel}
            </span>
          )}
          <span>as_of {new Date(as_of).toLocaleString()}</span>
        </div>
      </div>

      <div className="rounded-md ring-border overflow-x-auto bg-[var(--surface)]">
        <table className="data-table dense">
          <thead className="border-b border-[var(--border)] bg-[var(--surface-2)]">
            <tr>
              <th className="text-left w-10">#</th>
              <th className="text-left">ticker</th>
              <th className="text-right">price</th>
              <th className="text-right">mcap</th>
              <th
                className="text-right"
                title="relative volume — today's volume vs the name's 20-day average. >1 = trading heavier than usual."
              >
                rvol
              </th>
              <th className="text-right">score</th>
              <th
                className="text-right"
                title="multiplicative squeeze pressure (lending × gamma × social, geometric mean). all three must fire."
              >
                pressure
              </th>
              <th className="text-left w-[80px]">sent</th>
              <th className="text-left w-[80px]">opts</th>
              <th className="text-left w-[80px]">si</th>
              <th className="text-left w-[80px]">ta</th>
              <th className="text-left w-[80px]">cat</th>
              <th className="text-left">event</th>
              <th className="text-right">ftd</th>
              <th className="text-left">flags</th>
              <th className="text-left w-[80px]">take</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {results.length === 0 && (
              <tr>
                <td colSpan={17} className="py-12 text-center text-sm text-[var(--muted)]">
                  no results — try lowering min_score or the volume gate (min_rvol)
                </td>
              </tr>
            )}
            {results.map((r, i) => (
              <ScanRow key={r.ticker} r={r} index={i} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

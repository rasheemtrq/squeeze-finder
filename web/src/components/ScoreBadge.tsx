import clsx from "clsx";

export function ScoreBadge({ score }: { score: number; size?: "sm" | "md" | "lg" }) {
  const tone = score >= 75 ? "tag-green" : score >= 60 ? "tag-yellow" : score >= 40 ? "" : "tag-outline";
  return (
    <span className={clsx("tag mono min-w-9 justify-center font-medium", tone)}>
      {score.toFixed(0)}
    </span>
  );
}

export function FactorBar({ score }: { score: number }) {
  return (
    <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
      <div
        className={clsx("h-full transition-all", {
          "bg-[var(--success-fg)]": score >= 75,
          "bg-[var(--warning-fg)]": score >= 60 && score < 75,
          "bg-white/70": score >= 40 && score < 60,
          "bg-[var(--muted)]/50": score < 40,
        })}
        style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
      />
    </div>
  );
}

"use client";

import { useState } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";

export type Column<T> = { key: string; label: string; title?: string; value: (row: T) => number | null };

/** Click-to-sort numeric columns for a .data-table: sorted rows + the <th> cells. */
export function useSort<T>(columns: Column<T>[], initial: string) {
  const [sort, setSort] = useState({ key: initial, desc: true });
  const column = columns.find((c) => c.key === sort.key)!;
  const sorted = (rows: T[]) =>
    [...rows].sort(
      (a, b) => ((column.value(a) ?? -Infinity) - (column.value(b) ?? -Infinity)) * (sort.desc ? -1 : 1),
    );
  const headers = columns.map((c) => {
    const active = sort.key === c.key;
    const Arrow = active && !sort.desc ? ArrowUp : ArrowDown;
    return (
      <th
        key={c.key}
        title={c.title}
        className="text-right"
        aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
        onClick={() => setSort({ key: c.key, desc: active ? !sort.desc : true })}
      >
        {c.label}
        <Arrow className={clsx("inline w-4 h-4 ml-1", !active && "opacity-0")} />
      </th>
    );
  });
  return { sorted, headers };
}

export const pct = (v: number | null, digits = 0) =>
  v == null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
export const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
export const expiryLabel = (ymd: string) =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

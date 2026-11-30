"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { searchSymbols, type SymbolHit } from "@/lib/chartDatafeed";
import { Logo } from "@/components/Logo";

/** "Add ticker" field with a live dropdown of matching symbols (prefix first, then names). */
export function TickerSearch({ onSelect }: { onSelect: (symbol: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SymbolHit[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const query = q.trim();
    if (!query) return setHits([]);
    let cancelled = false;
    const t = setTimeout(() => {
      searchSymbols(query)
        .then((r) => !cancelled && (setHits(r.slice(0, 8)), setActive(0)))
        .catch(() => !cancelled && setHits([]));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const select = (symbol: string) => {
    onSelect(symbol);
    setQ("");
    setHits([]);
    setOpen(false);
  };
  const show = open && hits.length > 0;

  return (
    <form
      className="relative px-1 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        const s = show ? hits[active].symbol : q.trim().toUpperCase();
        if (s) select(s);
      }}
    >
      <input
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)} // let a click on a row land first
        onKeyDown={(e) => {
          if (!show) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((a) => (a + step + hits.length) % hits.length);
          } else if (e.key === "Escape") setOpen(false);
        }}
        placeholder="Add ticker"
        aria-label="Add ticker to my list"
        role="combobox"
        aria-expanded={show}
        aria-controls="ticker-search-results"
        aria-activedescendant={show ? `ticker-hit-${active}` : undefined}
        autoComplete="off"
        className="field-pill w-full h-10 px-4 text-sm"
      />
      {show && (
        <ul
          id="ticker-search-results"
          role="listbox"
          className="absolute left-1 right-1 top-11 z-20 p-1.5 rounded-2xl bg-[var(--surface-2)] shadow-xl ring-1 ring-[var(--border-strong)]"
        >
          {hits.map((h, i) => (
            <li
              key={h.symbol}
              id={`ticker-hit-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(h.symbol)}
              onMouseEnter={() => setActive(i)}
              className={clsx("flex items-center gap-3 h-11 px-2 rounded-xl cursor-pointer text-sm", i === active && "bg-[var(--border-strong)]")}
            >
              <Logo ticker={h.symbol.split("-")[0]} size={24} />
              <span className="font-medium shrink-0">{h.symbol}</span>
              <span className="truncate text-xs text-[var(--muted)]">{h.name}</span>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

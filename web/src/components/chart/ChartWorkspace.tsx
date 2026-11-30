"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import clsx from "clsx";
import { Columns2, Copy, Grid2x2, Link2, PanelRight, Plus, Square, Star, X } from "lucide-react";
import { fetchOptions, type OptionsRec } from "@/lib/api";
import { fetchSetup, isCrypto, SURGES, type SetupDay, type SetupState } from "@/lib/chartDatafeed";
import { fmtPrice, LISTS, type ListRow } from "./lists";
import { Logo } from "@/components/Logo";
import { lookKey, TVChart } from "./TVChart";

type Slot = { symbol: string; interval: string };
type Grid = 1 | 2 | 4;
// A tab always carries 4 slots so switching the grid keeps each pane's symbol.
type Tab = { id: string; name?: string; grid: Grid; sync: boolean; slots: Slot[] };
type Workspace = { tabs: Tab[]; active: string; watch: string[]; panel: boolean; list?: string };

const STORE = "sf:chart:workspace";
const chartKey = (tabId: string, slot: number) => `sf:chart:${tabId}:${slot}`;
const newId = () => Math.random().toString(36).slice(2, 9);
const newTab = (symbol = "SPY"): Tab => ({
  id: newId(), grid: 1, sync: true,
  slots: Array.from({ length: 4 }, () => ({ symbol, interval: "1D" })),
});
// Wallet look: soft raised cards and pill trays floating on the canvas.
const CARD = "rounded-3xl bg-[var(--surface)]";
const TRAY = "flex items-center gap-1 p-1 rounded-full bg-[var(--surface)]";
const GRIDS = [
  [1, Square, "One chart"],
  [2, Columns2, "Two charts"],
  [4, Grid2x2, "Four charts"],
] as const;

function load(): Workspace {
  try {
    const ws = JSON.parse(localStorage.getItem(STORE) ?? "null") as Workspace | null;
    if (ws?.tabs?.length) return ws;
  } catch {}
  const tab = newTab();
  return { tabs: [tab], active: tab.id, watch: [], panel: window.innerWidth >= 768 };
}

export function ChartWorkspace() {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [focus, setFocus] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);

  // localStorage only exists in the browser: load after mount.
  useEffect(() => setWs(load()), []);

  // ?symbol= loads that ticker: a deep link, or "Open chart" from a modal.
  const want = useSearchParams().get("symbol")?.toUpperCase();
  useEffect(() => {
    if (!want) return;
    setWs((w) => {
      if (!w) return w;
      const id = (w.tabs.find((t) => t.id === w.active) ?? w.tabs[0]).id;
      return {
        ...w,
        tabs: w.tabs.map((t) =>
          t.id === id ? { ...t, slots: t.slots.map((s, i) => (t.sync || i === 0 ? { ...s, symbol: want } : s)) } : t,
        ),
      };
    });
  }, [want]);

  useEffect(() => {
    if (ws) localStorage.setItem(STORE, JSON.stringify(ws));
  }, [ws]);

  if (!ws) return null;
  const tab = ws.tabs.find((t) => t.id === ws.active) ?? ws.tabs[0];
  const slot = Math.min(focus, tab.grid - 1);
  const symbol = tab.slots[slot].symbol;

  const patchTab = (id: string, fn: (t: Tab) => Tab) =>
    setWs((w) => w && { ...w, tabs: w.tabs.map((t) => (t.id === id ? fn(t) : t)) });

  // A symbol change follows the tab's sync setting; an interval change stays in its pane.
  const patchSlot = (i: number, next: Partial<Slot>) =>
    patchTab(tab.id, (t) => ({
      ...t,
      slots: t.slots.map((s, j) =>
        j === i ? { ...s, ...next } : t.sync && next.symbol ? { ...s, symbol: next.symbol } : s,
      ),
    }));

  const addTab = (from?: Tab) => {
    const t = from ? { ...from, id: newId(), name: from.name && `${from.name} copy` } : newTab(symbol);
    if (from) {
      from.slots.forEach((_, i) => {
        for (const key of [chartKey, (id: string, n: number) => lookKey(chartKey(id, n))]) {
          const saved = localStorage.getItem(key(from.id, i));
          if (saved) localStorage.setItem(key(t.id, i), saved);
        }
      });
    }
    setWs((w) => w && { ...w, tabs: [...w.tabs, t], active: t.id });
  };

  const closeTab = (id: string) => {
    for (let i = 0; i < 4; i++) {
      localStorage.removeItem(chartKey(id, i));
      localStorage.removeItem(lookKey(chartKey(id, i)));
    }
    setWs((w) => {
      if (!w) return w;
      const tabs = w.tabs.filter((t) => t.id !== id);
      return { ...w, tabs, active: w.active === id ? tabs[Math.max(0, w.tabs.findIndex((t) => t.id === id) - 1)].id : w.active };
    });
  };

  const toggleWatch = (s: string) =>
    setWs((w) => w && { ...w, watch: w.watch.includes(s) ? w.watch.filter((x) => x !== s) : [...w.watch, s] });

  return (
    <div className="fixed inset-0 z-10 flex flex-col gap-2 p-2 bg-[var(--background)]">
      <div className="flex items-center gap-2 shrink-0">
        <div className={clsx(TRAY, "min-w-0 overflow-x-auto")} role="tablist" aria-label="Chart tabs">
          {ws.tabs.map((t) => {
            const active = t.id === tab.id;
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={active}
                tabIndex={0}
                onClick={() => setWs({ ...ws, active: t.id })}
                onKeyDown={(e) => e.key === "Enter" && setWs({ ...ws, active: t.id })}
                onDoubleClick={() => setRenaming(t.id)}
                title="Double-click to rename"
                className={clsx(
                  "group flex items-center gap-1.5 h-9 pl-4 pr-2 rounded-full text-sm font-medium cursor-pointer shrink-0",
                  active ? "bg-[var(--surface-2)] text-white" : "text-[var(--muted)] hover:text-white",
                )}
              >
                {renaming === t.id ? (
                  <input
                    autoFocus
                    defaultValue={t.name ?? t.slots[0].symbol}
                    className="w-24 h-6 px-1 text-sm bg-transparent"
                    onBlur={(e) => {
                      const name = e.target.value.trim() || undefined;
                      patchTab(t.id, (x) => ({ ...x, name }));
                      setRenaming(null);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                ) : (
                  <span className="mono">{t.name ?? t.slots.slice(0, t.grid).map((s) => s.symbol).filter((s, i, a) => a.indexOf(s) === i).join(" · ")}</span>
                )}
                {ws.tabs.length > 1 && (
                  <button
                    aria-label="Close tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                    className={clsx("p-1 rounded-full hover:bg-[var(--border-strong)]", !active && "opacity-0 group-hover:opacity-100")}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
          <IconButton label="New tab" onClick={() => addTab()}><Plus className="w-4 h-4" /></IconButton>
          <IconButton label="Duplicate tab" onClick={() => addTab(tab)}><Copy className="w-4 h-4" /></IconButton>
        </div>

        <div className={clsx(TRAY, "ml-auto shrink-0")}>
          {GRIDS.map(([n, Icon, label]) => (
            <IconButton key={n} label={label} on={tab.grid === n} onClick={() => patchTab(tab.id, (t) => ({ ...t, grid: n }))}>
              <Icon className="w-4 h-4" />
            </IconButton>
          ))}
          <IconButton
            label={tab.sync ? "Symbol sync on: every chart in this tab follows" : "Symbol sync off: each chart keeps its own symbol"}
            on={tab.sync}
            toggle
            onClick={() => patchTab(tab.id, (t) => ({ ...t, sync: !t.sync }))}
          >
            <Link2 className="w-4 h-4" />
          </IconButton>
          <IconButton label="Watchlist panel" on={ws.panel} toggle onClick={() => setWs({ ...ws, panel: !ws.panel })}>
            <PanelRight className="w-4 h-4" />
          </IconButton>
        </div>
      </div>

      <div className="relative flex flex-1 min-h-0 gap-2">
        <div
          className={clsx(
            "grid flex-1 min-w-0 gap-2",
            tab.grid >= 2 && "grid-cols-2",
            tab.grid === 4 && "grid-rows-2",
          )}
        >
          {tab.slots.slice(0, tab.grid).map((s, i) => (
            <div
              key={chartKey(tab.id, i)}
              className={clsx(CARD, "min-h-0 min-w-0 overflow-hidden", tab.grid > 1 && i === slot && "ring-2 ring-[var(--accent)]")}
            >
              <TVChart
                storageKey={chartKey(tab.id, i)}
                symbol={s.symbol}
                interval={s.interval}
                onChange={(next) => patchSlot(i, next)}
                onFocus={() => setFocus(i)}
              />
            </div>
          ))}
        </div>

        {ws.panel && (
          <aside className="w-80 shrink-0 flex flex-col gap-2 min-h-0 overflow-y-auto rounded-3xl bg-[var(--background)] max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-20 max-md:w-full">
            <SetupCard symbol={symbol} starred={ws.watch.includes(symbol)} onStar={() => toggleWatch(symbol)} />
            <Lists
              current={symbol}
              mine={ws.watch}
              active={ws.list ?? LISTS[0].key}
              onActive={(list) => setWs({ ...ws, list })}
              onPick={(s) => patchSlot(slot, { symbol: s })}
              onRemove={toggleWatch}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function IconButton({
  label, on, toggle, onClick, children,
}: {
  label: string;
  on?: boolean;
  toggle?: boolean; // an on/off switch (accent tint) rather than one choice of several (filled)
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      aria-pressed={on}
      onClick={onClick}
      className={clsx(
        "w-9 h-9 shrink-0 inline-flex items-center justify-center rounded-full transition-colors",
        !on && "text-[var(--muted)] hover:text-white hover:bg-[var(--surface-2)]",
        on && (toggle ? "bg-[var(--accent)]/20 text-[var(--accent)]" : "bg-[var(--foreground)] text-[var(--background)]"),
      )}
    >
      {children}
    </button>
  );
}

const pct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%`;

// One vocabulary for the card and the chart's shading (the "Setup zones" indicator uses the same colours).
const SETUP: Record<SetupState, { label: string; text: string; fill: string; why: (d: SetupDay) => string }> = {
  leap: {
    label: "LEAP call setup", text: "text-[var(--success-fg)]", fill: "bg-[var(--success-fg)]",
    why: () => "Top 30% of about 500 stocks on past-year strength.",
  },
  falling: {
    label: "Strong year, falling now", text: "text-[var(--warning-fg)]", fill: "bg-[var(--warning-fg)]",
    why: (d) => `Still top-ranked on the past year, but down ${Math.abs(Math.round(d.ret_1m * 100))}% in the last month, which the rank does not count.`,
  },
  neutral: {
    label: "Neutral", text: "text-[var(--muted)]", fill: "bg-[var(--accent)]",
    why: () => "Middle of the pack on past-year strength.",
  },
  weak: {
    label: "Weak: skip calls", text: "text-[var(--danger-fg)]", fill: "bg-[var(--danger-fg)]",
    why: () => "Bottom 20% of about 500 stocks on past-year strength.",
  },
};

/** Score, verdict and the site's suggested contract for the focused chart's symbol. */
function SetupCard({ symbol, starred, onStar }: { symbol: string; starred: boolean; onStar: () => void }) {
  const [day, setDay] = useState<SetupDay | null>(null);
  const [lastSurge, setLastSurge] = useState<SetupDay | null>(null);
  const [rec, setRec] = useState<OptionsRec | null>(null);
  const [missing, setMissing] = useState(false);
  const crypto = isCrypto(symbol);

  useEffect(() => {
    let dead = false;
    setDay(null);
    setLastSurge(null);
    setRec(null);
    setMissing(crypto);
    if (crypto) return;
    fetchSetup(symbol, 63)
      .then((d) => {
        if (dead) return;
        setDay(d[d.length - 1]);
        setLastSurge([...d].reverse().find((x) => x.surge) ?? null);
      })
      .catch(() => !dead && setMissing(true));
    fetchOptions(symbol, 1).then((r) => !dead && setRec(r)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [symbol, crypto]);

  const score = day ? Math.round(day.signal) : null;
  const setup = day && SETUP[day.state];
  const pick = rec?.recommendations[0];

  return (
    <div className={clsx(CARD, "p-4 space-y-3 shrink-0")}>
      <div className="flex items-center gap-3">
        <Logo ticker={symbol.split("-")[0]} size={40} />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold leading-tight truncate">{symbol}</div>
          {setup && <div className={clsx("text-xs", setup.text)}>{setup.label}</div>}
          {missing && (
            <div className="text-xs text-[var(--muted)]">{crypto ? "No setup score or options for crypto" : "Not enough history to score"}</div>
          )}
        </div>
        {score != null && (
          <div className="text-right leading-none" title="Momentum rank: where this stock stands among about 500 on past-year strength, 0 to 100">
            <div className="text-4xl font-semibold tracking-tight tabular-nums">{score}</div>
            <div className="mt-1 text-[11px] text-[var(--muted)]">of 100</div>
          </div>
        )}
      </div>

      {day && setup && (
        <>
          <div className="h-2 rounded-full bg-[var(--surface-2)] overflow-hidden" aria-hidden>
            <div className={clsx("h-full rounded-full", setup.fill)} style={{ width: `${score}%` }} />
          </div>
          <p className="text-xs leading-relaxed text-[var(--muted)]">{setup.why(day)}</p>
          {lastSurge && (
            <div className="rounded-2xl bg-[var(--surface-2)] p-3 space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className="w-3 h-3 rounded-full" style={{ background: SURGES[lastSurge.surge!].color }} />
                {SURGES[lastSurge.surge!].label}
                <span className="ml-auto text-xs font-normal text-[var(--muted)]">
                  {new Date(`${lastSurge.date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </span>
              </div>
              <div className="text-xs text-[var(--muted)]">
                Latest volume surge: {lastSurge.rvol!.toFixed(1)}× normal volume, {lastSurge.ret_1d >= 0 ? "+" : ""}
                {(lastSurge.ret_1d * 100).toFixed(1)}% on the day.
              </div>
            </div>
          )}
          <dl className="grid grid-cols-3 gap-1.5">
            <Stat k="Past year" v={pct(day.mom_ret)} title="Return over the past year, leaving out the last month" />
            <Stat k="Last month" v={pct(day.ret_1m)} title="Return over the last 21 trading days" />
            <Stat k="vs SPY" v={`${Math.round(day.resmom)}`} title="Strength against SPY after removing the market's move, ranked 0 to 100" />
            <Stat k="Volume" v={day.rvol ? `${day.rvol.toFixed(1)}×` : "–"} title="Latest day's volume against its 50-day average" />
            <Stat k="Vol. pickup" v={`${Math.round(day.volshock)}`} title="Last 5 days of volume against the 50 before, ranked 0 to 100" />
            <Stat k="Volatility" v={`${(day.rv * 100).toFixed(0)}%`} title="Annualised volatility over the past year" />
          </dl>
          <div className="space-y-1 text-[11px] text-[var(--muted)]">
            <div>
              Chart bubbles: volume surges (2× normal or more). Bigger = more volume (the number is the multiple
              when 3× or more). Surges a few days apart stack in one column; hover a bubble for its date.
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {(Object.keys(SURGES) as (keyof typeof SURGES)[]).map((k) => (
                <span key={k} className="inline-flex items-center gap-1" title={SURGES[k].why}>
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: SURGES[k].color }} />
                  {SURGES[k].label}
                </span>
              ))}
            </div>
          </div>
        </>
      )}

      {pick && (
        <div className="rounded-2xl bg-[var(--surface-2)] p-3">
          <div className="text-xs text-[var(--muted)]">{rec!.mode === "squeeze" ? "Suggested squeeze call" : "Suggested LEAP"}</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">
              ${pick.strike} call · {new Date(`${pick.expiry}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
            </span>
            <span className="text-sm font-semibold tabular-nums">${Math.round(pick.cost_per_contract).toLocaleString()}</span>
          </div>
        </div>
      )}

      <Link href={crypto ? "/crypto" : `/t/${symbol}`} className="btn btn-primary w-full justify-center">
        {crypto ? "Open crypto scan" : "Full analysis"}
      </Link>
    </div>
  );
}

function Stat({ k, v, title }: { k: string; v: string; title: string }) {
  return (
    <div className="flex flex-col-reverse rounded-2xl bg-[var(--surface-2)] px-2.5 py-2" title={title}>
      <dt className="text-[11px] text-[var(--muted)] truncate">{k}</dt>
      <dd className="text-sm font-semibold tabular-nums">{v}</dd>
    </div>
  );
}

type Loaded = ({ rows: ListRow[]; note?: string } | { error: string }) & { at: number };
const LIST_MAX_AGE_MS = 5 * 60_000; // the server re-runs its scans every 10 to 30 minutes

/** "My list" on top, then one tab per scan. A tab loads when opened and again once it is 5 minutes old. */
function Lists({
  current, mine, active, onActive, onPick, onRemove,
}: {
  current: string;
  mine: string[];
  active: string;
  onActive: (key: string) => void;
  onPick: (s: string) => void;
  onRemove: (s: string) => void;
}) {
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [add, setAdd] = useState("");
  const source = LISTS.find((l) => l.key === active) ?? LISTS[0];
  const data = loaded[source.key];

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const stale = !data || now - data.at > LIST_MAX_AGE_MS;

  useEffect(() => {
    if (!stale) return;
    const at = Date.now();
    source.load()
      .then((d) => setLoaded((all) => ({ ...all, [source.key]: { ...d, at } })))
      .catch((e) => setLoaded((all) => ({ ...all, [source.key]: { error: (e as Error).message, at } })));
  }, [source, stale]);

  const rowClass = "w-full flex items-center justify-between gap-2 h-12 px-2 rounded-2xl text-sm";
  const name = (r: ListRow) => (
    <span className="flex items-center gap-3 min-w-0">
      <Logo ticker={r.label.split("/")[0]} size={28} />
      <span className="flex flex-col items-start min-w-0 leading-tight">
        <span className="font-medium truncate">{r.label}</span>
        {r.price != null && <span className="text-xs text-[var(--muted)] tabular-nums">{fmtPrice(r.price)}</span>}
      </span>
    </span>
  );
  const row = (r: ListRow, i: number, right: React.ReactNode) => (
    <li key={`${r.label}-${i}`}>
      {r.pick ? (
        <button
          onClick={() => onPick(r.pick!)}
          className={clsx(rowClass, "hover:bg-[var(--surface-2)]", r.pick === current && "bg-[var(--surface-2)]")}
        >
          {name(r)}
          <span className="flex items-center gap-2 shrink-0">{right}</span>
        </button>
      ) : (
        <div className={rowClass}>
          {name(r)}
          <span className="flex items-center gap-2 shrink-0">{right}</span>
        </div>
      )}
    </li>
  );

  return (
    <div className={clsx(CARD, "grow shrink-0 p-2")}>
      <h2 className="px-2 pt-2 pb-2 text-sm font-semibold">My list</h2>
      <form
        className="px-1 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          const s = add.trim().toUpperCase();
          if (s && !mine.includes(s)) onRemove(s); // toggles it on
          if (s) onPick(s);
          setAdd("");
        }}
      >
        <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add ticker" aria-label="Add ticker to my list" className="field-pill w-full h-10 px-4 text-sm" />
      </form>
      <ul>
        {mine.map((s, i) =>
          row(
            { label: s, pick: s },
            i,
            <span
              role="button"
              tabIndex={0}
              aria-label={`Remove ${s}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(s);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.stopPropagation(), onRemove(s))}
              className="w-7 h-7 inline-flex items-center justify-center rounded-full text-[var(--muted)] hover:text-white hover:bg-[var(--border-strong)]"
            >
              <X className="w-3.5 h-3.5" />
            </span>,
          ),
        )}
      </ul>

      <div role="tablist" aria-label="Scans" className="flex flex-wrap gap-1.5 px-1 pt-4 pb-2">
        {LISTS.map((l) => (
          <button
            key={l.key}
            role="tab"
            aria-selected={l.key === source.key}
            onClick={() => onActive(l.key)}
            className={clsx(
              "h-8 px-3 rounded-full text-xs font-medium transition-colors",
              l.key === source.key ? "bg-[var(--foreground)] text-[var(--background)]" : "bg-[var(--surface-2)] text-[var(--muted)] hover:text-white",
            )}
          >
            {l.label}
          </button>
        ))}
      </div>
      <div className="flex items-start justify-between gap-3 px-2 py-1 text-xs text-[var(--muted)]">
        <span>
          {!data && <span className="animate-pulse">loading…</span>}
          {data && ("error" in data ? `unavailable: ${data.error}` : data.note ?? (data.rows.length === 0 && "nothing to show"))}
        </span>
        <Link href={source.href} className="shrink-0 text-[var(--accent)]">full table</Link>
      </div>
      <ul>
        {data && "rows" in data &&
          data.rows.map((r, i) =>
            row(
              r,
              i,
              <>
                {r.tag && <span className={clsx("tag", r.tone ? `tag-${r.tone}` : "tag-outline")}>{r.tag}</span>}
                {r.value && <span className="font-medium tabular-nums text-right">{r.value}</span>}
              </>,
            ),
          )}
      </ul>
    </div>
  );
}

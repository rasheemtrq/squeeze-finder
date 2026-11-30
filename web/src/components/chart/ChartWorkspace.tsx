"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Columns2, Copy, Grid2x2, Link2, PanelRight, Plus, Square, Star, X } from "lucide-react";
import { fetchOptions, fetchOptionsScan, type OptionsPlay, type OptionsRec } from "@/lib/api";
import { fetchSetup, type SetupDay } from "@/lib/chartDatafeed";
import { TVChart } from "./TVChart";

type Slot = { symbol: string; interval: string };
type Grid = 1 | 2 | 4;
// A tab always carries 4 slots so switching the grid keeps each pane's symbol.
type Tab = { id: string; name?: string; grid: Grid; sync: boolean; slots: Slot[] };
type Workspace = { tabs: Tab[]; active: string; watch: string[]; panel: boolean };

const STORE = "sf:chart:workspace";
const chartKey = (tabId: string, slot: number) => `sf:chart:${tabId}:${slot}`;
const newId = () => Math.random().toString(36).slice(2, 9);
const newTab = (symbol = "SPY"): Tab => ({
  id: newId(), grid: 1, sync: true,
  slots: Array.from({ length: 4 }, () => ({ symbol, interval: "1D" })),
});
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
  return { tabs: [tab], active: tab.id, watch: [], panel: true };
}

export function ChartWorkspace() {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [focus, setFocus] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);

  // localStorage only exists in the browser: load after mount, then apply ?symbol=.
  useEffect(() => {
    const next = load();
    const want = new URLSearchParams(window.location.search).get("symbol")?.toUpperCase();
    if (want) {
      const tab = next.tabs.find((t) => t.id === next.active) ?? next.tabs[0];
      tab.slots = tab.slots.map((s, i) => (tab.sync || i === 0 ? { ...s, symbol: want } : s));
    }
    setWs(next);
  }, []);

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
        const saved = localStorage.getItem(chartKey(from.id, i));
        if (saved) localStorage.setItem(chartKey(t.id, i), saved);
      });
    }
    setWs((w) => w && { ...w, tabs: [...w.tabs, t], active: t.id });
  };

  const closeTab = (id: string) => {
    for (let i = 0; i < 4; i++) localStorage.removeItem(chartKey(id, i));
    setWs((w) => {
      if (!w) return w;
      const tabs = w.tabs.filter((t) => t.id !== id);
      return { ...w, tabs, active: w.active === id ? tabs[Math.max(0, w.tabs.findIndex((t) => t.id === id) - 1)].id : w.active };
    });
  };

  const toggleWatch = (s: string) =>
    setWs((w) => w && { ...w, watch: w.watch.includes(s) ? w.watch.filter((x) => x !== s) : [...w.watch, s] });

  return (
    <div className="fixed inset-x-0 top-12 bottom-0 z-10 flex flex-col bg-[var(--background)]">
      <div className="flex items-center gap-1 h-10 px-2 border-b border-[var(--border)] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto" role="tablist" aria-label="Chart tabs">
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
                  "group flex items-center gap-1.5 h-7 pl-3 pr-1.5 rounded-full text-xs cursor-pointer shrink-0",
                  active ? "bg-[var(--surface-2)] text-white" : "text-[var(--muted)] hover:text-white",
                )}
              >
                {renaming === t.id ? (
                  <input
                    autoFocus
                    defaultValue={t.name ?? t.slots[0].symbol}
                    className="w-24 h-5 px-1 text-xs bg-transparent"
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
                    className={clsx("p-0.5 rounded-full hover:bg-[var(--border-strong)]", !active && "opacity-0 group-hover:opacity-100")}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <IconButton label="New tab" onClick={() => addTab()}><Plus className="w-4 h-4" /></IconButton>
        <IconButton label="Duplicate tab" onClick={() => addTab(tab)}><Copy className="w-3.5 h-3.5" /></IconButton>

        <div className="ml-auto flex items-center gap-1">
          {GRIDS.map(([n, Icon, label]) => (
            <IconButton key={n} label={label} on={tab.grid === n} onClick={() => patchTab(tab.id, (t) => ({ ...t, grid: n }))}>
              <Icon className="w-4 h-4" />
            </IconButton>
          ))}
          <IconButton
            label={tab.sync ? "Symbol sync on: every chart in this tab follows" : "Symbol sync off: each chart keeps its own symbol"}
            on={tab.sync}
            onClick={() => patchTab(tab.id, (t) => ({ ...t, sync: !t.sync }))}
          >
            <Link2 className="w-4 h-4" />
          </IconButton>
          <IconButton label="Watchlist panel" on={ws.panel} onClick={() => setWs({ ...ws, panel: !ws.panel })}>
            <PanelRight className="w-4 h-4" />
          </IconButton>
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        <div
          className={clsx(
            "grid flex-1 min-w-0 gap-px bg-[var(--border-strong)]",
            tab.grid >= 2 && "grid-cols-2",
            tab.grid === 4 && "grid-rows-2",
          )}
        >
          {tab.slots.slice(0, tab.grid).map((s, i) => (
            <div
              key={chartKey(tab.id, i)}
              className={clsx("min-h-0 min-w-0 bg-[var(--background)]", tab.grid > 1 && i === slot && "outline outline-1 outline-[var(--accent)] z-[1]")}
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
          <aside className="w-72 shrink-0 border-l border-[var(--border)] flex flex-col min-h-0">
            <SetupCard symbol={symbol} starred={ws.watch.includes(symbol)} onStar={() => toggleWatch(symbol)} />
            <Watchlist current={symbol} mine={ws.watch} onPick={(s) => patchSlot(slot, { symbol: s })} onRemove={toggleWatch} />
          </aside>
        )}
      </div>
    </div>
  );
}

function IconButton({ label, on, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      aria-label={label}
      title={label}
      aria-pressed={on}
      onClick={onClick}
      className={clsx(
        "w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-full",
        on ? "bg-[var(--surface-2)] text-white" : "text-[var(--muted)] hover:text-white hover:bg-[var(--surface-2)]",
      )}
    >
      {children}
    </button>
  );
}

const pct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%`;

/** Score, verdict and the site's suggested contract for the focused chart's symbol. */
function SetupCard({ symbol, starred, onStar }: { symbol: string; starred: boolean; onStar: () => void }) {
  const [day, setDay] = useState<SetupDay | null>(null);
  const [rec, setRec] = useState<OptionsRec | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let dead = false;
    setDay(null);
    setRec(null);
    setMissing(false);
    fetchSetup(symbol).then((d) => !dead && setDay(d[0])).catch(() => !dead && setMissing(true));
    fetchOptions(symbol, 1).then((r) => !dead && setRec(r)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [symbol]);

  const score = day ? Math.round(day.signal) : null;
  const verdict = score == null ? null : score >= 70 ? "LEAP call setup" : score <= 20 ? "Weak: skip calls" : "Neutral";
  const pick = rec?.recommendations[0];

  return (
    <div className="p-3 border-b border-[var(--border)] space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="mono text-base font-medium">{symbol}</span>
          <button aria-label={starred ? "Remove from my list" : "Add to my list"} title={starred ? "Remove from my list" : "Add to my list"} onClick={onStar}>
            <Star className={clsx("w-3.5 h-3.5", starred ? "fill-[var(--warning-fg)] text-[var(--warning-fg)]" : "text-[var(--muted)]")} />
          </button>
        </div>
        <Link href={`/t/${symbol}`} className="text-[var(--accent)]">full analysis</Link>
      </div>

      {missing && <div className="text-[var(--muted)]">Not enough price history to score this one.</div>}
      {day && (
        <>
          <div className="flex items-baseline justify-between">
            <span className="mono text-2xl tabular-nums">{score}<span className="text-xs text-[var(--muted)]"> / 100</span></span>
            <span className={clsx("tag", score! >= 70 ? "tag-green" : score! <= 20 ? "tag-red" : "tag-outline")}>{verdict}</span>
          </div>
          {day.squeeze_watch && (
            <div className="tag tag-yellow">Squeeze watch: check short interest</div>
          )}
          <dl className="space-y-1 mono">
            <Stat k="Past year, excl. last month" v={pct(day.mom_ret)} />
            <Stat k="Last month" v={pct(day.ret_1m)} />
            <Stat k="Strength vs SPY" v={`${Math.round(day.resmom)} / 100`} />
            <Stat k="Volume pickup" v={`${Math.round(day.volshock)} / 100`} />
            <Stat k="Latest volume" v={day.rvol ? `${day.rvol.toFixed(1)}× average` : "–"} />
            <Stat k="1-year volatility" v={`${(day.rv * 100).toFixed(0)}%`} />
          </dl>
        </>
      )}

      {pick && (
        <div className="pt-2 border-t border-[var(--border)]">
          <div className="text-[var(--muted)]">{rec!.mode === "squeeze" ? "Suggested squeeze call" : "Suggested LEAP"}</div>
          <div className="mono">
            ${pick.strike} call · {pick.expiry} · <span className="text-white">${Math.round(pick.cost_per_contract).toLocaleString()}</span>/contract
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-[var(--muted)] font-sans truncate">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}

function Watchlist({ current, mine, onPick, onRemove }: { current: string; mine: string[]; onPick: (s: string) => void; onRemove: (s: string) => void }) {
  const [plays, setPlays] = useState<OptionsPlay[] | null>(null);
  const [add, setAdd] = useState("");

  useEffect(() => {
    fetchOptionsScan(30).then((d) => setPlays(d.results)).catch(() => setPlays([]));
  }, []);

  const row = (s: string, right: React.ReactNode) => (
    <li key={s}>
      <button
        onClick={() => onPick(s)}
        className={clsx(
          "w-full flex items-center justify-between h-8 px-3 text-xs hover:bg-[var(--surface-2)]",
          s === current && "bg-[var(--surface)]",
        )}
      >
        <span className="mono">{s}</span>
        <span className="flex items-center gap-2">{right}</span>
      </button>
    </li>
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <h2 className="px-3 pt-3 pb-1 text-[10px] uppercase text-[var(--muted)]">My list</h2>
      <form
        className="px-3 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          const s = add.trim().toUpperCase();
          if (s && !mine.includes(s)) onRemove(s); // toggles it on
          if (s) onPick(s);
          setAdd("");
        }}
      >
        <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add ticker" aria-label="Add ticker to my list" className="w-full h-8 px-2 text-xs mono rounded-md bg-transparent" />
      </form>
      <ul>
        {mine.map((s) =>
          row(
            s,
            <span
              role="button"
              tabIndex={0}
              aria-label={`Remove ${s}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(s);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.stopPropagation(), onRemove(s))}
              className="text-[var(--muted)] hover:text-white"
            >
              <X className="w-3 h-3" />
            </span>,
          ),
        )}
      </ul>

      <h2 className="px-3 pt-4 pb-1 text-[10px] uppercase text-[var(--muted)]">Top plays from the scan</h2>
      {!plays && <div className="px-3 py-2 text-xs text-[var(--muted)] animate-pulse">loading scan…</div>}
      {plays?.length === 0 && <div className="px-3 py-2 text-xs text-[var(--muted)]">scan unavailable</div>}
      <ul>
        {plays?.map((p) =>
          row(
            p.ticker,
            <>
              <span className={clsx("tag", p.side === "call" ? "tag-green" : "tag-red")}>{p.side}</span>
              <span className="mono tabular-nums w-7 text-right">{p.score.toFixed(0)}</span>
            </>,
          ),
        )}
      </ul>
    </div>
  );
}

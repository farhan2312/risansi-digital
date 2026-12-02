"use client";

import { useUrlTable } from "./url-table";

/** One part of a card: its word (the filter's value), the SOs and pumps at it. */
export type DpSplit = { label: string; /** How it reads, when not as its filter value. */ text?: string; sos: number; pumps: number; tone: "good" | "part" | "wait" | "bad" | "none" };
/** A card: the filter it sets, its total, and its parts. */
export type DpCard = { key: string; title: string; sos: number; pumps: number; splits: DpSplit[] };

const DOT: Record<DpSplit["tone"], string> = {
  good: "bg-emerald-500",
  part: "bg-sky-500",
  wait: "bg-amber-500",
  bad: "bg-rose-500",
  none: "bg-slate-300 dark:bg-slate-600",
};

/**
 * The Dispatch Plan's cards, each split into its parts with their SOs (and
 * pumps): a part filters the plan to it, and again clears it. They count the
 * SOs the plan shows — the search, filters and Pump / Spare as they stand.
 */
export function DispatchPlanCards({ cards, showPumps }: { cards: DpCard[]; showPumps: boolean }) {
  const { getList, setParams, pending } = useUrlTable();
  return (
    <div className={`mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${pending ? "opacity-70" : ""}`}>
      {cards.map((c) => {
        const on = getList(c.key);
        return (
          <div key={c.key} className="rounded-xl border border-card-border bg-surface p-3 shadow-sm">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">{c.title}</span>
              <span className="text-lg font-bold tabular-nums text-foreground">
                {c.sos}
                {showPumps && <span className="ml-1 text-[11px] font-normal text-muted">{c.pumps} pumps</span>}
              </span>
            </div>
            <ul className="space-y-0.5">
              {c.splits.map((s) => {
                const active = on.length === 1 && on[0] === s.label;
                return (
                  <li key={s.label}>
                    <button
                      type="button"
                      disabled={s.sos === 0 && !active}
                      onClick={() => setParams({ [c.key]: active ? null : s.label })}
                      title={active ? "Show all again" : `Show only ${s.text ?? s.label}`}
                      className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] transition-colors disabled:cursor-default disabled:opacity-50 ${
                        active ? "bg-primary/10 font-semibold text-primary" : "text-foreground enabled:hover:bg-background"
                      }`}
                    >
                      <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[s.tone]}`} aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{s.text ?? s.label}</span>
                      <span className="tabular-nums">{s.sos}</span>
                      {showPumps && <span className="w-14 text-right text-[11px] tabular-nums text-muted">{s.pumps} pumps</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

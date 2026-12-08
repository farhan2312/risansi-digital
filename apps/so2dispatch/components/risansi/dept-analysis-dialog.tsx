"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { BarChart3, Loader2, X } from "lucide-react";
import { loadDeptAnalysisAction, type DeptAnalysis } from "@/app/risansi/orders/board-actions";
import type { BoardDeptKey } from "@/lib/dept-board-keys";
import { PAGE_ACTIONS_SLOT } from "./page-heading";
import { DeptDashboard } from "./dept-dashboard";

const noop = () => () => {};

/**
 * The Analysis button in the top bar, and the department analysis it opens
 * in a wide pop-up over the page — its department (and Spare / Pump) switched
 * in place. `query` is the page's filter.
 */
export function DeptAnalysisDialog({ dept, query }: { dept: BoardDeptKey; query: string }) {
  const slot = useSyncExternalStore(
    noop,
    () => document.getElementById(PAGE_ACTIONS_SLOT),
    () => null
  );
  const [open, setOpen] = useState(false);
  const button = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F5496]/30 bg-surface px-3 text-sm font-semibold text-[#1F3864] transition-colors hover:bg-[#2F5496]/5 dark:text-sky-300"
    >
      <BarChart3 className="h-4 w-4" />
      <span className="hidden sm:inline">Analysis</span>
    </button>
  );
  return (
    <>
      {slot && createPortal(button, slot)}
      {open && <Dialog initialDept={dept} query={query} onClose={() => setOpen(false)} />}
    </>
  );
}

function Dialog({ initialDept, query, onClose }: { initialDept: BoardDeptKey; query: string; onClose: () => void }) {
  const [dept, setDept] = useState(initialDept);
  const [qs, setQs] = useState(query);
  const [state, setState] = useState<{ key: string; data?: DeptAnalysis; error?: string } | null>(null);
  const key = `${dept}?${qs}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  useEffect(() => {
    let live = true;
    loadDeptAnalysisAction(dept, qs)
      .then((r) => live && setState(r.ok ? { key, data: r.data } : { key, error: r.error }))
      .catch(() => live && setState({ key, error: "Could not load the analysis." }));
    return () => {
      live = false;
    };
  }, [dept, qs, key]);

  const current = state?.key === key ? state : null;
  const shown = current?.data ?? state?.data;
  const setKind = (k: "spare" | "pump") => {
    const p = new URLSearchParams(qs);
    p.set("type", k);
    setQs(p.toString());
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Department analysis"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative h-[94vh] w-full max-w-[110rem] overflow-y-auto rounded-t-2xl bg-background p-4 shadow-2xl ring-1 ring-black/5 sm:rounded-2xl sm:p-6"
      >
        {!shown ? (
          current?.error ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-rose-700">
              {current.error}
              <button type="button" onClick={onClose} className="inline-flex items-center gap-1 rounded-lg border border-card-border px-3 py-1.5 text-foreground">
                <X className="h-4 w-4" /> Close
              </button>
            </div>
          ) : (
            <p className="flex h-full items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the analysis…
            </p>
          )
        ) : (
          <div className={current ? "" : "pointer-events-none opacity-60 transition-opacity"}>
            {!current && (
              <span className="fixed left-1/2 top-8 z-10 -translate-x-1/2 rounded-full bg-surface px-3 py-1 text-xs text-muted shadow">
                <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" /> Loading…
              </span>
            )}
            <DeptDashboard
              dept={current ? dept : (state?.key.split("?")[0] as BoardDeptKey)}
              cards={shown.cards}
              rows={shown.rows}
              kind={shown.kind}
              today={shown.today}
              scope={shown.scope}
              query={qs}
              showClient={shown.showClient}
              showValue={shown.showClient}
              navDepts={shown.depts.length ? shown.depts : undefined}
              modal={{ onClose, onDept: setDept, onKind: setKind }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

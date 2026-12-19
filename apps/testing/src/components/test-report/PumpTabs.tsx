"use client";

import { CircleCheck, CircleDashed } from "lucide-react";
import { cn } from "@/lib/utils";
import { pumpNumbers } from "@/lib/pumpProgress";

interface PumpTabsProps {
  /** How many pumps the requisition tests (its Test Qty). */
  count: number;
  active: number;
  /** Pumps whose report in this format is already submitted. */
  done: Set<number>;
  onSelect: (pumpNo: number) => void;
}

/** Pump 1 / Pump 2 / ... tabs above a report form, one per pump the
 * requisition tests, each marked once its report is submitted. */
const PumpTabs = ({ count, active, done, onSelect }: PumpTabsProps) => (
  <div className="tw-reset flex flex-col gap-2">
    <div className="flex items-center justify-between gap-3">
      <p className="m-0 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Pumps in this testing summary</p>
      <p className="m-0 text-xs font-medium text-muted-foreground tabular-nums">
        {done.size} of {count} submitted
      </p>
    </div>
    <div role="tablist" aria-label="Pump" className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-card p-1.5">
      {pumpNumbers(count).map((n) => {
        const isActive = n === active;
        const isDone = done.has(n);
        const Icon = isDone ? CircleCheck : CircleDashed;
        return (
          <button
            key={n}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelect(n)}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors",
              isActive
                ? "border-accent bg-accent text-white shadow-sm"
                : "border-transparent bg-transparent text-text-h hover:bg-secondary"
            )}
          >
            <Icon
              className={cn("size-4", isActive ? "text-white" : isDone ? "text-pos" : "text-muted-foreground")}
              aria-hidden="true"
            />
            Pump {n}
            <span className="sr-only">{isDone ? "(submitted)" : "(to fill)"}</span>
          </button>
        );
      })}
    </div>
  </div>
);

export default PumpTabs;

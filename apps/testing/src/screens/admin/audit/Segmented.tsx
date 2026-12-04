"use client";

import { cn } from "@/lib/utils";

interface SegmentedProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

/** Small pill toggle for switching a card's metric ("Events | Users | Active time"): the same look as
 * the shadcn segmented switches elsewhere (components/filters/segmented.ts). */
const Segmented = <T extends string>({ options, value, onChange, ariaLabel }: SegmentedProps<T>) => (
  <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label={ariaLabel}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        aria-pressed={value === o.value}
        className={cn(
          "h-7 cursor-pointer rounded-md border-0 px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          value === o.value ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground hover:text-foreground"
        )}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export default Segmented;

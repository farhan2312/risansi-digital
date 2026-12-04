"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { cn } from "@/lib/utils";

/** Radix Select can't hold an empty value, so "no filter" travels as this and becomes "" again on the way out. */
const ALL = "__all";

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  /** The filter's name: the trigger's accessible name, and shown inside it when `inlineLabel` is set. */
  label: string;
  allLabel: string;
  /** "" means no filter. */
  value: string;
  options: FilterOption[];
  /** Options set apart under a separator (e.g. "Uncategorised"). */
  extras?: FilterOption[];
  onChange: (value: string) => void;
  /** Show "Label:" in front of the chosen value, for a row of many filters. */
  inlineLabel?: boolean;
  className?: string;
}

/** One dashboard filter: a small shadcn Select that turns accent-tinted while it is narrowing the list. */
const FilterSelect = ({ label, allLabel, value, options, extras, onChange, inlineLabel, className }: FilterSelectProps) => (
  <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
    <SelectTrigger
      size="sm"
      aria-label={label}
      className={cn("min-w-[150px] max-w-[260px] justify-start bg-card [&>svg]:ml-auto", value && "border-accent-line bg-accent-soft/60 text-accent", className)}
    >
      {inlineLabel && <span className={cn("shrink-0", value ? "text-accent/80" : "text-muted-foreground")}>{label}:</span>}
      <span className={cn("min-w-0 truncate", inlineLabel && "font-semibold")}>
        <SelectValue placeholder={allLabel} />
      </span>
    </SelectTrigger>
    <SelectContent className="max-h-80">
      <SelectGroup>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectGroup>
      {extras && extras.length > 0 && (
        <>
          <SelectSeparator />
          {extras.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </>
      )}
    </SelectContent>
  </Select>
);

export default FilterSelect;

"use client";

import { ArrowRight, CalendarDays, Loader2, X } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { Separator } from "@/components/shadcn/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { presetLabel, presetValue, type DateRangeValue, type PresetKey } from "@/lib/dateRangePresets";

/** Radix Select can't hold an empty value, so "no filter" travels as this and becomes "" again on the way out. */
const ALL = "__all";

/** Segmented look for a shadcn ToggleGroup: a sunk track, the selected item raised on a card. */
const SEGMENTED = "rounded-lg bg-muted p-0.5 shadow-none";
const SEGMENT =
  "h-7 rounded-md px-3 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-sm";

interface FilterSelectProps {
  label: string;
  allLabel: string;
  value: string;
  options: { value: string; label: string }[];
  /** A last option set apart from the rest (e.g. "Uncategorised"). */
  extra?: { value: string; label: string };
  onChange: (value: string) => void;
}

const FilterSelect = ({ label, allLabel, value, options, extra, onChange }: FilterSelectProps) => (
  <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
    <SelectTrigger size="sm" aria-label={label} className={`min-w-[150px] max-w-[240px] bg-card ${value ? "border-accent-line text-accent" : ""}`}>
      <SelectValue placeholder={allLabel} />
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
      {extra && (
        <>
          <SelectSeparator />
          <SelectItem value={extra.value}>{extra.label}</SelectItem>
        </>
      )}
    </SelectContent>
  </Select>
);

interface FilterToolbarProps {
  presets: Exclude<PresetKey, "custom">[];
  range: DateRangeValue;
  onRangeChange: (next: DateRangeValue) => void;
  mine: boolean;
  onMineChange: (mine: boolean) => void;
  category: string;
  categoryOptions: readonly string[];
  onCategoryChange: (v: string) => void;
  model: string;
  modelOptions: string[];
  onModelChange: (v: string) => void;
  status: string;
  statusOptions: string[];
  onStatusChange: (v: string) => void;
  onClear: () => void;
  isLoading: boolean;
}

/** Every filter that narrows the dashboard, on one card: whose requisitions, the date window, and category / model / status. */
const FilterToolbar = (p: FilterToolbarProps) => {
  const filtersActive = !!(p.category || p.model || p.status);
  return (
    <Card className="gap-0 py-0 shadow-[0_1px_2px_rgba(10,22,40,0.04)]">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <ToggleGroup
          type="single"
          value={p.mine ? "mine" : "all"}
          onValueChange={(v) => v && p.onMineChange(v === "mine")}
          className={SEGMENTED}
          aria-label="Which requisitions"
        >
          <ToggleGroupItem value="all" className={SEGMENT}>
            All requisitions
          </ToggleGroupItem>
          <ToggleGroupItem value="mine" className={SEGMENT}>
            Created by me
          </ToggleGroupItem>
        </ToggleGroup>

        <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-6 md:block" />

        <ToggleGroup
          type="single"
          value={p.range.preset === "custom" ? "" : p.range.preset}
          onValueChange={(v) => v && p.onRangeChange(presetValue(v as Exclude<PresetKey, "custom">))}
          className={`${SEGMENTED} flex-wrap`}
          aria-label="Date range"
        >
          {p.presets.map((key) => (
            <ToggleGroupItem key={key} value={key} className={SEGMENT}>
              {presetLabel(key)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex items-center gap-1.5">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            type="date"
            value={p.range.from}
            max={p.range.to || undefined}
            onChange={(e) => p.onRangeChange({ ...p.range, preset: "custom", from: e.target.value })}
            aria-label="From date"
            className="h-8 w-[140px] bg-card text-xs"
          />
          <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="date"
            value={p.range.to}
            min={p.range.from || undefined}
            onChange={(e) => p.onRangeChange({ ...p.range, preset: "custom", to: e.target.value })}
            aria-label="To date"
            className="h-8 w-[140px] bg-card text-xs"
          />
        </div>

        {p.isLoading && (
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Updating…
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-4 py-2.5">
        <span className="mr-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Filter</span>
        <FilterSelect
          label="Category"
          allLabel="All categories"
          value={p.category}
          options={p.categoryOptions.map((c) => ({ value: c, label: c }))}
          extra={{ value: "none", label: "Uncategorised" }}
          onChange={p.onCategoryChange}
        />
        <FilterSelect
          label="Model"
          allLabel="All models"
          value={p.model}
          options={p.modelOptions.map((m) => ({ value: m, label: m }))}
          onChange={p.onModelChange}
        />
        <FilterSelect
          label="Status"
          allLabel="All statuses"
          value={p.status}
          options={p.statusOptions.map((s) => ({ value: s, label: s }))}
          onChange={p.onStatusChange}
        />
        {filtersActive && (
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs font-semibold text-accent hover:bg-accent-soft hover:text-accent" onClick={p.onClear}>
            <X />
            Clear filters
          </Button>
        )}
      </div>
    </Card>
  );
};

export default FilterToolbar;

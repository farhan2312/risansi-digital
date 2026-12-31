"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileText, Search } from "lucide-react";
import { getOverviewActivity, type OverviewActivity } from "@/services/testingService";
import { formatDate } from "@/lib/formUtils";
import { monthLong } from "@/components/charts/chartUtils";
import { SEGMENTED, SEGMENT } from "@/components/filters/segmented";
import { Badge } from "@/components/shadcn/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Input } from "@/components/shadcn/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { cn } from "@/lib/utils";
import type { TestRequisition } from "@/types/testing";
import { StatusBadge } from "./badges";

type Tab = "raised" | "reports" | "closed";

const TABS: { key: Tab; label: string; color: string }[] = [
  { key: "raised", label: "Raised", color: "var(--series-1)" },
  { key: "reports", label: "Reports filed", color: "var(--series-2)" },
  { key: "closed", label: "Closed", color: "var(--series-3)" },
];

interface ActivityDrillDownProps {
  /** The chart point clicked: YYYY-MM for a month, YYYY-MM-DD for a day. */
  bucket: string;
  /** The Dashboard's current filters, so the lists match the chart. */
  filters: Parameters<typeof getOverviewActivity>[1];
  onClose: () => void;
}

const matches = (q: string, values: (string | number | null | undefined)[]) =>
  !q || values.some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q));

const RequisitionRow = ({ r, closed }: { r: TestRequisition; closed: boolean }) => (
  <Link
    href={`/requisitions/${r.requisition_no ?? r.id}`}
    className="flex items-start justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 hover:bg-muted"
  >
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-bold text-accent">{r.requisition_no ?? "—"}</span>
        <StatusBadge status={r.status} />
      </div>
      <div className="mt-0.5 truncate text-sm text-foreground">{r.model}</div>
      {r.category && <div className="truncate text-[11px] text-text-faint">{r.category}</div>}
    </div>
    <div className="shrink-0 text-right text-[11px] text-muted-foreground">
      <div className="font-medium text-foreground">{r.responsible_person ?? "Unassigned"}</div>
      <div>{closed ? `Closed ${formatDate(r.closed_at)}` : `Raised ${formatDate(r.date_of_requisition ?? r.created_at)}`}</div>
    </div>
  </Link>
);

/** The Dashboard's activity chart, one point opened: what was raised, filed and closed in that month or day. */
const ActivityDrillDown = ({ bucket, filters, onClose }: ActivityDrillDownProps) => {
  const [data, setData] = useState<OverviewActivity | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("raised");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    getOverviewActivity(bucket, filters)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        // Open on the first list that has something in it.
        const first = TABS.find((t) => result[t.key].length > 0);
        if (first) setTab(first.key);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the list. Please try again.");
      });
    return () => {
      cancelled = true;
    };
    // `filters` is rebuilt on every Dashboard render; its values are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, JSON.stringify(filters)]);

  const q = search.trim().toLowerCase();
  const raised = (data?.raised ?? []).filter((r) => matches(q, [r.requisition_no, r.model, r.ec_quotation_no, r.responsible_person, r.submitted_by, r.category]));
  const closed = (data?.closed ?? []).filter((r) => matches(q, [r.requisition_no, r.model, r.ec_quotation_no, r.responsible_person, r.submitted_by, r.category]));
  const reports = (data?.reports ?? []).filter((r) => matches(q, [r.report_no, r.model, r.tested_by]));
  const shown = tab === "raised" ? raised.length : tab === "reports" ? reports.length : closed.length;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tw-reset tw-links flex max-h-[84vh] flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-[760px]">
        <DialogHeader className="gap-1 px-5 pt-5 pb-3 pr-12 text-left">
          <DialogTitle className="text-lg font-bold text-text-h">{monthLong(bucket)}</DialogTitle>
          <DialogDescription className="text-xs">Requisitions raised, reports filed and requisitions closed in this {bucket.length === 10 ? "day" : "month"}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-3 border-y border-border bg-muted/40 px-5 py-3">
          <ToggleGroup type="single" value={tab} onValueChange={(v) => v && setTab(v as Tab)} className={cn(SEGMENTED, "bg-card/70")} aria-label="List">
            {TABS.map((t) => (
              <ToggleGroupItem key={t.key} value={t.key} className={cn(SEGMENT, "gap-1.5")}>
                <span className="h-0.5 w-3 rounded-full" style={{ background: t.color }} aria-hidden="true" />
                {t.label}
                <Badge variant="secondary" className="h-4 rounded-full px-1.5 text-[10px] font-semibold tabular-nums">
                  {data ? data[t.key].length : "…"}
                </Badge>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === "reports" ? "Search report no., model, tested by..." : "Search requisition no., model, responsible..."}
              className="h-8 bg-card pl-8"
            />
          </div>
        </div>

        <div className="min-h-[140px] flex-1 overflow-y-auto">
          {error && <p className="m-0 p-5 text-sm font-medium text-neg">{error}</p>}
          {!error && !data && <p className="m-0 p-5 text-sm text-muted-foreground">Loading…</p>}
          {!error && data && shown === 0 && <p className="m-0 p-8 text-center text-sm text-muted-foreground">Nothing to show.</p>}

          {data && tab === "raised" && raised.map((r) => <RequisitionRow key={r.id} r={r} closed={false} />)}
          {data && tab === "closed" && closed.map((r) => <RequisitionRow key={r.id} r={r} closed />)}
          {data &&
            tab === "reports" &&
            reports.map((r) => (
              <Link
                key={r.id}
                href={`/reports/${r.report_no ?? r.id}`}
                className="flex items-center justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 hover:bg-muted"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
                    <FileText className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-accent">{r.report_no ?? "—"}</span>
                      {r.legacy && (
                        <Badge variant="outline" className="rounded-full text-[10px]">
                          Legacy
                        </Badge>
                      )}
                    </div>
                    <div className="truncate text-sm text-foreground">
                      {r.model}
                      {r.pump_no ? ` · Pump ${r.pump_no}` : ""}
                      {r.report_format === "viscosity-chart" ? " · Viscosity Chart" : ""}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                  <div className="font-medium text-foreground">{r.tested_by ?? "—"}</div>
                  <div>{formatDate(r.test_date ?? r.created_at)}</div>
                </div>
              </Link>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ActivityDrillDown;

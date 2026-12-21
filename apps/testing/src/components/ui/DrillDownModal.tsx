"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, Search } from "lucide-react";
import { listReportsFlat, listRequisitions, type RequisitionFilters } from "@/services/testingService";
import { formatDate } from "@/lib/formUtils";
import CompletedDrillDown from "@/components/ui/CompletedDrillDown";
import { ImprovementModelRows, useImprovementModels } from "@/components/ui/ImprovementModels";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Input } from "@/components/shadcn/input";
import { StatusBadge } from "@/screens/overview/parts/badges";
import type { ArchiveReportSummary, RequisitionStatus, TestRequisition } from "@/types/testing";
import { DATA_SOURCE_LABELS, parseDataSource, requisitionsInDataSource } from "@/lib/dataSource";

interface DrillDownModalProps {
  /** The same "/testing-summary?..." or "/reports?..." link the Overview card used to navigate to. */
  href: string;
  onClose: () => void;
}

/** Links for this category open the improvement models (the VE & ME Performance list) instead of requisitions. */
const IMPROVEMENT_CATEGORY = "Against Improvement Project";

const STATUSES: RequisitionStatus[] = ["Pending", "In Testing", "Retest Needed", "Closed"];
const SCOPE_LABELS: Record<string, string> = { open: "Open", overdue: "Overdue", due_soon: "Due soon" };

/** The card's filters, in words: "Pending · Overdue · Category: X". */
const describe = (params: URLSearchParams, kind: "requisitions" | "reports"): string => {
  const parts: string[] = [];
  const source = parseDataSource(params.get("source"));
  if (source !== "all") parts.push(DATA_SOURCE_LABELS[source]);
  const status = params.get("status");
  if (params.get("view") === "completed") parts.push("Closed requisitions + filed reports");
  else if (status) parts.push(status);
  const scope = params.get("scope");
  if (scope) parts.push(SCOPE_LABELS[scope] ?? scope);
  const result = params.get("report_result");
  if (result) parts.push(result === "green" ? "Met rated target" : "Missed rated target");
  for (const [key, label] of [
    ["category", "Category"],
    ["source_team", "Source team"],
    ["responsible_person", "Responsible"],
    ["raised_by", "Raised by"],
    ["model", "Model"],
    ["ec", "EC / Quotation"],
  ] as const) {
    const v = params.get(key);
    if (v) parts.push(`${label}: ${v}`);
  }
  const from = params.get("from");
  const to = params.get("to");
  if (from || to) parts.push(`${from ? formatDate(from) : "…"} – ${to ? formatDate(to) : "…"}`);
  else parts.push("All time");
  return parts.join(" · ") || (kind === "reports" ? "All reports" : "All requisitions");
};

/** The Overview's drill-down: the list behind whatever figure was clicked, in a shadcn Dialog. */
const DrillDownModal = ({ href, onClose }: DrillDownModalProps) => {
  const { kind, params } = useMemo(() => {
    const url = new URL(href, "http://x");
    return { kind: url.pathname.startsWith("/reports") ? ("reports" as const) : ("requisitions" as const), params: url.searchParams };
  }, [href]);

  const improvementView = params.get("category") === IMPROVEMENT_CATEGORY;
  const improvement = useImprovementModels(improvementView);
  // "Completed" on the category table = closed requisitions + filed reports; that view lists both.
  const completedView = !improvementView && params.get("view") === "completed";
  const [completedTotal, setCompletedTotal] = useState(0);

  const [reqs, setReqs] = useState<TestRequisition[]>([]);
  const [reports, setReports] = useState<ArchiveReportSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(!improvementView && !completedView);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    // The improvement view reads its own list (useImprovementModels), not requisitions or reports.
    // The completed view has its own two lists (CompletedDrillDown).
    if (improvementView || completedView) return;
    let cancelled = false;
    setIsLoading(true);
    setError("");
    const done = () => {
      if (!cancelled) setIsLoading(false);
    };
    const failed = () => {
      if (!cancelled) setError("Could not load the list. Please try again.");
    };

    const source = parseDataSource(params.get("source"));
    if (kind === "requisitions" && !requisitionsInDataSource(source)) {
      // Legacy data is only the imported old reports -- there are no requisitions to list.
      setReqs([]);
      setTotal(0);
      done();
      return () => {
        cancelled = true;
      };
    }

    if (kind === "reports") {
      const result = params.get("report_result");
      listReportsFlat(page, {
        source,
        from: params.get("from") || undefined,
        to: params.get("to") || undefined,
        category: params.get("category") || undefined,
        report_result: result === "green" || result === "red" ? result : undefined,
        model: params.get("model") || undefined,
        status: params.get("status") || undefined,
      })
        .then((r) => {
          if (cancelled) return;
          setReports((prev) => (page === 1 ? r.entries : [...prev, ...r.entries]));
          setTotal(r.total);
        })
        .catch(failed)
        .finally(done);
    } else {
      const status = params.get("status");
      const filters: RequisitionFilters = {
        model: params.get("model") || undefined,
        ec_quotation_no: params.get("ec") || undefined,
        scope: (params.get("scope") as RequisitionFilters["scope"]) || undefined,
        category: params.get("category") || undefined,
        source_team: params.get("source_team") || undefined,
        raised_by: (params.get("raised_by") as RequisitionFilters["raised_by"]) || undefined,
        responsible_person: params.get("responsible_person") || undefined,
        date_from: params.get("from") || undefined,
        date_to: params.get("to") || undefined,
        report_result: (params.get("report_result") as RequisitionFilters["report_result"]) || undefined,
      };
      listRequisitions(STATUSES.includes(status as RequisitionStatus) ? (status as RequisitionStatus) : undefined, page, filters)
        .then((r) => {
          if (cancelled) return;
          setReqs((prev) => (page === 1 ? r.entries : [...prev, ...r.entries]));
          setTotal(r.total);
        })
        .catch(failed)
        .finally(done);
    }
    return () => {
      cancelled = true;
    };
  }, [kind, params, page, improvementView, completedView]);

  const q = search.trim().toLowerCase();
  const shownReqs = q
    ? reqs.filter((r) => [r.requisition_no, r.model, r.ec_quotation_no, r.responsible_person, r.submitted_by, r.category].some((v) => v?.toLowerCase().includes(q)))
    : reqs;
  const shownReports = q ? reports.filter((r) => [r.report_no, r.model, r.tested_by].some((v) => v?.toLowerCase().includes(q))) : reports;
  const shownModels = useMemo(
    () => (improvement.data?.models ?? []).filter((m) => !q || m.model.toLowerCase().includes(q)),
    [improvement.data, q]
  );

  const loaded = kind === "reports" ? reports.length : reqs.length;
  const shownCount = improvementView ? shownModels.length : kind === "reports" ? shownReports.length : shownReqs.length;
  const listLoading = improvementView ? improvement.isLoading : isLoading;
  const listError = improvementView ? improvement.error : error;
  const headerCount = improvementView ? (improvement.data?.models.length ?? 0) : completedView ? completedTotal : total;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tw-reset tw-links flex max-h-[84vh] flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-[760px]">
        <DialogHeader className="gap-1 px-5 pt-5 pb-3 pr-12 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-text-h">
            {improvementView ? "Improvement models" : completedView ? "Completed" : kind === "reports" ? "Reports" : "Requisitions"}
            <Badge variant="secondary" className="rounded-full font-semibold tabular-nums">
              {headerCount.toLocaleString()}
            </Badge>
          </DialogTitle>
          <DialogDescription className="truncate text-xs">
            {improvementView ? "Models with reports below VE / ME acceptance · none of their reports meets both yet" : describe(params, kind)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 border-y border-border bg-muted/40 px-5 py-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                improvementView ? "Search model..." : kind === "reports" ? "Search report no., model, tested by..." : "Search requisition no., model, EC / quotation, responsible..."
              }
              className="h-9 bg-card pl-8"
            />
          </div>
          <Button asChild variant="outline" size="sm" className="h-9 bg-card">
            <Link href={improvementView ? "/performance" : href}>
              <ExternalLink />
              {improvementView ? "Open VE & ME Performance" : "Open full page"}
            </Link>
          </Button>
        </div>

        <div className="min-h-[140px] flex-1 overflow-y-auto">
          {completedView && <CompletedDrillDown params={params} query={q} onTotal={setCompletedTotal} />}

          {!completedView && listError && <p className="m-0 p-5 text-sm font-medium text-neg">{listError}</p>}
          {!completedView && !listError && listLoading && (improvementView ? !improvement.data : loaded === 0) && (
            <p className="m-0 p-5 text-sm text-muted-foreground">Loading…</p>
          )}
          {!completedView && !listError && !listLoading && shownCount === 0 && <p className="m-0 p-8 text-center text-sm text-muted-foreground">Nothing to show.</p>}

          {improvementView && shownModels.length > 0 && <ImprovementModelRows models={shownModels} />}
          {improvementView && improvement.data && improvement.data.not_listed.length > 0 && (
            <p className="m-0 border-t border-border px-5 py-3 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">Not listed ({improvement.data.not_listed.length}):</span> {improvement.data.not_listed.join(", ")} — each has
              at least one report that meets both VE and ME acceptance.
            </p>
          )}

          {!improvementView &&
            !completedView &&
            kind === "requisitions" &&
            shownReqs.map((r) => (
              <Link
                key={r.id}
                href={`/requisitions/${r.requisition_no ?? r.id}`}
                className="flex items-start justify-between gap-4 border-b border-border px-5 py-3 transition-colors last:border-b-0 hover:bg-muted"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-accent">{r.requisition_no ?? "—"}</span>
                    <StatusBadge status={r.status} />
                  </div>
                  <div className="mt-0.5 truncate text-sm text-foreground">{r.model}</div>
                  {r.ec_quotation_no && <div className="truncate text-[11px] text-text-faint">{r.ec_quotation_no}</div>}
                </div>
                <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                  <div className="font-medium text-foreground">{r.responsible_person ?? "Unassigned"}</div>
                  <div>{r.target_date ? `Target ${formatDate(r.target_date)}` : formatDate(r.date_of_requisition ?? r.created_at)}</div>
                </div>
              </Link>
            ))}

          {!improvementView &&
            !completedView &&
            kind === "reports" &&
            shownReports.map((r) => (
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
                    <span className="font-mono text-sm font-bold text-accent">{r.report_no ?? "—"}</span>
                    <div className="truncate text-sm text-foreground">{r.model}</div>
                  </div>
                </div>
                <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                  <div className="font-medium text-foreground">{r.tested_by ?? "—"}</div>
                  <div>{formatDate(r.test_date ?? r.created_at)}</div>
                </div>
              </Link>
            ))}

          {!improvementView && !completedView && loaded < total && !error && (
            <div className="p-3 text-center">
              <Button variant="outline" size="sm" disabled={isLoading} onClick={() => setPage((p) => p + 1)}>
                {isLoading ? "Loading…" : `Load more (${(total - loaded).toLocaleString()} left)`}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DrillDownModal;

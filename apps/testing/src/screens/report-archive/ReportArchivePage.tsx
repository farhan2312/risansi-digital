"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Archive, CalendarRange, CircleCheck, CircleX, Inbox, Search, TriangleAlert, X } from "lucide-react";
import { listGroupedReports, listReportsFlat } from "@/services/testingService";
import type { ArchivePumpGroup, ArchiveReportSummary } from "@/types/testing";
import { formatDate, formatNumber, motorWithKw } from "@/lib/formUtils";
import { SkeletonTableRows } from "@/components/ui/Skeleton";
import ScreenHeader from "@/components/ui/ScreenHeader";
import PagerBar from "@/components/data/PagerBar";
import { CurveLink, Empty, ExpandChevron } from "@/components/data/ReportLinks";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { isReportCategoryKey, reportCategoryLabel } from "@/lib/reportCategory";
import { veMeAcceptanceFor } from "@/lib/veMeAcceptance";
import { cn } from "@/lib/utils";
import { DATA_SOURCE_LABELS, parseDataSource } from "@/lib/dataSource";

const PAGE_SIZE = 50;

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";
const SUB_TH = "h-8 px-2.5 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase";

/** "Quotation Test" from "Against Quotation Test": the category this report states for itself. */
const categoryCell = (r: ArchiveReportSummary) =>
  r.report_category && r.report_category !== "none" ? reportCategoryLabel(r.report_category).replace(/^Against\s+/i, "") : null;

/** Obs / VC: which report formats a pump has, quiet when it has none of that kind. */
const FormatBadge = ({ present, label, title }: { present: boolean; label: string; title: string }) => (
  <Badge
    variant="secondary"
    title={`${title}: ${present ? "yes" : "none"}`}
    className={cn(
      "rounded-md border-transparent px-1.5 text-[10.5px] font-bold",
      present ? "bg-accent-soft text-accent" : "bg-transparent text-text-faint line-through decoration-1"
    )}
  >
    {label}
  </Badge>
);

/** Max VE / ME, red when it's below this model's own acceptance criteria even at its best point. */
const VeMeCells = ({ r }: { r: ArchiveReportSummary }) => {
  const acceptance = veMeAcceptanceFor(r.model);
  const veLow = acceptance !== null && r.max_ve !== null && r.max_ve < acceptance.ve;
  const meLow = acceptance !== null && r.max_me !== null && r.max_me < acceptance.me;
  const cell = (value: number | null, low: boolean, limit?: number) => (
    <TableCell
      className={cn("px-2.5 tabular-nums", low && "font-semibold text-neg")}
      title={low ? `Below the ${r.model} acceptance criteria of ${limit}%` : undefined}
    >
      {value !== null ? `${value.toFixed(1)}%` : <Empty />}
    </TableCell>
  );
  return (
    <>
      {cell(r.max_ve, veLow, acceptance?.ve)}
      {cell(r.max_me, meLow, acceptance?.me)}
    </>
  );
};

const dayParam = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

const ReportArchivePage = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Arriving from the Overview's "Reports filed" card (?from=&to=) narrows the
  // archive to reports tested inside that window, so the list matches the
  // number on the card. Cleared with the chip below (which drops the params).
  const dateFrom = dayParam(searchParams.get("from"));
  const dateTo = dayParam(searchParams.get("to"));
  // ?category= (the Overview's Reports by category card): only reports whose category matches.
  const categoryParam = searchParams.get("category");
  const category = isReportCategoryKey(categoryParam) ? categoryParam : "";
  // ?report_result= (the Overview's "Requirement results" Met/Missed links): only reports that had a
  // rated target and either met every one of it (green) or missed at least one (red).
  const reportResultParam = searchParams.get("report_result");
  const reportResult = reportResultParam === "green" || reportResultParam === "red" ? reportResultParam : "";
  // ?source= (the Dashboard's Portal data / Legacy data switch): only portal-filed or only imported reports.
  const dataSource = parseDataSource(searchParams.get("source"));
  const hasRange = Boolean(dateFrom || dateTo || category || reportResult || dataSource !== "all");
  // Met/Missed is a straight list of individual reports (50/page), not the usual grouped-by-pump
  // view -- a single category can hold 300+ reports on one pump, which would defeat "50 at a time"
  // if it only paginated pumps. Search doesn't apply here yet (see the disabled search box below).
  const isFlatMode = Boolean(reportResult);

  const [pumpGroups, setPumpGroups] = useState<ArchivePumpGroup[]>([]);
  const [flatReports, setFlatReports] = useState<ArchiveReportSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalReports, setTotalReports] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);

  // Debounces the search box -- server-side now, so typing shouldn't fire a
  // request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [search, dateFrom, dateTo, category, reportResult, dataSource]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError("");

    const range = {
      from: dateFrom || undefined,
      to: dateTo || undefined,
      category: category || undefined,
      report_result: reportResult || (undefined as "green" | "red" | undefined),
      source: dataSource,
    };

    const load = isFlatMode
      ? listReportsFlat(page, range).then((result) => {
          if (cancelled) return;
          setFlatReports(result.entries);
          setTotal(result.total);
        })
      : listGroupedReports(page, search || undefined, range).then((result) => {
          if (cancelled) return;
          setPumpGroups(result.entries);
          setTotal(result.total);
          setTotalReports(result.total_reports);
        });

    load
      .catch(() => {
        if (!cancelled) setError("Could not load reports.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, search, dateFrom, dateTo, category, reportResult, isFlatMode, dataSource]);

  // With a range or a search active the point is to see the matching reports,
  // so every pump on the page opens instead of needing a click each.
  const isSearching = search.length > 0 || hasRange;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const toggleExpanded = (model: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });
  };

  const unmetTitleOf = (r: ArchiveReportSummary) => {
    const unmetFields = r.requirement_unmet_fields ?? [];
    return unmetFields.length ? `Outside rated ${unmetFields.join(", ")}` : "";
  };

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Reports"
        eyebrowIcon={Archive}
        title="Report Archive"
        subtitle={
          isFlatMode
            ? "Every report that had a rated target to judge · 50 at a time"
            : "Every test report, grouped by pump · open a row to see its reports."
        }
        actions={
          // Search isn't wired up for the flat Met/Missed view yet -- hide it rather than let it look
          // like it does something.
          !isFlatMode && (
            <div className="relative w-full sm:w-[300px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by model or EC number..."
                aria-label="Search by model or EC number"
                className="h-9 bg-card pl-8"
              />
            </div>
          )
        }
      />

      {hasRange && (
        <Card className="flex-row flex-wrap items-center gap-3 border-accent-line bg-accent-soft/60 px-4 py-3 shadow-none">
          <span className="flex size-8 items-center justify-center rounded-lg bg-card text-accent" aria-hidden="true">
            <CalendarRange className="size-4" />
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm text-foreground">
            {dataSource !== "all" && (
              <Badge variant="secondary" className="rounded-full border-transparent bg-card font-semibold text-text-h">
                {DATA_SOURCE_LABELS[dataSource]}
              </Badge>
            )}
            {category && (
              <Badge variant="secondary" className="rounded-full border-transparent bg-card font-semibold text-text-h">
                {reportCategoryLabel(category)}
              </Badge>
            )}
            {reportResult && (
              <Badge
                variant="secondary"
                className={cn(
                  "rounded-full border-transparent font-semibold",
                  reportResult === "green" ? "bg-pos-soft text-pos-strong" : "bg-neg-soft text-neg-strong"
                )}
              >
                {reportResult === "green" ? <CircleCheck /> : <CircleX />}
                {reportResult === "green" ? "Met their rated target" : "Missed their rated target"}
              </Badge>
            )}
            <span>
              Reports tested {dateFrom ? formatDate(dateFrom) : "from the beginning"} – {dateTo ? formatDate(dateTo) : "today"}
            </span>
            {!isLoading && (
              <span className="font-semibold text-text-h tabular-nums">
                ·{" "}
                {isFlatMode
                  ? `${total.toLocaleString()} report${total === 1 ? "" : "s"}`
                  : `${totalReports.toLocaleString()} report${totalReports === 1 ? "" : "s"} · ${total.toLocaleString()} pump${total === 1 ? "" : "s"}`}
              </span>
            )}
          </div>
          <Button variant="outline" size="sm" className="bg-card" onClick={() => router.push("/reports")}>
            <X />
            Clear range
          </Button>
        </Card>
      )}

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong">
          <TriangleAlert className="size-4 shrink-0" />
          {error}
        </div>
      )}

      {(isFlatMode ? !isLoading && flatReports.length === 0 : !isLoading && pumpGroups.length === 0) ? (
        <Card className="items-center gap-3 border-dashed px-6 py-14 text-center shadow-none">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Inbox className="size-6" />
          </span>
          <p className="m-0 text-sm font-medium text-text-h">{isFlatMode ? "No reports match this filter." : "No pumps found."}</p>
        </Card>
      ) : (
        <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
          {isFlatMode ? (
            <Table className="min-w-[900px] text-[13px]">
              <TableHeader className="bg-secondary">
                <TableRow className="hover:bg-transparent">
                  {["Report No.", "Model", "Category", "Test Date", "Rated Capacity", "Rated Head", "Rated RPM", "Rated KW", "Points", ""].map((h, i) => (
                    <TableHead key={i} className={cn(TH, "first:pl-5")}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && <SkeletonTableRows columns={10} cellClassName="px-3 py-3.5 first:pl-5" />}
                {!isLoading &&
                  flatReports.map((r) => {
                    const unmetTitle = unmetTitleOf(r);
                    return (
                      <TableRow key={r.id} className={cn(unmetTitle && "bg-neg-soft/40 hover:bg-neg-soft/70")} title={unmetTitle || undefined}>
                        <TableCell className="py-2.5 pr-3 pl-5">
                          <Link href={`/reports/${r.report_no ?? r.id}`} className="inline-flex items-center gap-1 font-mono font-semibold text-accent hover:underline">
                            {r.report_no ?? r.motor ?? "View report"}
                            {unmetTitle && <TriangleAlert className="size-3.5 text-neg" aria-label={unmetTitle} />}
                          </Link>
                        </TableCell>
                        <TableCell className="px-3">
                          <Link href={`/pumps/${encodeURIComponent(r.model)}`} className="font-medium text-foreground hover:text-accent hover:underline">
                            {r.model}
                          </Link>
                        </TableCell>
                        <TableCell className="px-3" title="The category this report states for itself (its remarks / EC number)">
                          {categoryCell(r) ?? <Empty />}
                        </TableCell>
                        <TableCell className="px-3 tabular-nums">{formatDate(r.test_date ?? r.created_at)}</TableCell>
                        <TableCell className="px-3 tabular-nums">{formatNumber(r.rated_capacity)}</TableCell>
                        <TableCell className="px-3 tabular-nums">{formatNumber(r.rated_head)}</TableCell>
                        <TableCell className="px-3 tabular-nums">{formatNumber(r.rated_rpm)}</TableCell>
                        <TableCell className="px-3 tabular-nums">{formatNumber(r.rated_power_kw)}</TableCell>
                        <TableCell className="px-3 tabular-nums">{r.pointCount}</TableCell>
                        <TableCell className="px-3 pr-5 text-right">
                          <CurveLink id={r.report_no ?? r.id} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          ) : (
            <Table className="min-w-[760px] text-[13px]">
              <TableHeader className="bg-secondary">
                <TableRow className="hover:bg-transparent">
                  <TableHead className={cn(TH, "w-12 pl-4")}>
                    <span className="sr-only">Open</span>
                  </TableHead>
                  {["Pump Model", "Reports", "Formats", "Total Test Points", "Latest Test Date"].map((h) => (
                    <TableHead key={h} className={TH}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && <SkeletonTableRows columns={6} cellClassName="px-3 py-3.5" />}
                {!isLoading &&
                  pumpGroups.map((g) => {
                    const isOpen = isSearching || expanded.has(g.model);
                    return (
                      <Fragment key={g.model}>
                        <TableRow
                          className={cn("group cursor-pointer", isOpen && "bg-muted/60 hover:bg-muted")}
                          onClick={() => toggleExpanded(g.model)}
                        >
                          <TableCell className="py-2.5 pr-0 pl-4">
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              aria-label={`${isOpen ? "Hide" : "Show"} reports for ${g.model}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpanded(g.model);
                              }}
                              className="cursor-pointer rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              <ExpandChevron open={isOpen} />
                            </button>
                          </TableCell>
                          <TableCell className="px-3">
                            <Link
                              href={`/pumps/${encodeURIComponent(g.model)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="font-semibold text-accent hover:underline"
                            >
                              {g.model}
                            </Link>
                          </TableCell>
                          <TableCell className="px-3">
                            <Badge variant="secondary" className="rounded-full border-transparent font-semibold tabular-nums">
                              {g.report_count}
                            </Badge>
                          </TableCell>
                          <TableCell className="px-3">
                            <span className="inline-flex gap-1">
                              <FormatBadge present={g.has_observation} label="Obs" title="Observation sheet" />
                              <FormatBadge present={g.has_viscosity_chart} label="VC" title="Viscosity correction chart" />
                            </span>
                          </TableCell>
                          <TableCell className="px-3 tabular-nums">{g.total_points.toLocaleString()}</TableCell>
                          <TableCell className="px-3 tabular-nums">{formatDate(g.latest_test_date)}</TableCell>
                        </TableRow>
                        {isOpen && (
                          <TableRow className="hover:bg-transparent">
                            <TableCell colSpan={6} className="bg-muted/40 px-4 pt-1 pb-4 whitespace-normal">
                              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                                <Table className="min-w-[980px] text-xs">
                                  <TableHeader>
                                    <TableRow className="hover:bg-transparent">
                                      {["Report No.", "Motor", "Category", "Test Date", "Rated Capacity", "Rated Head", "Rated RPM", "Rated KW", "Points", "Max VE", "Max ME", ""].map((h, i) => (
                                        <TableHead key={i} className={SUB_TH}>
                                          {h}
                                        </TableHead>
                                      ))}
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {g.reports.map((r) => {
                                      const unmetTitle = unmetTitleOf(r);
                                      return (
                                        <TableRow key={r.id} className={cn(unmetTitle && "bg-neg-soft/40 hover:bg-neg-soft/70")} title={unmetTitle || undefined}>
                                          <TableCell className="px-2.5 py-2">
                                            <Link href={`/reports/${r.report_no ?? r.id}`} className="inline-flex items-center gap-1 font-mono font-semibold text-accent hover:underline">
                                              {r.report_no ?? r.motor ?? "View report"}
                                              {unmetTitle && <TriangleAlert className="size-3.5 text-neg" aria-label={unmetTitle} />}
                                            </Link>
                                          </TableCell>
                                          <TableCell className="px-2.5">{motorWithKw(r.motor)}</TableCell>
                                          <TableCell className="px-2.5" title="The category this report states for itself (its remarks / EC number)">
                                            {categoryCell(r) ?? <Empty />}
                                          </TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{formatDate(r.test_date ?? r.created_at)}</TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{formatNumber(r.rated_capacity)}</TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{formatNumber(r.rated_head)}</TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{formatNumber(r.rated_rpm)}</TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{formatNumber(r.rated_power_kw)}</TableCell>
                                          <TableCell className="px-2.5 tabular-nums">{r.pointCount}</TableCell>
                                          <VeMeCells r={r} />
                                          <TableCell className="px-2.5 text-right">
                                            <CurveLink id={r.report_no ?? r.id} />
                                          </TableCell>
                                        </TableRow>
                                      );
                                    })}
                                  </TableBody>
                                </Table>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
              </TableBody>
            </Table>
          )}
          <PagerBar page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} noun={isFlatMode ? "reports" : "pumps"} />
        </Card>
      )}
    </div>
  );
};

export default ReportArchivePage;

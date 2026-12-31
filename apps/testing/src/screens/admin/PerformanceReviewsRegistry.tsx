"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, GitCompareArrows, Inbox, TriangleAlert, UserRound } from "lucide-react";
import { listAllPerformanceReviews } from "@/services/testingService";
import { formatDate } from "@/lib/formUtils";
import PagerBar from "@/components/data/PagerBar";
import { ActionPointList, basisText, compareHref, FiguresLine, OutcomeBadge } from "@/components/performance-review/ReviewList";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";
import type { PerformanceReview } from "@/types/testing";

const PAGE_SIZE = 25;
const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";

/** The Action Registry's Performance reviews tab: every comparison recorded on Compare Reports, newest first --
 * whether the pump improved or deteriorated, why, the figures and the action points. */
const PerformanceReviewsRegistry = () => {
  const [entries, setEntries] = useState<PerformanceReview[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setIsLoading(true);
    setError("");
    listAllPerformanceReviews(page)
      .then((result) => {
        setEntries(result.entries);
        setTotal(result.total);
      })
      .catch(() => setError("Could not load the performance reviews."))
      .finally(() => setIsLoading(false));
  }, [page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (error) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        {error}
      </div>
    );
  }

  if (!isLoading && entries.length === 0) {
    return (
      <Card className="items-center gap-3 border-dashed px-6 py-14 text-center shadow-none">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
          <Inbox className="size-6" />
        </span>
        <p className="m-0 text-sm font-medium text-text-h">No performance reviews yet.</p>
        <p className="m-0 max-w-md text-xs text-muted-foreground">
          They appear when someone compares two reports of a pump (Report Compilation, then Compare reports) and records why it changed.
        </p>
      </Card>
    );
  }

  return (
    <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
      <Table className="min-w-[1100px] text-[13px]">
        <TableHeader className="bg-secondary">
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(TH, "pl-5")}>Model</TableHead>
            <TableHead className={TH}>Result</TableHead>
            <TableHead className={TH}>Why</TableHead>
            <TableHead className={TH}>Action points</TableHead>
            <TableHead className={TH}>Recorded by</TableHead>
            <TableHead className={cn(TH, "pr-5 text-right")}>
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading &&
            Array.from({ length: 6 }, (_, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                {Array.from({ length: 6 }, (_, j) => (
                  <TableCell key={j} className={cn("px-3 py-4", j === 0 && "pl-5")}>
                    <Skeleton className={cn("h-4", j === 2 || j === 3 ? "w-48" : "w-24")} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {!isLoading &&
            entries.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell className="py-3.5 pr-3 pl-5">
                  <div className="font-semibold text-text-h">{r.model}</div>
                  <div className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
                    {r.old_report_no ?? "Report"}
                    <ArrowRight className="size-3 text-text-faint" aria-hidden="true" />
                    {r.new_report_no ?? "Report"}
                  </div>
                  <div className="text-[11px] text-text-faint">{basisText(r)}</div>
                </TableCell>
                <TableCell className="px-3 py-3.5">
                  <OutcomeBadge outcome={r.outcome} />
                </TableCell>
                <TableCell className="max-w-[380px] px-3 py-3.5 whitespace-normal">
                  <div className="flex flex-col gap-2">
                    {r.reason && <div className="font-medium text-foreground">{r.reason}</div>}
                    {r.remarks && <p className="m-0 text-xs whitespace-pre-line text-muted-foreground">{r.remarks}</p>}
                    <FiguresLine review={r} />
                  </div>
                </TableCell>
                <TableCell className="max-w-[340px] px-3 py-3.5 whitespace-normal">
                  <ActionPointList points={r.action_points} />
                </TableCell>
                <TableCell className="px-3 py-3.5">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent" aria-hidden="true">
                      <UserRound className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{r.recorded_by_name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">{formatDate(r.created_at)}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="py-3.5 pr-5 pl-3 text-right">
                  <Button asChild variant="outline" size="sm" className="h-8 bg-card text-xs">
                    <Link href={compareHref(r.model, r.old_report_no ?? r.old_report_id, r.new_report_no ?? r.new_report_id, r.basis, r.compared_at_head)}>
                      Open comparison
                      <GitCompareArrows />
                    </Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
      <PagerBar page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} noun="reviews" />
    </Card>
  );
};

export default PerformanceReviewsRegistry;

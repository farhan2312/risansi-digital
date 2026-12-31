"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, Inbox, ListChecks, TriangleAlert, UserRound } from "lucide-react";
import { listActionRegistry } from "@/services/adminService";
import { formatDate, formatNumber } from "@/lib/formUtils";
import PagerBar from "@/components/data/PagerBar";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import PerformanceReviewsRegistry from "./PerformanceReviewsRegistry";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";
import type { ActionRegistryEntry } from "@/types/testing";

const PAGE_SIZE = 25;

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const TH = "h-10 px-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase";

interface UnmetField {
  label: string;
  unit: string;
  rated: number | null;
  measured: number | null;
}

/** Only the fields that were actually flagged "not met" on this entry --
 * unmet_fields is the comma-joined label list the assign-retest route wrote
 * (e.g. "Head, Power"), so an entry with just one bad parameter doesn't drag
 * two empty rated/measured columns along with it. */
const unmetFieldsOf = (e: ActionRegistryEntry): UnmetField[] => {
  const unmet = e.unmet_fields.split(",").map((s) => s.trim());
  return [
    unmet.includes("Head") && { label: "Head", unit: "KG/CM2", rated: e.rated_head, measured: e.measured_head },
    unmet.includes("Capacity") && {
      label: "Capacity",
      unit: "M3/Hr",
      rated: e.rated_capacity,
      measured: e.measured_capacity,
    },
    unmet.includes("Power") && {
      label: "Power",
      unit: "KW",
      rated: e.rated_power_kw,
      measured: e.measured_power_kw,
    },
  ].filter((f): f is UnmetField => Boolean(f));
};

/** A name with a small person icon, or a faint dash when nobody is recorded. */
const PersonCell = ({ name, date }: { name: string | null; date?: string }) =>
  name ? (
    <div className="flex items-start gap-2">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent" aria-hidden="true">
        <UserRound className="size-3.5" />
      </span>
      <div className="min-w-0">
        <div className="font-medium text-foreground">{name}</div>
        {date && <div className="text-xs text-muted-foreground tabular-nums">{date}</div>}
      </div>
    </div>
  ) : (
    <span className="text-text-faint">—</span>
  );

const AdminActionRegistryPage = () => {
  const [entries, setEntries] = useState<ActionRegistryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  // Retests: Assign Retest entries. Performance reviews: comparisons recorded on Compare Reports.
  const [view, setView] = useState<"retests" | "reviews">("retests");

  useEffect(() => {
    setIsLoading(true);
    listActionRegistry(page)
      .then((result) => {
        setEntries(result.entries);
        setTotal(result.total);
      })
      .catch(() => setError("Could not load the Action Registry."))
      .finally(() => setIsLoading(false));
  }, [page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Testing"
        eyebrowIcon={ListChecks}
        title="Action Registry"
        subtitle={
          view === "retests"
            ? "Every time a report missed a rated requirement and a retest was assigned: the unmet parameters, the action points raised against them, and who raised and assigned them."
            : "Every time two reports of a pump were compared: whether it improved or deteriorated, why, and the action points that follow."
        }
        actions={
          <>
            <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v as "retests" | "reviews")} className={SEGMENTED} aria-label="Registry">
              <ToggleGroupItem value="retests" className={SEGMENT}>
                Retests
              </ToggleGroupItem>
              <ToggleGroupItem value="reviews" className={SEGMENT}>
                Performance reviews
              </ToggleGroupItem>
            </ToggleGroup>
            {view === "retests" && !isLoading && !error && (
              <Badge variant="secondary" className="h-8 rounded-full border-transparent px-3 text-xs font-medium text-muted-foreground">
                <strong className="font-bold text-text-h tabular-nums">{total.toLocaleString()}</strong> entr{total === 1 ? "y" : "ies"}
              </Badge>
            )}
          </>
        }
      />

      {view === "reviews" && <PerformanceReviewsRegistry />}

      {view === "retests" && error && (
        <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      {view === "retests" && !isLoading && !error && entries.length === 0 && (
        <Card className="items-center gap-3 border-dashed px-6 py-14 text-center shadow-none">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Inbox className="size-6" />
          </span>
          <p className="m-0 text-sm font-medium text-text-h">Nothing here yet.</p>
          <p className="m-0 max-w-md text-xs text-muted-foreground">Entries appear when a retest is assigned on a report that missed a rated requirement.</p>
        </Card>
      )}

      {view === "retests" && (isLoading || (!error && entries.length > 0)) && (
        <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
          <Table className="min-w-[960px] text-[13px]">
            <TableHeader className="bg-secondary">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(TH, "pl-5")}>Model</TableHead>
                <TableHead className={TH}>Parameters not met</TableHead>
                <TableHead className={TH}>Action points</TableHead>
                <TableHead className={TH}>Assigned by</TableHead>
                <TableHead className={TH}>Originally raised by</TableHead>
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
                        <Skeleton className={cn("h-4", j === 2 ? "w-48" : "w-24")} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!isLoading &&
                entries.map((e) => (
                  <TableRow key={e.id} className="align-top">
                    <TableCell className="py-3.5 pr-3 pl-5">
                      <div className="font-semibold text-text-h">{e.model}</div>
                      {e.report_no && <div className="mt-0.5 font-mono text-xs text-muted-foreground">{e.report_no}</div>}
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <div className="flex flex-col gap-1.5">
                        {unmetFieldsOf(e).map((f) => (
                          <div key={f.label} className="flex items-center gap-2">
                            <span className="inline-flex w-[70px] justify-center rounded-md bg-neg-soft px-1.5 py-0.5 text-[11px] font-semibold text-neg-strong">{f.label}</span>
                            <span className="flex items-center gap-1 text-xs tabular-nums">
                              <span className="text-muted-foreground">{formatNumber(f.rated)}</span>
                              <ArrowRight className="size-3 text-text-faint" aria-hidden="true" />
                              <strong className="text-neg-strong">{formatNumber(f.measured)}</strong>
                              <span className="text-text-faint">{f.unit}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[360px] px-3 py-3.5 whitespace-normal">
                      {e.action_points.length > 0 ? (
                        <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
                          {e.action_points.map((p, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-bold text-accent tabular-nums">
                                {i + 1}
                              </span>
                              <span className="leading-snug text-foreground">{p}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <span className="text-text-faint">—</span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <PersonCell name={e.assigned_by_name} date={formatDate(e.created_at)} />
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <PersonCell name={e.originally_raised_by} />
                    </TableCell>
                    <TableCell className="py-3.5 pr-5 pl-3 text-right">
                      <Button asChild variant="outline" size="sm" className="h-8 bg-card text-xs">
                        <Link href={`/requisitions/${e.requisition_no ?? e.requisition_id}`}>
                          View requisition
                          <ExternalLink />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
          <PagerBar page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} noun="entries" />
        </Card>
      )}
    </div>
  );
};

export default AdminActionRegistryPage;

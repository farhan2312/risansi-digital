"use client";

import Link from "next/link";
import { ArrowRight, GitCompareArrows, Loader2, Minus, Trash2, TrendingDown, TrendingUp, UserRound } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { formatDate, formatNumber } from "@/lib/formUtils";
import { changeOf, COMPARE_PARAMS, type ComparisonBasis } from "@/lib/reportComparison";
import { cn } from "@/lib/utils";
import type { PerformanceReview, ReviewOutcome } from "@/types/testing";

const OUTCOME_CLASS: Record<ReviewOutcome, string> = {
  Improved: "bg-pos-soft text-pos-strong",
  Deteriorated: "bg-neg-soft text-neg-strong",
  "No change": "bg-muted text-muted-foreground",
};
const OUTCOME_ICON = { Improved: TrendingUp, Deteriorated: TrendingDown, "No change": Minus } as const;

export const OutcomeBadge = ({ outcome }: { outcome: ReviewOutcome }) => {
  const Icon = OUTCOME_ICON[outcome] ?? Minus;
  return (
    <span className={cn("inline-flex w-fit items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap", OUTCOME_CLASS[outcome])}>
      <Icon className="size-3.5" aria-hidden="true" />
      {outcome}
    </span>
  );
};

/** The Compare Reports page for these two reports (by report number where they have one), read the same way. */
export const compareHref = (
  model: string,
  older?: string | null,
  newer?: string | null,
  basis?: ComparisonBasis,
  head?: number | null
): string => {
  const params = new URLSearchParams();
  if (older) params.set("old", older);
  if (newer) params.set("new", newer);
  if (basis === "at_head" && head !== null && head !== undefined) {
    params.set("basis", "at_head");
    params.set("head", String(head));
  }
  const query = params.toString();
  return `/pumps/${encodeURIComponent(model)}/compare${query ? `?${query}` : ""}`;
};

export const basisText = (r: Pick<PerformanceReview, "basis" | "compared_at_head">): string =>
  r.basis === "at_head" && r.compared_at_head !== null ? `At ${formatNumber(r.compared_at_head)} kg/cm²` : "Highest recorded";

const TONE_CLASS = {
  better: "text-pos-strong",
  worse: "text-neg-strong",
  same: "text-muted-foreground",
  neutral: "text-foreground",
} as const;

/** The saved figures in one line: each parameter before -> after, coloured by whether that was better. */
export const FiguresLine = ({ review }: { review: PerformanceReview }) => {
  const f = review.figures;
  if (!f) return null;
  const shown = COMPARE_PARAMS.filter((p) => f.old[p.key] !== null || f.new[p.key] !== null);
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((p) => {
        const { tone } = changeOf(p, f.old[p.key], f.new[p.key]);
        return (
          <span key={p.key} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[11px] tabular-nums">
            <span className="font-semibold text-muted-foreground">{p.label}</span>
            <span className="text-muted-foreground">{formatNumber(f.old[p.key])}</span>
            <ArrowRight className="size-3 text-text-faint" aria-hidden="true" />
            <strong className={TONE_CLASS[tone]}>{formatNumber(f.new[p.key])}</strong>
            <span className="text-text-faint">{p.unit}</span>
          </span>
        );
      })}
    </div>
  );
};

export const ActionPointList = ({ points }: { points: string[] }) =>
  points.length > 0 ? (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
      {points.map((p, i) => (
        <li key={i} className="flex items-start gap-2 text-[13px]">
          <span className="mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-bold text-accent tabular-nums">
            {i + 1}
          </span>
          <span className="leading-snug text-foreground">{p}</span>
        </li>
      ))}
    </ol>
  ) : (
    <span className="text-xs text-text-faint">No action points.</span>
  );

/** Saved Performance reviews of one pump, newest first: the result, the two reports, why, the figures and the
 * action points. The one for the pair on screen is marked; the others link to their own comparison. */
const ReviewList = ({
  reviews,
  model,
  current,
  canRemove,
  onRemove,
  removingId,
}: {
  reviews: PerformanceReview[];
  model: string;
  /** The two reports being compared on this page, so their review reads "This comparison". */
  current?: { oldId: string; newId: string };
  canRemove?: (review: PerformanceReview) => boolean;
  onRemove?: (review: PerformanceReview) => void;
  removingId?: string | null;
}) => (
  <ul className="m-0 flex list-none flex-col gap-3 p-0">
    {reviews.map((r) => {
      const isCurrent = current && r.old_report_id === current.oldId && r.new_report_id === current.newId;
      return (
        <li key={r.id} className={cn("flex flex-col gap-3 rounded-xl border bg-card px-4 py-3.5", isCurrent ? "border-accent/40 ring-1 ring-accent/20" : "border-border")}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <OutcomeBadge outcome={r.outcome} />
            <span className="inline-flex items-center gap-1.5 font-mono text-[13px] font-semibold text-text-h">
              {r.old_report_no ?? "Report"}
              <ArrowRight className="size-3.5 text-text-faint" aria-hidden="true" />
              {r.new_report_no ?? "Report"}
            </span>
            <span className="text-xs text-muted-foreground">{basisText(r)}</span>
            <div className="ml-auto flex items-center gap-1.5">
              {isCurrent ? (
                <Badge variant="secondary" className="rounded-full border-transparent bg-accent-soft text-[11px] font-semibold text-accent">
                  This comparison
                </Badge>
              ) : (
                <Button asChild variant="outline" size="sm" className="h-7 bg-card text-xs">
                  <Link href={compareHref(model, r.old_report_no ?? r.old_report_id, r.new_report_no ?? r.new_report_id, r.basis, r.compared_at_head)}>
                    <GitCompareArrows />
                    Open comparison
                  </Link>
                </Button>
              )}
              {onRemove && canRemove?.(r) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground hover:bg-neg-soft hover:text-neg"
                  aria-label="Remove this review"
                  title="Remove this review"
                  disabled={removingId === r.id}
                  onClick={() => onRemove(r)}
                >
                  {removingId === r.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                </Button>
              )}
            </div>
          </div>

          {(r.reason || r.remarks) && (
            <div className="flex flex-col gap-0.5">
              {r.reason && <div className="text-[13px] font-medium text-foreground">{r.reason}</div>}
              {r.remarks && <p className="m-0 text-[13px] whitespace-pre-line text-muted-foreground">{r.remarks}</p>}
            </div>
          )}

          <FiguresLine review={r} />

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Action points</span>
            <ActionPointList points={r.action_points} />
          </div>

          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <UserRound className="size-3.5" aria-hidden="true" />
            {r.recorded_by_name ?? "Unknown"} · {formatDate(r.created_at)}
          </div>
        </li>
      );
    })}
  </ul>
);

export default ReviewList;

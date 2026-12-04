import Link from "next/link";
import type { ReactNode } from "react";
import { ChartSpline, ChevronRight, FileText, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/** A small coloured link pill (View report / Curve / Retest assigned). */
export const PILL =
  "inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border-0 px-2.5 py-0.5 text-xs font-semibold transition-colors [&_svg]:size-3";

/** "Report": green, or red with a warning when the report missed a rated target (`unmetTitle`). */
export const ReportLink = ({ id, unmetTitle, label = "Report" }: { id: string; unmetTitle?: string; label?: string }) => (
  <Link
    href={`/reports/${id}`}
    title={unmetTitle ? `View report: ${unmetTitle}` : "View report"}
    className={cn(PILL, unmetTitle ? "bg-neg-soft text-neg hover:bg-neg hover:text-white" : "bg-pos-soft text-pos hover:bg-pos hover:text-white")}
  >
    {unmetTitle ? <TriangleAlert aria-hidden="true" /> : <FileText aria-hidden="true" />}
    {label}
  </Link>
);

export const CurveLink = ({ id }: { id: string }) => (
  <Link href={`/reports/${id}/curve`} title="View curve" className={cn(PILL, "bg-info-soft text-info hover:bg-info hover:text-white")}>
    <ChartSpline aria-hidden="true" />
    Curve
  </Link>
);

/** The chevron in front of a row that opens to show the rows under it. */
export const ExpandChevron = ({ open }: { open: boolean }) => (
  <span
    className={cn(
      "flex size-6 items-center justify-center rounded-md text-muted-foreground transition-[transform,background-color] group-hover:bg-card",
      open && "rotate-90 text-accent"
    )}
    aria-hidden="true"
  >
    <ChevronRight className="size-4" />
  </span>
);

/** A "—" for an empty cell, quieter than the values around it. */
export const Empty = () => <span className="text-text-faint">—</span>;

/** Wraps a value that should read as a figure (tabular, right-aligned digits). */
export const Num = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("tabular-nums", className)}>{children}</span>;

import { AlarmClock, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { cn } from "@/lib/utils";

/** Same colours as the All Requisitions's status pills (DashboardPage.css), as a shadcn Badge. */
const STATUS_TONES: Record<string, string> = {
  Pending: "bg-warn-soft text-warn",
  "In Testing": "bg-info-soft text-info",
  "Retest Needed": "bg-neg-soft text-neg",
  Closed: "bg-pos-soft text-pos",
};

export const StatusBadge = ({ status }: { status: string }) => (
  <Badge variant="secondary" className={cn("rounded-full border-transparent px-2.5 font-semibold", STATUS_TONES[status])}>
    {status}
  </Badge>
);

/** Days to (or past) a requisition's target date. */
export const DeadlineBadge = ({ daysLeft }: { daysLeft: number }) => {
  if (daysLeft < 0) {
    return (
      <Badge variant="secondary" className="rounded-full border-transparent bg-neg-soft font-semibold text-neg-strong">
        <CircleAlert />
        {Math.abs(daysLeft)}d overdue
      </Badge>
    );
  }
  if (daysLeft <= 5) {
    return (
      <Badge variant="secondary" className="rounded-full border-transparent bg-warn-soft font-semibold text-warn">
        <AlarmClock />
        {daysLeft === 0 ? "Due today" : `In ${daysLeft}d`}
      </Badge>
    );
  }
  return <span className="text-xs text-muted-foreground">In {daysLeft}d</span>;
};

/** Whether a report met its rated Head / Capacity / Power. */
export const ResultBadge = ({ unmet, hasTarget }: { unmet: string[]; hasTarget: boolean }) => {
  if (!hasTarget) return <span className="text-xs whitespace-nowrap text-text-faint">No target</span>;
  if (unmet.length === 0) {
    return (
      <Badge variant="secondary" className="rounded-full border-transparent bg-pos-soft font-semibold text-pos-strong">
        <CircleCheck />
        Met
      </Badge>
    );
  }
  return (
    <Badge
      variant="secondary"
      className="rounded-full border-transparent bg-neg-soft font-semibold text-neg-strong"
      title={`Outside rated ${unmet.join(", ")}`}
    >
      <CircleX />
      Missed {unmet.join(", ")}
    </Badge>
  );
};

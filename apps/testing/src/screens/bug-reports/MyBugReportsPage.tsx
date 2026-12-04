"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bug,
  Check,
  CircleCheck,
  CircleDot,
  Clock,
  FileCode2,
  Image as ImageIcon,
  Inbox,
  MessageCircleQuestion,
  Plus,
  Sparkles,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import ReportBugModal from "@/components/ui/ReportBugModal";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/lib/formUtils";
import { listMyBugReports, openBugReportScreenshot } from "@/services/adminService";
import type { BugReport, BugReportStatus } from "@/types/testing";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";
const CLARIFY_TINT = "oklch(0.58 0.2 295)";

/** Same order and colours as the admin Bug Tracker board. */
const STATUSES: { status: BugReportStatus; label: string; hint: string; tint: string; icon: LucideIcon }[] = [
  { status: "Open", label: "Open", hint: "Reported, waiting to be picked up", tint: "var(--info)", icon: CircleDot },
  { status: "Need Clarification", label: "Need Clarification", hint: "The team needs more detail from you", tint: CLARIFY_TINT, icon: MessageCircleQuestion },
  { status: "In Progress", label: "In Progress", hint: "Being worked on", tint: "var(--warn)", icon: Wrench },
  { status: "Resolved", label: "Resolved", hint: "Fixed & closed", tint: "var(--pos)", icon: CircleCheck },
];
const STATUS_BY_KEY = Object.fromEntries(STATUSES.map((s) => [s.status, s])) as Record<BugReportStatus, (typeof STATUSES)[number]>;

const SEVERITY_CLASS: Record<string, string> = {
  Low: "bg-secondary text-muted-foreground",
  Medium: "bg-warn-soft text-warn",
  High: "bg-neg-soft text-neg-strong",
  Critical: "bg-neg text-white",
};

/** The three steps a report goes through. "Need Clarification" is a pause on the first step, not a step of its own. */
const STEPS = ["Reported", "In Progress", "Resolved"] as const;
const stepIndex = (status: BugReportStatus) => (status === "Resolved" ? 2 : status === "In Progress" ? 1 : 0);

const StatusPill = ({ status }: { status: BugReportStatus }) => {
  const s = STATUS_BY_KEY[status];
  if (!s) return <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{status}</span>;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap"
      style={{ background: `color-mix(in oklab, ${s.tint} 14%, transparent)`, color: s.tint }}
    >
      <s.icon className="size-3.5" aria-hidden="true" />
      {s.label}
    </span>
  );
};

/** Reported → In Progress → Resolved, with the current step filled in. */
const Progress = ({ status }: { status: BugReportStatus }) => {
  const current = stepIndex(status);
  const paused = status === "Need Clarification";
  return (
    <ol className="m-0 flex list-none items-center gap-0 p-0" aria-label={`Progress: ${status}`}>
      {STEPS.map((step, i) => {
        const done = i < current || (i === current && status === "Resolved");
        const active = i === current && !done;
        return (
          <li key={step} className={cn("flex items-center", i < STEPS.length - 1 && "flex-1")}>
            <span className="flex items-center gap-1.5">
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold",
                  done && "border-pos bg-pos text-white",
                  active && !paused && "border-accent bg-accent-soft text-accent",
                  !done && !active && "border-border bg-card text-text-faint"
                )}
                style={active && paused ? { borderColor: CLARIFY_TINT, color: CLARIFY_TINT, background: `color-mix(in oklab, ${CLARIFY_TINT} 12%, transparent)` } : undefined}
                aria-hidden="true"
              >
                {done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              <span className={cn("text-[11px] font-medium whitespace-nowrap", done || active ? "text-foreground" : "text-text-faint")}>{step}</span>
            </span>
            {i < STEPS.length - 1 && <span className={cn("mx-2 h-0.5 min-w-4 flex-1 rounded-full", i < current ? "bg-pos" : "bg-border")} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
};

const ReportCard = ({ r }: { r: BugReport }) => {
  const isBug = r.type === "bug";
  return (
    <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2.5">
            <span
              className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg", isBug ? "bg-neg-soft text-neg-strong" : "bg-info-soft text-info")}
              aria-hidden="true"
            >
              {isBug ? <Bug className="size-4" /> : <Sparkles className="size-4" />}
            </span>
            <div className="min-w-0">
              <h2 className="m-0 text-[15px] leading-snug font-semibold text-text-h">{r.title}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">{isBug ? "Bug" : "Feature request"}</span>
                <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase", SEVERITY_CLASS[r.severity] ?? SEVERITY_CLASS.Low)}>{r.severity}</span>
              </div>
            </div>
          </div>
          <StatusPill status={r.status} />
        </div>

        {r.description && <p className="m-0 line-clamp-3 text-sm whitespace-pre-wrap text-foreground">{r.description}</p>}

        {r.status === "Need Clarification" && (
          <div
            className="flex items-start gap-2 rounded-lg px-3 py-2.5 text-[13px]"
            style={{ background: `color-mix(in oklab, ${CLARIFY_TINT} 10%, transparent)`, color: CLARIFY_TINT }}
          >
            <MessageCircleQuestion className="mt-px size-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>The team needs more detail about this report.</strong> Please share what you saw (steps, screen, time) with the portal admin so they can
              pick it up.
            </span>
          </div>
        )}

        <Progress status={r.status} />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border bg-secondary/40 px-5 py-2.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1" title={new Date(r.created_at).toLocaleString()}>
          <Clock className="size-3.5" aria-hidden="true" />
          Filed {timeAgo(r.created_at)}
        </span>
        {r.page && (
          <span className="flex min-w-0 items-center gap-1">
            <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate font-mono">{r.page}</span>
          </span>
        )}
        {r.has_screenshot && (
          <button
            type="button"
            className="ml-auto flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1.5 py-0.5 font-semibold text-accent hover:bg-accent-soft"
            onClick={() => openBugReportScreenshot(r.id)}
          >
            <ImageIcon className="size-3.5" aria-hidden="true" />
            Screenshot
          </button>
        )}
      </div>
    </Card>
  );
};

const MyBugReportsPage = () => {
  const [reports, setReports] = useState<BugReport[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"All" | BugReportStatus>("All");
  const [showReportBug, setShowReportBug] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError("");
    listMyBugReports()
      .then((rows) => !cancelled && setReports(rows))
      .catch(() => !cancelled && setError("Could not load your bug reports."));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const counts = useMemo(() => {
    const c: Partial<Record<BugReportStatus, number>> = {};
    for (const r of reports ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [reports]);

  const visible = (reports ?? []).filter((r) => filter === "All" || r.status === filter);
  const openCount = (reports ?? []).filter((r) => r.status !== "Resolved").length;

  return (
    <div className="tw-reset flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Support"
        eyebrowIcon={Bug}
        title="My Bug Reports"
        subtitle="Everything you've reported, and where each one stands. You also get a notification whenever the status changes."
        actions={
          <Button type="button" onClick={() => setShowReportBug(true)}>
            <Plus />
            Report a Bug
          </Button>
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      {!reports && !error ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </div>
      ) : reports && reports.length === 0 ? (
        <Card className="items-center gap-3 border-dashed px-6 py-16 text-center shadow-none">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Inbox className="size-6" />
          </span>
          <p className="m-0 text-sm font-medium text-text-h">You haven&apos;t reported anything yet.</p>
          <p className="m-0 max-w-md text-xs text-muted-foreground">Spotted something wrong, or have an idea? Report it and follow its progress here.</p>
          <Button type="button" size="sm" className="mt-1" onClick={() => setShowReportBug(true)}>
            <Plus />
            Report a Bug
          </Button>
        </Card>
      ) : (
        reports && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {STATUSES.map((s) => (
                <Card key={s.status} className={cn("flex-row items-center gap-3 p-4", CARD_SHADOW)}>
                  <span
                    className="flex size-10 shrink-0 items-center justify-center rounded-lg"
                    style={{ background: `color-mix(in oklab, ${s.tint} 14%, transparent)`, color: s.tint }}
                    aria-hidden="true"
                  >
                    <s.icon className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-2xl leading-tight font-bold text-text-h tabular-nums">{counts[s.status] ?? 0}</div>
                    <div className="truncate text-xs text-muted-foreground" title={s.hint}>
                      {s.label}
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <ToggleGroup type="single" value={filter} onValueChange={(v) => v && setFilter(v as typeof filter)} className={cn(SEGMENTED, "flex-wrap")} aria-label="Status">
                <ToggleGroupItem value="All" className={SEGMENT}>
                  All ({reports.length})
                </ToggleGroupItem>
                {STATUSES.map((s) => (
                  <ToggleGroupItem key={s.status} value={s.status} className={cn(SEGMENT, "gap-1.5")}>
                    <span className="size-2 rounded-full" style={{ background: s.tint }} aria-hidden="true" />
                    {s.label} ({counts[s.status] ?? 0})
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">
                {openCount} still open · {reports.length - openCount} resolved
              </span>
            </div>

            {visible.length === 0 ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">No reports with this status.</p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {visible.map((r) => (
                  <ReportCard key={r.id} r={r} />
                ))}
              </div>
            )}
          </>
        )
      )}

      {showReportBug && (
        <ReportBugModal
          onClose={() => {
            setShowReportBug(false);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
};

export default MyBugReportsPage;

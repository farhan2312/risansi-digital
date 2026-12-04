"use client";

import { useEffect, useState } from "react";
import { Bug, CalendarClock, FileCode2, Image as ImageIcon, Loader2, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { getBugReport, openBugReportScreenshot } from "@/services/adminService";
import { Button } from "@/components/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { cn } from "@/lib/utils";
import type { BugReport } from "@/types/testing";

interface BugReportDetailModalProps {
  reportId: string;
  onClose: () => void;
  /** Fired once the detail fetch confirms the report is (now) read --
   * lets the board drop its unread dot without waiting on the next poll. */
  onRead: (report: BugReport) => void;
}

const SEVERITY_CLASS: Record<string, string> = {
  Low: "bg-secondary text-muted-foreground",
  Medium: "bg-warn-soft text-warn",
  High: "bg-neg-soft text-neg-strong",
  Critical: "bg-neg text-white",
};

const STATUS_CLASS: Record<string, string> = {
  Open: "bg-info-soft text-info",
  "Need Clarification": "bg-[color-mix(in_oklab,oklch(0.58_0.2_295)_14%,transparent)] text-[oklch(0.5_0.2_295)]",
  "In Progress": "bg-warn-soft text-warn",
  Resolved: "bg-pos-soft text-pos-strong",
};

/** Opening this modal is what "visiting" a report means for the sidebar
 * bell -- the fetch itself (GET /api/bug-reports/[id]) marks it read
 * server-side, so simply mounting this is enough to clear its unread state. */
const BugReportDetailModal = ({ reportId, onClose, onRead }: BugReportDetailModalProps) => {
  const [report, setReport] = useState<BugReport | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getBugReport(reportId)
      .then((r) => {
        if (cancelled) return;
        setReport(r);
        onRead(r);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load this report.");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  const isBug = report?.type === "bug";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tw-reset gap-0 bg-card p-0 sm:max-w-[560px]">
        <DialogHeader className="border-b border-border px-6 py-4 text-left">
          <DialogTitle className="flex items-center gap-2.5 text-base font-bold text-text-h">
            <span
              className={cn("flex size-8 items-center justify-center rounded-lg", report && !isBug ? "bg-info-soft text-info" : "bg-neg-soft text-neg-strong")}
              aria-hidden="true"
            >
              {report && !isBug ? <Sparkles className="size-4" /> : <Bug className="size-4" />}
            </span>
            {report ? (isBug ? "Bug Report" : "Feature Request") : "Loading…"}
          </DialogTitle>
          <DialogDescription className="sr-only">Details of this report</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-6 py-5">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-3.5 py-2.5 text-sm font-medium text-neg-strong" role="alert">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              {error}
            </div>
          )}

          {!report && !error && (
            <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Loading report…
            </p>
          )}

          {report && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase", SEVERITY_CLASS[report.severity] ?? SEVERITY_CLASS.Low)}>
                  {report.severity} severity
                </span>
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold", STATUS_CLASS[report.status] ?? "bg-secondary text-muted-foreground")}>{report.status}</span>
              </div>

              <div>
                <h3 className="m-0 text-lg leading-snug font-bold text-text-h">{report.title}</h3>
                {report.description && <p className="m-0 mt-2 text-sm leading-relaxed whitespace-pre-wrap text-foreground">{report.description}</p>}
              </div>

              <dl className="m-0 grid gap-2.5 rounded-lg border border-border bg-secondary/50 px-4 py-3 text-[13px]">
                {report.page && (
                  <div className="flex items-center gap-2">
                    <FileCode2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <dt className="text-muted-foreground">Page</dt>
                    <dd className="m-0 truncate font-mono text-xs text-text-h">{report.page}</dd>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <dt className="text-muted-foreground">Reported by</dt>
                  <dd className="m-0 font-medium text-text-h">{report.reported_by_name ?? "Unknown"}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <dt className="text-muted-foreground">Filed</dt>
                  <dd className="m-0 font-medium text-text-h">{new Date(report.created_at).toLocaleString()}</dd>
                </div>
              </dl>
            </>
          )}
        </div>

        <DialogFooter className="border-t border-border bg-secondary/40 px-6 py-3.5 sm:justify-between">
          <div>
            {report?.has_screenshot && (
              <Button type="button" variant="outline" className="bg-card" onClick={() => openBugReportScreenshot(report.id)}>
                <ImageIcon />
                View screenshot
              </Button>
            )}
          </div>
          <Button type="button" variant="outline" className="bg-card" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default BugReportDetailModal;

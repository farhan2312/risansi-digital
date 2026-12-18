"use client";

import { useEffect, useState } from "react";
import { RotateCcw, Send } from "lucide-react";

import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Alert } from "@/components/shadcn/field";
import type { SendEntry } from "../../lib/send-history";
import { getSendHistory, type ProjectRecord } from "../../services/projectService";

// Send for mail history (user, 2026-12-18): the History button beside "Sent for mail" on
// the Enquiries list. The list shows the first send (TAT stops there); every send and
// reopen of this version is here, newest first (lib/send-history.ts).

const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const KIND_LABEL: Record<SendEntry["kind"], string> = {
  sent: "Sent for mail",
  "sent again": "Sent for mail again",
  reopened: "Reopened",
};

export default function SendHistoryModal({ project, onClose }: { project: ProjectRecord; onClose: () => void }) {
  const [entries, setEntries] = useState<SendEntry[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let cancelled = false;
    getSendHistory(project.id)
      .then((e) => !cancelled && setEntries(e))
      .catch(() => !cancelled && setErr("Couldn't load the send for mail history."));
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-[560px]" onInteractOutside={() => onClose()}>
        <DialogHeader>
          <DialogTitle>Send for mail history</DialogTitle>
          <DialogDescription className="truncate">
            <span className="font-mono">{project.project_code}</span> · V{project.version_no}
            {project.name ? ` · ${project.name}` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {err ? (
            <Alert>{err}</Alert>
          ) : !entries ? (
            <p className="text-[12.5px] text-muted-foreground">Loading history…</p>
          ) : entries.length === 0 ? (
            <p className="text-[12.5px] text-muted-foreground">
              {project.first_sent_for_mail_at ? "Sent before the history was recorded." : "Not sent for mail yet."}
            </p>
          ) : (
            <ol className="flex flex-col divide-y divide-border overflow-y-auto rounded-md border border-border">
              {entries.map((e, i) => (
                <li key={i} className="flex flex-col gap-0.5 px-3 py-2 text-[12.5px]">
                  <span className="flex flex-wrap items-center gap-x-1.5 text-foreground">
                    {e.kind === "reopened" ? (
                      <RotateCcw className="size-3 text-warning" aria-hidden />
                    ) : (
                      <Send className="size-3 text-success" aria-hidden />
                    )}
                    <b className="font-semibold">{KIND_LABEL[e.kind]}</b>
                    {e.kind === "sent" && <span className="text-[11.5px] text-muted-foreground">(first - TAT counts this one)</span>}
                  </span>
                  <span className="text-[11.5px] text-muted-foreground">
                    {fmtAt(e.at)}
                    {e.byName ? ` · by ${e.byName}` : ""}
                  </span>
                  {e.docs && (
                    <span className="text-[12px] text-foreground/85">
                      <span className="text-muted-foreground">Documents: </span>
                      {e.docs}
                    </span>
                  )}
                  {e.late && <span className="text-[12px] text-destructive">{e.late}</span>}
                </li>
              ))}
            </ol>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

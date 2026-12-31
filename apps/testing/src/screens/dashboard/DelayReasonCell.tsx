"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { formatDate } from "@/lib/formUtils";
import NativeSelect from "@/components/ui/NativeSelect";
import { Button } from "@/components/shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/shadcn/popover";
import { DELAY_REASON_OTHER, DELAY_REASONS, type TestRequisition } from "@/types/testing";

const TEXTAREA =
  "min-h-[76px] w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

interface DelayReasonCellProps {
  requisition: TestRequisition;
  /** Testing Team and admins (lib/requisitionPermissions.ts canSetTestSchedule); everyone else only reads. */
  canEdit: boolean;
  /** Saves both fields; rejects with the server's message on failure. */
  onSave: (reason: string, remarks: string) => Promise<void>;
}

/** What the cell shows: the reason, the remarks under it, and who set them. */
const Summary = ({ r }: { r: TestRequisition }) => (
  <span className="block max-w-[220px] text-left">
    {r.delay_reason && <span className="line-clamp-2 leading-snug">{r.delay_reason}</span>}
    {r.delay_remarks && (
      <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground" title={r.delay_remarks}>
        {r.delay_remarks}
      </span>
    )}
    {r.delay_by && (
      <span
        className="mt-0.5 block truncate text-[10px] text-text-faint"
        title={`Set by ${r.delay_by}${r.delay_at ? ` on ${new Date(r.delay_at).toLocaleString("en-GB")}` : ""}`}
      >
        by {r.delay_by}
        {r.delay_at && ` · ${formatDate(r.delay_at)}`}
      </span>
    )}
  </span>
);

/** All Requisitions' Reason for Delay column: a reason from the list plus remarks, edited in a small pop-over. */
const DelayReasonCell = ({ requisition: r, canEdit, onSave }: DelayReasonCellProps) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hasAny = !!(r.delay_reason || r.delay_remarks);

  if (!canEdit) return hasAny ? <Summary r={r} /> : <span className="text-text-faint">—</span>;

  const needsRemarks = reason === DELAY_REASON_OTHER && !remarks.trim();
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(reason, remarks);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message || "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          // Start from what is saved each time it opens.
          setReason(r.delay_reason ?? "");
          setRemarks(r.delay_remarks ?? "");
          setError("");
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        {hasAny ? (
          <button
            type="button"
            title="Change the reason for delay"
            className="-mx-1.5 -my-1 cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px] text-foreground hover:bg-secondary"
          >
            <Summary r={r} />
          </button>
        ) : (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" aria-label={`Add a reason for delay for ${r.requisition_no ?? r.model}`}>
            <Plus />
            Add
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="tw-reset w-80 bg-card p-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`delay-reason-${r.id}`} className="text-xs font-semibold text-text-h">
              Reason for delay
            </label>
            <NativeSelect id={`delay-reason-${r.id}`} value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">No delay</option>
              {/* A reason saved before the list changed stays selectable. */}
              {r.delay_reason && !DELAY_REASONS.includes(r.delay_reason) && <option value={r.delay_reason}>{r.delay_reason}</option>}
              {DELAY_REASONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`delay-remarks-${r.id}`} className="text-xs font-semibold text-text-h">
              Remarks{reason === DELAY_REASON_OTHER && <span className="text-neg"> *</span>}
            </label>
            <textarea
              id={`delay-remarks-${r.id}`}
              rows={3}
              maxLength={1000}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={reason === DELAY_REASON_OTHER ? "Say what the reason is" : "Optional details"}
              className={TEXTAREA}
            />
          </div>
          {error && <p className="m-0 text-xs font-medium text-neg">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={saving || needsRemarks} title={needsRemarks ? "Add remarks for Other" : undefined}>
              {saving && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default DelayReasonCell;

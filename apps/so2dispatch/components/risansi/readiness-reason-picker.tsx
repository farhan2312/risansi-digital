"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, X } from "lucide-react";
import { READINESS_DELAY_REASONS, SPARE_READINESS_DAYS } from "@/lib/spare-planning-rules";
import { setAwaitedDelayReasonAction, setReadinessDelayReasonAction } from "@/app/risansi/orders/planning-reason-actions";
import { PUMP_READINESS_DELAY_REASONS } from "@/lib/pump-planning-rules";

/**
 * A Spare SO's reason for its readiness date past 5 days, under the date on
 * Planning's list: "Reason needed" (or the reason given) opens a small
 * picker, so Planning gives it without opening the SO's edit form.
 */
export function ReadinessReasonPicker({
  orderId,
  soLabel,
  label,
  reason,
  other,
  missing,
  canEdit,
  kind = "spare",
}: {
  orderId: string;
  soLabel: string;
  /** The reason as it reads ("" when none). */
  label: string;
  /** The reason chosen and Other's words, to start the picker from. */
  reason: string;
  other: string;
  /** Some EC still needs one. */
  missing: boolean;
  canEdit: boolean;
  /** A Pump SO: past 3 weeks (6 Non Standard), with its own reasons; "awaited": still no date 3 days after PPC (the Pump reasons). */
  kind?: "spare" | "pump" | "awaited";
}) {
  const awaited = kind === "awaited";
  const pump = kind === "pump" || awaited;
  const reasons: readonly string[] = pump ? PUMP_READINESS_DELAY_REASONS : READINESS_DELAY_REASONS;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(reason);
  const [text, setText] = useState(other);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shown = (
    <>
      {label && <span className="text-[11px] text-foreground">{label}</span>}
      {missing && <span className="text-[11px] font-semibold text-rose-600">Reason needed</span>}
    </>
  );
  if (!canEdit) return shown;

  async function save() {
    if (!pick) return setError("Choose a reason.");
    if (pick === "Other" && !text.trim()) return setError("Say what the other reason is.");
    setSaving(true);
    setError(null);
    const res = awaited ? await setAwaitedDelayReasonAction(orderId, pick, text) : await setReadinessDelayReasonAction(orderId, pick, text, pump ? "pump" : "spare");
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    router.refresh();
  }

  // Inside a clickable row: a click here is the picker's alone.
  return (
    <span onClick={(e) => e.stopPropagation()} className="contents">
      <button
        type="button"
        onClick={() => {
          setPick(reason);
          setText(other);
          setError(null);
          setOpen(true);
        }}
        title={missing ? "Give the reason" : "Change the reason"}
        className="group inline-flex flex-col items-start gap-0.5 rounded text-left hover:underline"
      >
        {shown}
        {!missing && <Pencil className="hidden h-3 w-3 text-muted group-hover:inline" aria-hidden />}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Reason for readiness date">
          <div className="absolute inset-0 bg-black/40" onClick={() => !saving && setOpen(false)} aria-hidden />
          <div className="relative w-full max-w-sm whitespace-normal rounded-2xl border border-card-border bg-card p-5 shadow-xl">
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="absolute right-3 top-3 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
            <h3 className="pr-6 text-base font-semibold text-foreground">{awaited ? "Why no date yet?" : pump ? "Why past the limit?" : `Why over ${SPARE_READINESS_DAYS} days?`}</h3>
            <p className="mb-4 text-xs text-muted">
              {soLabel} ·{" "}
              {awaited
                ? "still Date awaited 3 days after the SO Sent to PPC Date"
                : pump
                ? "readiness date more than 3 weeks (6 for Non Standard) after the SO Sent to PPC Date"
                : `readiness date more than ${SPARE_READINESS_DAYS} days after the SO Sent to PPC Date`}
            </p>
            <div className="space-y-2">
              {reasons.map((r) => (
                <label key={r} className="flex cursor-pointer items-center gap-2 rounded-lg border border-input-border px-3 py-2 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                  <input type="radio" name="readiness-reason" value={r} checked={pick === r} onChange={() => setPick(r)} className="accent-primary" />
                  {r}
                </label>
              ))}
              {pick === "Other" && (
                <textarea
                  rows={2}
                  autoFocus
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="The reason"
                  className="w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
                />
              )}
            </div>
            {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg border border-input-border px-3 text-sm font-medium text-foreground hover:bg-background">
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}

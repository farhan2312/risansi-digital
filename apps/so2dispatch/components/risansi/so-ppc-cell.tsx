"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, Loader2, X } from "lucide-react";
import { updateOrderSectionAction } from "@/app/risansi/orders/actions";
import { CV_TAT_OTHERS, CV_TAT_REASONS, cvTat } from "@/lib/order-schema";
import { clearOrderPrefetch } from "./order-prefetch";

const shown = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const shortDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

/** Central Visibility's 24-hour TAT on the SO: Sent to Operation to Sent to PPC. */
export type CvTatInfo = {
  /** SO Sent to Operation Date (YYYY-MM-DD): the TAT counts from it. */
  sentOp: string | null;
  reason: string | null;
  remarks: string | null;
  /** No TAT runs (Only Billing; or closed before it went to PPC). */
  off?: boolean;
};

/**
 * The Orders list's SO Sent to PPC column: the date, or Set, with Central's
 * 24-hour TAT under it. Central Visibility clicks it for a small pop-up to
 * fill (or change) the date — and, sent past the TAT, why; anyone else reads it.
 */
export function SoPpcCell({ orderId, soLabel, date, canEdit, tat }: { orderId: string; soLabel: string; date: string | null; canEdit: boolean; tat?: CvTatInfo }) {
  const [open, setOpen] = useState(false);
  const iso = (date ?? "").slice(0, 10);
  const status = tat && !tat.off ? <CvTatStatus ppc={iso} tat={tat} /> : null;
  // Not gone to Operation yet: nothing to send to PPC.
  const noOperation = !!tat && !iso && !String(tat.sentOp ?? "").trim();
  if (canEdit && noOperation)
    return (
      <span title="Fill the SO Sent to Operation Date first" className="text-xs text-muted">
        Not sent to Operation
      </span>
    );
  if (!canEdit)
    return (
      <span className="flex flex-col items-start gap-0.5">
        <span className={iso ? "" : "text-muted"}>{iso ? shown(iso) : "—"}</span>
        {status}
      </span>
    );
  return (
    <span className="flex flex-col items-start gap-0.5">
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={iso ? "Change the SO Sent to PPC Date" : "Fill the SO Sent to PPC Date"}
        className={
          iso
            ? "rounded-md px-1.5 py-0.5 text-left underline decoration-dotted underline-offset-2 hover:bg-background"
            : "inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
        }
      >
        {iso ? (
          shown(iso)
        ) : (
          <>
            <CalendarCheck className="h-3.5 w-3.5" />
            Set
          </>
        )}
      </button>
      {status}
      {open && <PpcDialog orderId={orderId} soLabel={soLabel} date={iso} tat={tat} onClose={() => setOpen(false)} />}
    </span>
  );
}

/** The TAT under the date: met, late (and why), or still running — due when, or how far past. */
function CvTatStatus({ ppc, tat }: { ppc: string; tat: CvTatInfo }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const t = cvTat(tat.sentOp ?? "", ppc, today);
  if (!t) return null;
  const chip = (cls: string, text: string, title?: string) => (
    <span title={title} className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${cls}`}>
      {text}
    </span>
  );
  const red = "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-300";
  const sentOn = `Sent to Operation ${shortDay(isoOf(tat.sentOp))}; PPC due ${shortDay(t.due)}`;
  if (t.sent) {
    if (!t.late) return chip("bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300", "Within 24h", sentOn);
    const why = [tat.reason, tat.reason === CV_TAT_OTHERS ? tat.remarks : null].filter(Boolean).join(" — ");
    return (
      <span className="flex flex-col items-start gap-0.5">
        {chip(red, `Late by ${t.late}d`, sentOn)}
        <span className={`max-w-[12rem] truncate text-[11px] ${why ? "text-muted" : "font-semibold text-amber-700"}`} title={why}>
          {why || "Reason pending"}
        </span>
      </span>
    );
  }
  return t.late
    ? chip(red, `Past 24h by ${t.late}d`, sentOn)
    : chip("bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300", `Due ${shortDay(t.due)}`, sentOn);
}

const isoOf = (v: string | null | undefined) => String(v ?? "").slice(0, 10);

function PpcDialog({ orderId, soLabel, date, tat, onClose }: { orderId: string; soLabel: string; date: string; tat?: CvTatInfo; onClose: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(date);
  const [reason, setReason] = useState(tat?.reason ?? "");
  const [remarks, setRemarks] = useState(tat?.remarks ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sent past the 24-hour TAT (as the date stands): why.
  const t = tat && !tat.off ? cvTat(tat.sentOp ?? "", value, "") : null;
  const late = !!t && t.sent && t.late > 0;
  const others = reason === CV_TAT_OTHERS;
  const owed = late && (!reason.trim() || (others && !remarks.trim()));
  const changed = value !== date || (late && (reason !== (tat?.reason ?? "") || remarks !== (tat?.remarks ?? "")));

  async function save() {
    if (value && value !== date && !String(tat?.sentOp ?? "").trim()) {
      setError("The SO has not gone to Operation yet — the SO Sent to Operation Date must be filled first.");
      return;
    }
    if (owed) {
      setError(!reason.trim() ? "Sent past the 24-hour TAT: pick the reason." : "Reason Others: type the remarks.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await updateOrderSectionAction(orderId, "orders", {
      so_handover_date: value,
      cv_tat_reason: late ? reason : "",
      cv_tat_remarks: late && others ? remarks.trim() : "",
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    clearOrderPrefetch();
    onClose();
    router.refresh();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="SO Sent to PPC Date" className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-background p-5 text-left shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-foreground">SO Sent to PPC Date</h2>
            <p className="text-xs text-muted">SO {soLabel}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <input
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
          className="h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm focus:border-primary focus:outline-none"
        />
        {t && (
          <p className="mt-2 text-[11px] text-muted">
            Sent to Operation {shown(isoOf(tat?.sentOp))} · 24-hour TAT: due by {shown(t.due)}
            {late ? <span className="font-semibold text-rose-700"> · late by {t.late} working day{t.late === 1 ? "" : "s"}</span> : null}
          </p>
        )}
        {late && (
          <div className="mt-3 space-y-2">
            <label className="block text-xs font-semibold text-foreground">
              <span className="block">
                Reason TAT (24 hours) was missed <span className="text-danger">*</span>
              </span>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm font-normal focus:border-primary focus:outline-none"
              >
                <option value="">Select reason…</option>
                {CV_TAT_REASONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {others && (
              <label className="block text-xs font-semibold text-foreground">
                <span className="block">
                  TAT remarks <span className="text-danger">*</span>
                </span>
                <input
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  maxLength={300}
                  placeholder="Why it went past 24 hours"
                  className="mt-1 h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm font-normal focus:border-primary focus:outline-none"
                />
              </label>
            )}
          </div>
        )}
        <p className="mt-2 text-[11px] text-muted">Drawing&apos;s first target is counted from it, when not set yet.</p>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-input-border px-3 text-sm font-medium hover:bg-surface">
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving || !changed}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

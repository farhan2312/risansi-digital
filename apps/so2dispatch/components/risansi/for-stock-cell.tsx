"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, Loader2, X } from "lucide-react";
import { setDispatchForStockAction } from "@/app/risansi/departments/dispatch/actions";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Dispatch's For stock mark on an SO: the SO's material kept in stock rather
 * than sent, with remarks. A Bill Mode Stock SO reads Stock already.
 */
export function ForStockCell({
  orderId,
  soLabel,
  billMode,
  forStock,
  remarks,
  by,
  at,
  canEdit,
}: {
  orderId: string;
  soLabel: string;
  billMode?: string | null;
  forStock?: string | null;
  remarks?: string | null;
  by?: string | null;
  at?: string | null;
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const marked = forStock === "Yes";
  const stockMode = (billMode ?? "").trim() === "Stock";
  return (
    <div className="min-w-[7rem]">
      {stockMode && (
        <span className="inline-flex rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-semibold text-teal-700 dark:bg-teal-500/10 dark:text-teal-300" title="Bill Mode Stock">
          Stock (Bill Mode)
        </span>
      )}
      {marked ? (
        <div className={stockMode ? "mt-1" : ""}>
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1 rounded-md bg-teal-600 px-1.5 py-0.5 text-[11px] font-semibold text-white enabled:hover:bg-teal-700"
          >
            <Archive className="h-3 w-3" /> For stock
          </button>
          {remarks && <div className="mt-0.5 max-w-[14rem] whitespace-normal text-[11px] text-foreground">{remarks}</div>}
          {(by || at) && <div className="text-[10px] text-muted">{[by, at ? day(at) : ""].filter(Boolean).join(" · ")}</div>}
        </div>
      ) : canEdit ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${stockMode ? "mt-1 " : ""}inline-flex items-center gap-1 rounded-md border border-input-border px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-background hover:text-foreground`}
        >
          <Archive className="h-3 w-3" /> Mark for stock
        </button>
      ) : (
        !stockMode && <span className="text-muted">—</span>
      )}
      {open && <ForStockDialog orderId={orderId} soLabel={soLabel} marked={marked} remarks={remarks ?? ""} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ForStockDialog({ orderId, soLabel, marked, remarks, onClose }: { orderId: string; soLabel: string; marked: boolean; remarks: string; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState(remarks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (forStock: boolean) => {
    setBusy(true);
    setError("");
    const r = await setDispatchForStockAction(orderId, forStock, text);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onClose();
    router.refresh();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="For stock" className="w-full max-w-md rounded-2xl bg-surface p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-foreground">Keep SO {soLabel} for stock</h2>
            <p className="text-xs text-muted">Its material is kept in stock, not sent. Bill Mode and billing stay as they are.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-md p-1 text-muted hover:bg-background">
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-foreground">Remarks <span className="font-normal text-muted">(optional)</span></span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={1000}
            className="w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm"
            placeholder="Why it is kept for stock"
          />
        </label>
        {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
        <div className="mt-4 flex items-center justify-between gap-2">
          {marked ? (
            <button type="button" disabled={busy} onClick={() => save(false)} className="rounded-lg border border-rose-300 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50">
              Remove stock mark
            </button>
          ) : (
            <span />
          )}
          <button type="button" disabled={busy} onClick={() => save(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {marked ? "Save" : "Mark for stock"}
          </button>
        </div>
      </div>
    </div>
  );
}

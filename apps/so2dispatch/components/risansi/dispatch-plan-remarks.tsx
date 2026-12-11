"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { setDispatchPlanRemarksAction } from "@/app/risansi/dispatch-plan/actions";
import { DISPATCH_PLAN_NOTE_MAX, DISPATCH_PLAN_REMARKS } from "@/lib/dispatch-plan-remarks";

/**
 * The Dispatch Plan's Remarks on a row: the reasons picked from the list and a
 * note. Central Visibility edits them (a small pop-up); everyone else reads them.
 */
export function DispatchPlanRemarks({
  orderId,
  remarks,
  note,
  by,
  canEdit,
}: {
  orderId: string;
  remarks: string[];
  note: string | null;
  by: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set(remarks));
  const [text, setText] = useState(note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !saving && box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !saving && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, saving]);

  function start() {
    setPicked(new Set(remarks));
    setText(note ?? "");
    setError(null);
    setOpen(true);
  }

  async function save() {
    setSaving(true);
    setError(null);
    const res = await setDispatchPlanRemarksAction(orderId, [...picked], text);
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    router.refresh();
  }

  const shown = remarks.length > 0 || !!note;
  return (
    <div ref={box} className="relative min-w-[12rem] max-w-[18rem] whitespace-normal">
      {shown ? (
        <div className="space-y-1">
          {remarks.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {remarks.map((r) => (
                <span key={r} className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30">
                  {r}
                </span>
              ))}
            </div>
          )}
          {note && <p className="text-xs text-foreground">{note}</p>}
          {by && <p className="text-[11px] text-muted">{by}</p>}
        </div>
      ) : (
        <span className="text-xs text-muted">—</span>
      )}
      {canEdit && (
        <button type="button" onClick={start} className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline">
          <Pencil className="h-3 w-3" />
          {shown ? "Edit" : "Add remarks"}
        </button>
      )}
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-72 rounded-xl border border-card-border bg-surface p-3 shadow-xl">
          <p className="mb-2 text-xs font-semibold text-foreground">Remarks</p>
          <div className="max-h-60 space-y-1 overflow-y-auto">
            {DISPATCH_PLAN_REMARKS.map((r) => (
              <label key={r} className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-xs text-foreground hover:bg-background">
                <input
                  type="checkbox"
                  checked={picked.has(r)}
                  disabled={saving}
                  onChange={() =>
                    setPicked((p) => {
                      const n = new Set(p);
                      if (n.has(r)) n.delete(r);
                      else n.add(r);
                      return n;
                    })
                  }
                  className="mt-0.5 h-3.5 w-3.5 accent-[#2F5496]"
                />
                {r}
              </label>
            ))}
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={DISPATCH_PLAN_NOTE_MAX}
            disabled={saving}
            rows={2}
            placeholder="Note (optional)"
            className="mt-2 w-full rounded-md border border-input-border bg-surface px-2 py-1 text-xs text-foreground"
          />
          {error && <p className="mt-1 text-[11px] text-rose-600">{error}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={saving} className="h-7 rounded-md border border-input-border px-2.5 text-xs text-foreground hover:bg-background disabled:opacity-50">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={saving} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

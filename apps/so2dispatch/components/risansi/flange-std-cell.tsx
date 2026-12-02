"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { updateOrderSectionAction } from "@/app/risansi/orders/actions";

/** A pump EC's Flange STD on Planning's row: shown, and Planning edits it in place. */
export function FlangeStdCell({ itemId, value, canEdit }: { itemId: string; value: string; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    const res = await updateOrderSectionAction(itemId, "order_planning", { flange_std: text.trim() });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setEditing(false);
    router.refresh();
  }

  if (!editing) {
    return (
      <span className="inline-flex items-center gap-1">
        <span className={value ? "text-foreground" : "text-muted"}>{value || "—"}</span>
        {canEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setText(value);
              setEditing(true);
            }}
            title="Set the flange standard"
            className="rounded p-0.5 text-muted hover:bg-background hover:text-foreground"
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
      <span className="inline-flex items-center gap-1">
        <input
          autoFocus
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setEditing(false);
          }}
          aria-label="Flange STD"
          className="h-7 w-28 rounded-md border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
        />
        <button type="button" onClick={save} disabled={saving} aria-label="Save" className="rounded p-1 text-primary hover:bg-primary/10 disabled:opacity-50">
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        </button>
        <button type="button" onClick={() => setEditing(false)} disabled={saving} aria-label="Cancel" className="rounded p-1 text-muted hover:bg-background">
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
      {error && <span className="text-[11px] text-rose-600">{error}</span>}
    </span>
  );
}

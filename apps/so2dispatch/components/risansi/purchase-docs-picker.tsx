"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, X } from "lucide-react";
import { purchaseDocChoicesAction, setEcPurchaseDocsAction } from "@/app/risansi/orders/purchase-docs-actions";
import { purchaseDocsOf } from "@/lib/purchase-docs";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? "" : String(v));

/** An EC's purchase documents in a line: which, No, or not set. */
export function PurchaseDocsValue({ ec }: { ec: Row }) {
  const docs = purchaseDocsOf(ec);
  if (docs.length) return <span className="text-xs font-semibold text-foreground">{docs.join(", ")}</span>;
  return <span className="text-xs text-muted">{str(ec.purchase_docs_required) === "No" ? "Not required" : "Not set"}</span>;
}

/** The pencil that opens an EC's purchase documents to set. */
export function PurchaseDocsEditButton({ ec, label }: { ec: Row; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title="Set the purchase documents"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-background hover:text-foreground"
      >
        <Pencil className="h-3 w-3" />
      </button>
      {open && <PurchaseDocsPicker ec={ec} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Set an EC's purchase documents: needed or not, and which. */
export function PurchaseDocsPicker({ ec, label, onClose }: { ec: Row; label: string; onClose: () => void }) {
  const router = useRouter();
  const [required, setRequired] = useState(str(ec.purchase_docs_required));
  const [docs, setDocs] = useState<string[]>(purchaseDocsOf({ purchase_docs_required: "Yes", purchase_docs: ec.purchase_docs }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The choices: two for each of the EC's BOI items (read when the picker opens).
  const [options, setOptions] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    purchaseDocChoicesAction(str(ec.id)).then((r) => {
      if (!live) return;
      if (r.ok) setOptions(r.options);
      else {
        setOptions([]);
        setError(r.error);
      }
    });
    return () => {
      live = false;
    };
  }, [ec.id]);
  async function save() {
    setSaving(true);
    setError(null);
    const res = await setEcPurchaseDocsAction(str(ec.id), required, docs);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }
  const pill = (on: boolean) =>
    `rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-input-border text-muted hover:bg-background"}`;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Purchase documents"
      className="fixed inset-0 z-[60] flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={(e) => {
        e.stopPropagation();
        if (!saving) onClose();
      }}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Purchase documents</h2>
            <p className="text-xs text-muted">{label}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Purchase Docs Required</p>
        <div className="mb-4 flex gap-2">
          {["Yes", "No"].map((o) => (
            <button key={o} type="button" onClick={() => setRequired(o)} className={pill(required === o)}>
              {o}
            </button>
          ))}
        </div>
        {required === "Yes" && (
          <>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Documents for this EC&apos;s BOI items (each kept in its own versions by Drawing)</p>
            {options === null && (
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading its BOI items…
              </p>
            )}
            {options?.length === 0 && <p className="text-xs text-amber-700">This EC has no BOI items yet: add them on its EC form first.</p>}
            <div className="flex flex-wrap gap-2">
              {(options ?? []).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDocs((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]))}
                  className={pill(docs.includes(d))}
                >
                  {d}
                </button>
              ))}
            </div>
          </>
        )}
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="inline-flex h-10 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground hover:bg-background">
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The SO's pump ECs and the purchase documents each needs, for Central
 * Visibility to set EC by EC (where the SO's documents required are).
 */
export function EcPurchaseDocsPanel({ items, canEdit }: { items: Row[]; canEdit: boolean }) {
  const pumps = items.filter((i) => ["Pump", "ROLB"].includes(str(i.item_type)));
  if (pumps.length === 0) return null;
  return (
    <section className="rounded-xl border border-card-border bg-surface p-4">
      <h3 className="text-sm font-semibold text-foreground">Purchase Docs (per EC)</h3>
      <p className="mb-3 text-xs text-muted">The documents each EC needs sent to the client for approval. Drawing keeps each in its own versions.</p>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-card-border">
          {pumps.map((ec) => (
            <tr key={str(ec.id)}>
              <td className="py-1.5 pr-3 whitespace-nowrap font-medium text-foreground">{str(ec.ec_no) || "EC"}</td>
              <td className="py-1.5 pr-3 text-xs text-muted">{str(ec.internal_model) || str(ec.model_no)}</td>
              <td className="py-1.5 pr-2">
                <PurchaseDocsValue ec={ec} />
              </td>
              <td className="py-1.5 text-right">{canEdit && <PurchaseDocsEditButton ec={ec} label={`EC ${str(ec.ec_no) || "—"}`} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

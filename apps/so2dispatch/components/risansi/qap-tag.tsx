"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ExternalLink, Link2, Loader2, X } from "lucide-react";
import { listQapLinksAction, saveQapLinksAction } from "@/app/risansi/orders/qap-actions";
import { QAP_KINDS, QAP_KIND_LABEL, qapMissing } from "@/lib/qap";
import { isWebLink, splitLinks } from "@/lib/doc-links";
import type { QapLink } from "@/lib/qap-links";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * A QAP SO's red tag: its two documents (client-approved QAP, technical
 * datasheet) as SharePoint links in a pop-up — Central gives them; until
 * both are in, the tag says how many are.
 */
export function QapTag({ orderId, soLabel, kinds, canEdit }: { orderId: string; soLabel: string; kinds: unknown; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const missing = qapMissing(kinds);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={missing.length ? `QAP SO — pending with Central: ${missing.map((k) => QAP_KIND_LABEL[k]).join(", ")}` : "QAP SO — its QAP and technical datasheet"}
        className="mt-1 inline-flex w-fit items-center gap-1 rounded-md bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white hover:bg-rose-700"
      >
        QAP
        {missing.length > 0 && (
          <span className="rounded bg-white/25 px-1 text-[10px] font-semibold">
            {QAP_KINDS.length - missing.length}/{QAP_KINDS.length} docs
          </span>
        )}
      </button>
      {open && <QapLinksModal orderId={orderId} soLabel={soLabel} canEdit={canEdit} onClose={() => setOpen(false)} />}
    </>
  );
}

const input =
  "w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:bg-background disabled:text-muted";

function QapLinksModal({ orderId, soLabel, canEdit, onClose }: { orderId: string; soLabel: string; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const [saved, setSaved] = useState<QapLink[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listQapLinksAction(orderId).then((rows) => {
      setSaved(rows);
      setDraft(Object.fromEntries(rows.map((r) => [r.kind, r.link])));
    });
  }, [orderId]);

  const dirty = !!saved && saved.some((r) => (draft[r.kind] ?? "") !== r.link);

  async function save() {
    setSaving(true);
    setError(null);
    const res = await saveQapLinksAction(orderId, draft);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="QAP documents" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">QAP documents · {soLabel}</h2>
            <p className="text-xs text-muted">
              {canEdit ? "Give the client-approved QAP and the technical datasheet as SharePoint links; Quality reads them." : "Given by Central Visibility."}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        {saved === null ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : (
          <div className="space-y-3">
            {saved.map((r) => {
              const opens = splitLinks(r.link).filter(isWebLink);
              return (
                <section key={r.kind} className={`rounded-xl border p-4 ${opens.length ? "border-emerald-200 bg-emerald-50/30" : "border-rose-200 bg-rose-50/30"}`}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <Link2 className="h-4 w-4 text-primary" />
                      {QAP_KIND_LABEL[r.kind]}
                    </p>
                    {opens.length > 0 ? (
                      <span className="flex flex-wrap justify-end gap-x-3 gap-y-1">
                        {opens.map((href, k) => (
                          <a key={k} href={href} target="_blank" rel="noopener noreferrer" title={href} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                            {opens.length > 1 ? `Link ${k + 1}` : "Open"} <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ))}
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-rose-700">Pending with Central</span>
                    )}
                  </div>
                  {canEdit && (
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">SharePoint Links, one on each line</span>
                      <textarea
                        value={draft[r.kind] ?? ""}
                        rows={2}
                        onChange={(e) => setDraft((d) => ({ ...d, [r.kind]: e.target.value }))}
                        placeholder="https://…sharepoint.com/…"
                        className={input}
                      />
                    </label>
                  )}
                  {r.updated_at && (
                    <p className="mt-1 text-[11px] text-muted">
                      Given {formatDate(r.updated_at)}
                      {r.updated_by ? ` · ${r.updated_by}` : ""}
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {canEdit && saved !== null && (
          <div className="mt-4 flex items-center justify-end gap-3">
            {error && <span className="text-sm text-rose-600">{error}</span>}
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

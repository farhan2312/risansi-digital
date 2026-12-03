"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Download, FileText, Loader2, Trash2, Upload, X } from "lucide-react";
import { deleteQapFileAction, listQapFilesAction, uploadQapFilesAction } from "@/app/risansi/orders/qap-actions";
import { QAP_KINDS, QAP_KIND_LABEL, qapMissing, type QapKind } from "@/lib/qap";
import type { QapFileMeta } from "@/lib/qap-files";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * A QAP SO's red tag: its two files (client-approved QAP, technical
 * datasheet) in a pop-up — Central uploads them; until both are in, the tag
 * says how many are pending.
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
            {QAP_KINDS.length - missing.length}/{QAP_KINDS.length} files
          </span>
        )}
      </button>
      {open && <QapFilesModal orderId={orderId} soLabel={soLabel} canEdit={canEdit} onClose={() => setOpen(false)} />}
    </>
  );
}

function QapFilesModal({ orderId, soLabel, canEdit, onClose }: { orderId: string; soLabel: string; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const [files, setFiles] = useState<QapFileMeta[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  async function reload() {
    setFiles(await listQapFilesAction(orderId));
  }
  useEffect(() => {
    listQapFilesAction(orderId).then(setFiles);
  }, [orderId]);

  async function upload(kind: QapKind, list: FileList | null) {
    if (!list || list.length === 0) return;
    const fd = new FormData();
    for (const f of Array.from(list)) fd.append("files", f);
    setBusy(kind);
    setError(null);
    const res = await uploadQapFilesAction(orderId, kind, fd);
    setBusy(null);
    if (!res.ok) setError(res.error);
    await reload();
    router.refresh();
  }

  async function remove(f: QapFileMeta) {
    if (!window.confirm(`Remove "${f.file_name}"?`)) return;
    setBusy(f.id);
    setError(null);
    const res = await deleteQapFileAction(f.id);
    setBusy(null);
    if (!res.ok) setError(res.error);
    await reload();
    router.refresh();
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="QAP files" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">QAP files · {soLabel}</h2>
            <p className="text-xs text-muted">
              {canEdit ? "Upload the client-approved QAP and the technical datasheet; Quality reads them." : "Uploaded by Central Visibility."}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        {files === null ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : (
          <div className="space-y-3">
            {QAP_KINDS.map((kind) => {
              const mine = files.filter((f) => f.kind === kind);
              return (
                <section key={kind} className={`rounded-xl border p-4 ${mine.length ? "border-emerald-200 bg-emerald-50/30" : "border-rose-200 bg-rose-50/30"}`}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <FileText className="h-4 w-4 text-primary" />
                      {QAP_KIND_LABEL[kind]}
                    </p>
                    {mine.length ? (
                      <span className="text-xs font-semibold text-emerald-700">In</span>
                    ) : (
                      <span className="text-xs font-semibold text-rose-700">Pending with Central</span>
                    )}
                  </div>
                  {mine.length > 0 && (
                    <ul className="mb-2 space-y-1">
                      {mine.map((f) => (
                        <li key={f.id} className="flex items-center justify-between gap-2 text-sm">
                          <a href={`/api/orders/qap-files/${f.id}`} className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary hover:underline">
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{f.file_name}</span>
                          </a>
                          <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
                            {formatDate(f.uploaded_at)}
                            {f.uploaded_by ? ` · ${f.uploaded_by}` : ""}
                            {canEdit && (
                              <button type="button" onClick={() => remove(f)} disabled={busy !== null} aria-label="Remove" className="rounded p-1 hover:bg-background hover:text-rose-600 disabled:opacity-50">
                                {busy === f.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                              </button>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {canEdit && (
                    <>
                      <input
                        ref={(el) => {
                          inputs.current[kind] = el;
                        }}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          upload(kind, e.target.files);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => inputs.current[kind]?.click()}
                        disabled={busy !== null}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
                      >
                        {busy === kind ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        Upload
                      </button>
                    </>
                  )}
                </section>
              );
            })}
          </div>
        )}
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
      </div>
    </div>,
    document.body
  );
}

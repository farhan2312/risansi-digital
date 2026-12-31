"use client";

// The EC import pop-up on Order Making: pick the ERP's EC export, see every
// EC it makes (rows with the same EC No. as one: a Pump's quantity taken once, a Spare's added up),
// a pump's packing accessories (a row each), what it changes on an EC already
// in the portal, and what the check found;
// then import those that passed.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileUp, Loader2, MinusCircle, RefreshCw, X, XCircle } from "lucide-react";
import { importEcsAction, previewEcImportAction } from "@/app/risansi/orders/actions";
import type { EcImportPreview, ImportEc } from "@/lib/ec-import";

const STATUS: Record<ImportEc["status"], { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  ok: { label: "Ready", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300", Icon: CheckCircle2 },
  warn: { label: "Ready · fill later", cls: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300", Icon: AlertTriangle },
  update: { label: "Will update", cls: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300", Icon: RefreshCw },
  skip: { label: "No change", cls: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-white/10 dark:text-slate-300", Icon: MinusCircle },
  error: { label: "Error", cls: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-300", Icon: XCircle },
};

/** An EC the import can make or update: it passed the check. */
const importable = (e: ImportEc) => e.status === "ok" || e.status === "warn" || e.status === "update";
/** How a ticked EC is named to the import: its EC No. */
const keyOf = (e: ImportEc) => e.ecNo.trim().toUpperCase();

export function EcImportButton({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <FileUp className="h-4 w-4 text-primary" />
        Import ECs
      </button>
      {open && <EcImportModal onClose={() => setOpen(false)} />}
    </>
  );
}

function EcImportModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<EcImportPreview | null>(null);
  const [busy, setBusy] = useState<"read" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The ECs ticked to import (by EC No.): every one that passed, to begin with.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<{ created: number; updated: number; skipped: number; failed: { ecNo: string; error: string }[] } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const read = async (f: File) => {
    setFile(f);
    setPreview(null);
    setDone(null);
    setError(null);
    setBusy("read");
    const fd = new FormData();
    fd.set("file", f);
    const r = await previewEcImportAction(fd);
    setBusy(null);
    if (r.ok) {
      setPreview(r.preview);
      // A possible duplicate is left unticked: ticked only by hand.
      setPicked(new Set(r.preview.ecs.filter((e) => importable(e) && !e.duplicateOf).map(keyOf)));
    } else setError(r.error);
  };

  const passed = preview?.ecs.filter(importable) ?? [];
  const ready = passed.filter((e) => picked.has(keyOf(e)));
  // "Tick all" ticks every EC but a possible duplicate.
  const usual = passed.filter((e) => !e.duplicateOf);
  const allPicked = usual.length > 0 && usual.every((e) => picked.has(keyOf(e)));
  const toggle = (e: ImportEc) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(keyOf(e))) n.delete(keyOf(e));
      else n.add(keyOf(e));
      return n;
    });
  const toUpdate = ready.filter((e) => e.status === "update").length;
  const toAdd = ready.length - toUpdate;
  const count = (s: ImportEc["status"]) => preview?.ecs.filter((e) => e.status === s).length ?? 0;

  const run = async () => {
    if (!file || !ready.length) return;
    setBusy("import");
    setError(null);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("ecs", JSON.stringify(ready.map(keyOf)));
    const r = await importEcsAction(fd);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(r);
    router.refresh();
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Import ECs" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && onClose()}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#1F3864] to-[#2F5496] px-5 py-4 text-white">
          <div>
            <h2 className="text-lg font-semibold">Import ECs</h2>
            <p className="text-xs text-white/75">
              The ERP&apos;s EC export, as it comes. Each EC goes on its SO (already in the portal); rows with the same EC No. become one EC — a Pump EC&apos;s quantity taken once, a Spare EC&apos;s quantities added up; a Pump EC&apos;s packing accessories one a row (Item Code, Item Description, Qty, Remarks). An EC already in the portal shows what the sheet changes, made on import — also one on its SO under an EC No. written another way (EC/26/1564/40259 for EC/26/1/1564/40259), its EC No. corrected. A Fully dispatched SO takes no new EC; a possible duplicate (same model and quantity as an EC on its SO) is left unticked. Untick any EC not to import.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label="Close" className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-card-border px-5 py-3">
          <input
            ref={input}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void read(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={!!busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-background disabled:opacity-50"
          >
            {busy === "read" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4 text-primary" />}
            {file ? "Choose another file" : "Choose the Excel file"}
          </button>
          {file && <span className="truncate text-sm text-muted">{file.name}</span>}
          {preview && (
            <div className="ml-auto flex flex-wrap gap-1.5 text-xs">
              {(["ok", "warn", "update", "skip", "error"] as const).map((s) =>
                count(s) ? (
                  <span key={s} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ring-1 ring-inset ${STATUS[s].cls}`}>
                    {STATUS[s].label} {count(s)}
                  </span>
                ) : null
              )}
            </div>
          )}
        </div>

        <div className="min-h-[12rem] flex-1 overflow-auto px-5 py-3">
          {error && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
          {done ? (
            <div className="py-8 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
              <p className="mt-3 text-base font-semibold text-foreground">
                {done.created} EC{done.created === 1 ? "" : "s"} imported{done.updated ? `, ${done.updated} updated` : ""}
              </p>
              <p className="mt-1 text-sm text-muted">
                {done.skipped ? `${done.skipped} already in the portal, no change. ` : ""}
                {done.failed.length ? `${done.failed.length} could not be saved: ${done.failed.map((x) => `${x.ecNo} (${x.error})`).join(", ")}.` : ""}
              </p>
            </div>
          ) : !preview ? (
            <p className="py-10 text-center text-sm text-muted">
              {busy === "read" ? "Reading the file…" : "Choose the ERP's EC export (.xlsx). Nothing is saved until you import."}
            </p>
          ) : (
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide">
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label="Tick every EC that can be imported"
                      title={allPicked ? "Untick all" : "Tick all"}
                      checked={allPicked}
                      ref={(el) => {
                        if (el) el.indeterminate = ready.length > 0 && !allPicked;
                      }}
                      disabled={!passed.length || !!busy}
                      onChange={() => setPicked(allPicked ? new Set() : new Set([...picked, ...usual.map(keyOf)]))}
                      className="h-4 w-4 accent-[#2F5496]"
                    />
                  </th>
                  {["Status", "SO No.", "EC No.", "EC Date", "Type", "Model No.", "Qty", "Packing", "Rows", "Notes"].map((h) => (
                    <th key={h} className="px-3 py-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {preview.ecs.map((e, i) => {
                  const st = STATUS[e.status];
                  return (
                    <tr key={`${e.ecNo}-${i}`} className={`align-top ${importable(e) && !picked.has(keyOf(e)) ? "opacity-50" : ""}`}>
                      <td className="px-3 py-2">
                        {importable(e) && (
                          <input
                            type="checkbox"
                            aria-label={`Import ${e.ecNo}`}
                            checked={picked.has(keyOf(e))}
                            disabled={!!busy}
                            onChange={() => toggle(e)}
                            className="h-4 w-4 accent-[#2F5496]"
                          />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${st.cls}`}>
                          <st.Icon className="h-3 w-3" />
                          {st.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-foreground">{e.soNo || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-foreground">{e.ecNo || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted">{e.input.ec_date ?? "—"}</td>
                      <td className="px-3 py-2 text-muted">{e.input.item_type ?? "—"}</td>
                      <td className="px-3 py-2 text-foreground">{e.input.model_no ?? "—"}</td>
                      <td className="px-3 py-2 font-semibold tabular-nums text-foreground">{e.input.quantity ?? "—"}</td>
                      <td className="px-3 py-2 text-xs">
                        {e.packing.length ? (
                          <details>
                            <summary className="cursor-pointer whitespace-nowrap font-medium text-primary">
                              {e.packing.length} item{e.packing.length === 1 ? "" : "s"}
                            </summary>
                            <ul className="mt-1 min-w-[16rem] space-y-0.5 text-muted">
                              {e.packing.map((p, j) => (
                                <li key={j}>
                                  <span className="font-medium text-foreground">{p.item_code}</span> · {p.description} · {p.qty}
                                  {p.remarks ? ` · ${p.remarks}` : ""}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">{e.rows.length > 1 ? `${e.rows.length} rows (${e.rows.join(", ")})` : e.rows[0]}</td>
                      <td className="px-3 py-2 text-xs">
                        {e.changes?.map((c) => (
                          <p key={c.field} className="text-sky-700 dark:text-sky-300">
                            {c.label}: <span className="line-through opacity-70">{c.from || "blank"}</span> → <span className="font-semibold">{c.to || "blank"}</span>
                          </p>
                        ))}
                        {e.errors.map((x) => (
                          <p key={x} className="text-rose-700 dark:text-rose-300">{x}</p>
                        ))}
                        {e.warnings.map((x) => (
                          <p key={x} className="text-amber-700 dark:text-amber-300">{x}</p>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-card-border bg-background/60 px-5 py-3">
          <button type="button" onClick={onClose} disabled={!!busy} className="h-9 rounded-lg border border-input-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-background disabled:opacity-50">
            {done ? "Close" : "Cancel"}
          </button>
          {!done && (
            <button
              type="button"
              onClick={run}
              disabled={!ready.length || !!busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#1F3864] to-[#2F5496] px-4 text-sm font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-40"
            >
              {busy === "import" && <Loader2 className="h-4 w-4 animate-spin" />}
              {toUpdate
                ? `${toAdd ? `Import ${toAdd} new, ` : ""}${toAdd ? "update" : "Update"} ${toUpdate} EC${toUpdate === 1 ? "" : "s"}`
                : `Import ${ready.length} EC${ready.length === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

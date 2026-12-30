"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, Download, ExternalLink, FileText, Image as ImageIcon, Loader2, Pencil, Plus, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import {
  gadStandardOf,
  OTHER_PART_SECTION,
  partDrawingStatus,
  partListsFor,
  type PartDrawingTone,
  type PartListItem,
} from "@/lib/part-drawings";
import {
  addPartExtraAction,
  deletePartExtraAction,
  deletePumpPartAction,
  listPartExtrasAction,
  listPumpPartListsAction,
  updatePartExtraAction,
  updatePumpPartAction,
  savePartProgressAction,
  savePartSelectionAction,
  saveShortageAction,
  uploadPartFileAction,
  notifyPartFilesAddedAction,
  deletePartFileAction,
  markSharePointUpdatedAction,
} from "@/app/risansi/orders/part-drawing-actions";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const keyOf = (p: { section?: unknown; part_no?: unknown; part_name?: unknown }) =>
  [p.section, p.part_no, p.part_name].map((v) => str(v).trim().toLowerCase()).join("|");

const TONE: Record<PartDrawingTone, string> = {
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30",
  part: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30",
  pending: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30",
  awaited: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-white/10 dark:text-slate-300 dark:ring-white/15",
};

/** An EC's part drawings on the front: status and parts drawn of parts picked. */
export function PartDrawingCell({ required, parts, ecLink }: { required: unknown; parts: Row[]; ecLink?: unknown }) {
  const st = partDrawingStatus(required, parts, ecLink);
  if (!st) {
    return <span className="text-xs text-muted">{str(required).toLowerCase() === "no" ? "Not required" : "Not selected"}</span>;
  }
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONE[st.tone]}`}>
        {st.tone === "done" && <CheckCircle2 className="h-3 w-3" />}
        {st.label}
      </span>
      <span className="text-[11px] text-muted">
        {st.done}/{st.total} part{st.total === 1 ? "" : "s"}
      </span>
    </span>
  );
}

/** The EC's GAD on Drawing's front: Standard, Non Standard with its parts, or yet to be chosen. */
export function GadStandardCell({
  required,
  parts,
  canEdit,
  onOpen,
}: {
  required: unknown;
  parts: Row[];
  canEdit: boolean;
  onOpen: () => void;
}) {
  const st = gadStandardOf(required);
  if (!st) {
    return canEdit ? (
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex h-7 items-center whitespace-nowrap rounded-lg border border-input-border px-2 text-xs font-medium hover:bg-background"
      >
        Select
      </button>
    ) : (
      <span className="text-xs text-muted">Not selected</span>
    );
  }
  return (
    <button type="button" onClick={onOpen} title={canEdit ? "Change Standard or Non Standard" : "See the parts"} className="flex flex-col items-start gap-0.5 text-left">
      <span
        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
          st === "Standard" ? "bg-background text-foreground ring-card-border" : TONE.part
        }`}
      >
        {st}
      </span>
      {st === "Non Standard" && (
        <span className="text-[11px] text-muted">
          {parts.length} part{parts.length === 1 ? "" : "s"}
        </span>
      )}
    </button>
  );
}

function Shell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">{title}</h2>
            {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const input =
  "h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:bg-background disabled:text-muted";

/**
 * Drawing's pick for one EC: its GAD Standard or Non Standard and, when Non
 * Standard, the parts for drawing — ticked from the pump's parts list, or named
 * under Others. Planning's shortage uses the same list.
 */
export function PartPickerModal({
  itemId,
  label,
  pumpType,
  required,
  parts,
  canEdit,
  onClose,
  mode = "drawing",
  remarks,
}: {
  /** Shortage: the EC's remarks on it, one for the EC. */
  remarks?: unknown;
  /** Part drawings (Standard / Non Standard and the parts), or the parts the EC is short of. */
  mode?: "drawing" | "shortage";
  itemId: string;
  label: string;
  pumpType: unknown;
  required?: unknown;
  parts: Row[];
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  // Parts named under Others before: a list of their own, to tick like the rest.
  const [extras, setExtras] = useState<(PartListItem & { id: string })[]>([]);
  // The pump's lists (MMP / PCP) as kept in the database; the code's copy until read.
  const [pumpLists, setPumpLists] = useState<{ title: string; parts: (PartListItem & { id?: string })[] }[]>(() => partListsFor(pumpType));
  useEffect(() => {
    let live = true;
    listPumpPartListsAction(String(pumpType ?? ""))
      .then((r) => live && r.length > 0 && setPumpLists(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pumpType]);
  // The added part being corrected, and the one being taken off the list.
  const [editingExtra, setEditingExtra] = useState<{ id: string; part_no: string; part_name: string; pump: boolean } | null>(null);
  const [busyExtra, setBusyExtra] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listPartExtrasAction()
      .then((r) => live && setExtras(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const lists = [...pumpLists, ...(extras.length ? [{ title: "Others (added)", parts: extras }] : [])];
  const shortage = mode === "shortage";
  // A shortage is just its parts: there is no Yes / No to it.
  // Null until Drawing has chosen.
  const [yes, setYes] = useState<boolean | null>(shortage ? true : gadStandardOf(required) === null ? null : gadStandardOf(required) === "Non Standard");
  // Picked parts by key; the list's parts and any others already named.
  const [picked, setPicked] = useState<Map<string, PartListItem>>(
    () =>
      new Map(
        parts.map((p) => {
          const item = { section: str(p.section) || OTHER_PART_SECTION, part_no: str(p.part_no), part_name: str(p.part_name) };
          return [keyOf(item), item];
        })
      )
  );
  // Shortage: how many of each part are short, by the part's key.
  const [qtys, setQtys] = useState<Map<string, string>>(
    () =>
      new Map(
        parts.map((p) => [
          keyOf({ section: str(p.section) || OTHER_PART_SECTION, part_no: str(p.part_no), part_name: str(p.part_name) }),
          str(p.qty),
        ])
      )
  );
  const setQty = (k: string, v: string) => setQtys((m) => new Map(m).set(k, v));
  // Shortage: each part's MOC, by the part's key.
  const [mocs, setMocs] = useState<Map<string, string>>(
    () =>
      new Map(
        parts.map((p) => [
          keyOf({ section: str(p.section) || OTHER_PART_SECTION, part_no: str(p.part_no), part_name: str(p.part_name) }),
          str(p.moc),
        ])
      )
  );
  const setMoc = (k: string, v: string) => setMocs((m) => new Map(m).set(k, v));
  // Shortage: the EC's remarks, one for the EC.
  const [ecRemarks, setEcRemarks] = useState(str(remarks));
  const [find, setFind] = useState("");
  const [other, setOther] = useState({ part_no: "", part_name: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ro = !canEdit;

  const toggle = (p: PartListItem) =>
    setPicked((m) => {
      const next = new Map(m);
      const k = keyOf(p);
      if (next.has(k)) next.delete(k);
      else next.set(k, p);
      return next;
    });
  const listKeys = new Set(lists.flatMap((l) => l.parts.map(keyOf)));
  const others = [...picked.values()].filter((p) => !listKeys.has(keyOf(p)));
  const q = find.trim().toLowerCase();
  const matches = (p: PartListItem) => !q || p.part_name.toLowerCase().includes(q) || p.part_no.includes(q);

  const [adding, setAdding] = useState(false);
  const extraOf = (p: PartListItem & { id?: string }): (PartListItem & { id: string; pump: boolean }) | undefined => {
    const x = extras.find((e) => keyOf(e) === keyOf(p));
    if (x) return { ...x, pump: false };
    return p.id ? { ...p, id: p.id, pump: true } : undefined;
  };
  /** Correct an added part; ticked, it stays ticked under its new name. */
  async function saveExtra() {
    if (!editingExtra) return;
    const was = editingExtra.pump
      ? pumpLists.flatMap((l) => l.parts).find((x) => x.id === editingExtra.id)
      : extras.find((x) => x.id === editingExtra.id);
    setBusyExtra(editingExtra.id);
    setError(null);
    const input = { part_no: editingExtra.part_no, part_name: editingExtra.part_name };
    const res = editingExtra.pump ? await updatePumpPartAction(editingExtra.id, input) : await updatePartExtraAction(editingExtra.id, input);
    setBusyExtra(null);
    if (!res.ok) return setError(res.error);
    if (editingExtra.pump) {
      setPumpLists((ls) => ls.map((l) => ({ ...l, parts: l.parts.map((x) => (x.id === res.item.id ? res.item : x)) })));
    } else {
      setExtras((xs) => xs.map((x) => (x.id === res.item.id ? res.item : x)).sort((a, b) => a.part_name.localeCompare(b.part_name)));
    }
    if (was && picked.has(keyOf(was))) {
      setPicked((m) => {
        const next = new Map(m);
        next.delete(keyOf(was));
        next.set(keyOf(res.item), res.item);
        return next;
      });
      setQtys((m) => new Map(m).set(keyOf(res.item), m.get(keyOf(was)) ?? ""));
      setMocs((m) => new Map(m).set(keyOf(res.item), m.get(keyOf(was)) ?? ""));
    }
    setEditingExtra(null);
  }
  /** Take an added part off the list (an EC that has it keeps it). */
  async function removeExtra(x: PartListItem & { id: string; pump: boolean }) {
    if (!confirm(`Take "${x.part_name}" off the parts list? ECs that already have it keep it.`)) return;
    setBusyExtra(x.id);
    setError(null);
    const res = x.pump ? await deletePumpPartAction(x.id) : await deletePartExtraAction(x.id);
    setBusyExtra(null);
    if (!res.ok) return setError(res.error);
    if (x.pump) setPumpLists((ls) => ls.map((l) => ({ ...l, parts: l.parts.filter((e) => e.id !== x.id) })));
    else setExtras((xs) => xs.filter((e) => e.id !== x.id));
  }
  /** A part named here joins the list for next time, and is ticked now. */
  async function addOther() {
    const name = other.part_name.trim();
    if (!name || adding) return;
    setAdding(true);
    setError(null);
    const res = await addPartExtraAction({ part_no: other.part_no.trim(), part_name: name });
    setAdding(false);
    if (!res.ok) return setError(res.error);
    const item = res.item;
    setExtras((xs) => (xs.some((x) => keyOf(x) === keyOf(item)) ? xs : [...xs, item].sort((a, b) => a.part_name.localeCompare(b.part_name))));
    setPicked((m) => new Map(m).set(keyOf(item), item));
    setOther({ part_no: "", part_name: "" });
  }

  async function save() {
    setSaving(true);
    setError(null);
    const res = shortage
      ? await saveShortageAction(itemId, [...picked.values()].map((p) => ({ ...p, qty: qtys.get(keyOf(p)) ?? "", moc: mocs.get(keyOf(p)) ?? "" })), ecRemarks)
      : await savePartSelectionAction(itemId, yes ? "Yes" : "No", yes ? [...picked.values()] : []);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  return (
    <Shell title={`${shortage ? "Shortage" : "STD / Non STD"} · ${label}`} subtitle={lists.map((l) => l.title).join(" / ")} onClose={onClose}>
      {shortage ? (
        <p className="mb-4 text-sm text-muted">
          Tick the parts this EC is short of, how many of each and their MOC. <span className="font-medium text-foreground">{picked.size} short</span>
        </p>
      ) : null}
      {shortage ? (
        <label className="mb-4 block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Remarks (for this EC&apos;s shortage)</span>
          <textarea
            rows={2}
            maxLength={1000}
            disabled={ro}
            value={ecRemarks}
            onChange={(e) => setEcRemarks(e.target.value)}
            placeholder="e.g. Purchase · expected 5 Dec"
            className="w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
          />
        </label>
      ) : (
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Standard or Non Standard" className="inline-flex h-10 rounded-lg border border-input-border p-0.5">
          {(["Standard", "Non Standard"] as const).map((o) => (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={(o === "Non Standard") === yes}
              disabled={ro}
              onClick={() => setYes(o === "Non Standard")}
              className={`rounded-md px-4 text-sm font-semibold transition-colors ${
                (o === "Non Standard") === yes ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"
              }`}
            >
              {o}
            </button>
          ))}
        </div>
        {yes && <span className="text-sm text-muted">{picked.size} part{picked.size === 1 ? "" : "s"} for drawing</span>}
      </div>
      )}

      {yes && (
        <div className="space-y-4">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a part by name or number…" className={`${input} pl-9`} />
          </label>
          {lists.map((l) => {
            const sections = [...new Set(l.parts.map((p) => p.section))];
            return (
              <section key={l.title} className="rounded-xl border border-card-border p-4">
                {lists.length > 1 && <h3 className="mb-2 text-sm font-semibold text-foreground">{l.title}</h3>}
                {sections.map((sec) => {
                  const shown = l.parts.filter((p) => p.section === sec && matches(p));
                  if (shown.length === 0) return null;
                  return (
                    <div key={sec} className="mb-3 last:mb-0">
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{sec}</p>
                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        {shown.map((p) => {
                          const on = picked.has(keyOf(p));
                          const extra = extraOf(p);
                          // An added part being corrected: its number and name to change.
                          if (extra && editingExtra?.id === extra.id) {
                            return (
                              <div key={keyOf(p)} className="flex items-center gap-1.5 rounded-lg border border-primary/50 px-2 py-1">
                                <input
                                  value={editingExtra.part_no}
                                  onChange={(e) => setEditingExtra({ ...editingExtra, part_no: e.target.value })}
                                  placeholder="No."
                                  aria-label="Part No."
                                  className="h-7 w-16 rounded-md border border-input-border bg-surface px-2 text-xs"
                                />
                                <input
                                  value={editingExtra.part_name}
                                  onChange={(e) => setEditingExtra({ ...editingExtra, part_name: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      saveExtra();
                                    }
                                  }}
                                  aria-label="Part name"
                                  className="h-7 min-w-0 flex-1 rounded-md border border-input-border bg-surface px-2 text-sm"
                                />
                                <button type="button" onClick={saveExtra} disabled={busyExtra === extra.id} aria-label="Save part" className="text-emerald-700 hover:text-emerald-800">
                                  {busyExtra === extra.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                                </button>
                                <button type="button" onClick={() => setEditingExtra(null)} aria-label="Cancel" className="text-muted hover:text-foreground">
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            );
                          }
                          return (
                            <label
                              key={keyOf(p)}
                              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                                on ? "border-primary/50 bg-primary/5" : "border-transparent hover:bg-background"
                              }`}
                            >
                              <input type="checkbox" checked={on} disabled={ro} onChange={() => toggle(p)} className="h-4 w-4 accent-primary" />
                              <span className="w-12 shrink-0 text-xs tabular-nums text-muted">{p.part_no}</span>
                              <span className="min-w-0 flex-1 text-foreground">{p.part_name}</span>
                              {shortage && on && (
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  disabled={ro}
                                  value={qtys.get(keyOf(p)) ?? ""}
                                  onChange={(e) => setQty(keyOf(p), e.target.value)}
                                  placeholder="Qty"
                                  aria-label={`How many ${p.part_name} are short`}
                                  className="h-7 w-16 shrink-0 rounded-md border border-input-border bg-surface px-2 text-right text-sm tabular-nums focus:border-primary focus:outline-none"
                                />
                              )}
                              {shortage && on && (
                                <input
                                  type="text"
                                  maxLength={100}
                                  disabled={ro}
                                  value={mocs.get(keyOf(p)) ?? ""}
                                  onChange={(e) => setMoc(keyOf(p), e.target.value)}
                                  placeholder="MOC"
                                  aria-label={`MOC of ${p.part_name}`}
                                  className="h-7 w-28 shrink-0 rounded-md border border-input-border bg-surface px-2 text-sm focus:border-primary focus:outline-none"
                                />
                              )}

                              {/* An added part: correct it, or take it off the list. */}
                              {extra && !ro && (
                                <span className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setEditingExtra({ id: extra.id, part_no: extra.part_no, part_name: extra.part_name, pump: extra.pump });
                                    }}
                                    aria-label={`Edit ${extra.part_name}`}
                                    className="rounded p-0.5 text-muted hover:text-foreground"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      removeExtra(extra);
                                    }}
                                    disabled={busyExtra === extra.id}
                                    aria-label={`Delete ${extra.part_name}`}
                                    className="rounded p-0.5 text-muted hover:text-rose-600"
                                  >
                                    {busyExtra === extra.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                                  </button>
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </section>
            );
          })}

          <section className="rounded-xl border border-card-border p-4">
            <h3 className="mb-2 text-sm font-semibold text-foreground">Others</h3>
            {others.length > 0 && (
              <ul className="mb-3 flex flex-wrap gap-2">
                {others.map((p) => (
                  <li key={keyOf(p)} className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/5 px-2.5 py-1 text-sm">
                    {p.part_no && <span className="text-xs text-muted">{p.part_no}</span>}
                    {p.part_name}
                    {shortage && (
                      <input
                        type="number"
                        min={1}
                        step={1}
                        disabled={ro}
                        value={qtys.get(keyOf(p)) ?? ""}
                        onChange={(e) => setQty(keyOf(p), e.target.value)}
                        placeholder="Qty"
                        aria-label={`How many ${p.part_name} are short`}
                        className="h-6 w-14 rounded-md border border-input-border bg-surface px-1.5 text-right text-xs tabular-nums focus:border-primary focus:outline-none"
                      />
                    )}
                    {shortage && (
                      <input
                        type="text"
                        maxLength={100}
                        disabled={ro}
                        value={mocs.get(keyOf(p)) ?? ""}
                        onChange={(e) => setMoc(keyOf(p), e.target.value)}
                        placeholder="MOC"
                        aria-label={`MOC of ${p.part_name}`}
                        className="h-6 w-24 rounded-md border border-input-border bg-surface px-1.5 text-xs focus:border-primary focus:outline-none"
                      />
                    )}

                    {!ro && (
                      <button type="button" onClick={() => toggle(p)} aria-label={`Remove ${p.part_name}`} className="text-muted hover:text-rose-600">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!ro && (
              <div className="flex flex-wrap gap-2">
                <input value={other.part_no} onChange={(e) => setOther((o) => ({ ...o, part_no: e.target.value }))} placeholder="Part No." className={`${input} w-28`} />
                <input
                  value={other.part_name}
                  onChange={(e) => setOther((o) => ({ ...o, part_name: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addOther();
                    }
                  }}
                  placeholder="Part name"
                  className={`${input} min-w-[12rem] flex-1`}
                />
                <button
                  type="button"
                  onClick={addOther}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-dashed border-primary/50 px-3 text-sm font-semibold text-primary hover:bg-primary/10"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {canEdit && (
        <div className="mt-4 flex items-center justify-end gap-3">
          {error && <span className="text-sm text-rose-600">{error}</span>}
          <button
            type="button"
            onClick={save}
            disabled={saving || yes === null}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </button>
        </div>
      )}
    </Shell>
  );
}

/** Drawing's side: each part picked, ticked complete with its date. */
export function PartProgress({ itemId, parts, canEdit }: { itemId: string; parts: Row[]; canEdit: boolean }) {
  const router = useRouter();
  const initial = () =>
    parts.map((p) => ({
      id: str(p.id),
      completed: str(p.completed).toLowerCase() === "yes" ? "Yes" : "",
      completed_date: str(p.completed_date).slice(0, 10),
      doc_link: str(p.doc_link),
      remarks: str(p.remarks),
    }));
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial());
  const ro = !canEdit;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setSaved(false);
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const live = partDrawingStatus("Yes", rows);

  async function save() {
    setSaving(true);
    setError(null);
    const res = await savePartProgressAction(itemId, rows);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  if (parts.length === 0) {
    return <p className="rounded-xl border border-dashed border-card-border px-4 py-8 text-center text-sm text-muted">No parts picked yet.</p>;
  }
  return (
    <div className="space-y-3">
      {live && (
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONE[live.tone]}`}>{live.label}</span>
          <span className="text-xs text-muted">
            {live.done}/{live.total} parts drawn
          </span>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-card-border">
        <table className="w-full text-sm">
          <thead className="bg-background/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Part No.</th>
              <th className="px-3 py-2">Part</th>
              <th className="px-3 py-2">Complete</th>
              <th className="px-3 py-2">Completed Date</th>
              <th className="px-3 py-2">Files</th>
              <th className="px-3 py-2">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-card-border">
            {parts.map((p, i) => {
              const r = rows[i];
              const done = r.completed === "Yes";
              return (
                <tr key={r.id} className={done ? "bg-emerald-50/40 dark:bg-emerald-500/10" : ""}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted">{str(p.part_no) || "—"}</td>
                  <td className="px-3 py-2">
                    <span className="font-medium text-foreground">{str(p.part_name)}</span>
                    <span className="block text-[11px] text-muted">{str(p.section)}</span>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={done}
                      disabled={ro}
                      onChange={(e) =>
                        set(i, e.target.checked ? { completed: "Yes", completed_date: r.completed_date || today() } : { completed: "", completed_date: "" })
                      }
                      aria-label={`${str(p.part_name)} complete`}
                      className="h-4 w-4 accent-primary"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input type="date" value={r.completed_date} disabled={ro || !done} onChange={(e) => set(i, { completed_date: e.target.value })} className={`${input} h-9 w-40`} />
                  </td>
                  <td className="min-w-[17rem] px-3 py-2">
                    {/* An older part's SharePoint link: kept, or removed (on Save). No new link is added: parts get files. */}
                    {str(p.doc_link).trim() &&
                      (r.doc_link.trim() ? (
                        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <a href={r.doc_link.trim()} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                            <ExternalLink className="h-3.5 w-3.5" />
                            SharePoint
                          </a>
                          {!ro && (
                            <button type="button" onClick={() => set(i, { doc_link: "" })} className="text-[11px] text-muted hover:text-rose-600 hover:underline">
                              Remove link
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="mb-1.5 text-[11px] text-rose-600">
                          SharePoint link removed on Save ·{" "}
                          <button type="button" onClick={() => set(i, { doc_link: str(p.doc_link).trim() })} className="font-semibold hover:underline">
                            Undo
                          </button>
                        </div>
                      ))}
                    <PartFiles itemId={itemId} part={p} canEdit={!ro} hasLink={!!str(p.doc_link).trim()} />
                    {/* Every link it had before, newest first. */}
                    {(() => {
                      const prev = (Array.isArray(p.doc_link_history) ? (p.doc_link_history as Row[]) : []).slice().reverse();
                      return prev.length ? (
                        <ul className="mt-1 space-y-0.5 text-[11px] text-muted">
                          {prev.map((h, n) => (
                            <li key={n} className="flex flex-wrap items-baseline gap-x-1">
                              <span>Previous:</span>
                              <a href={str(h.link)} target="_blank" rel="noopener noreferrer" className="max-w-[16rem] truncate text-primary/80 line-through hover:underline dark:text-sky-300">
                                {str(h.link)}
                              </a>
                              <span>
                                · until {str(h.until).slice(0, 10)}
                                {str(h.by) ? ` · ${str(h.by)}` : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null;
                    })()}
                  </td>
                  <td className="px-3 py-2">
                    <input value={r.remarks} disabled={ro} onChange={(e) => set(i, { remarks: e.target.value })} className={`${input} h-9 min-w-[12rem]`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex items-center justify-end gap-3">
          {error && <span className="text-sm text-rose-600">{error}</span>}
          {saved && !dirty && <span className="text-sm text-emerald-700">Saved</span>}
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
  );
}

/** The most a part drawing file may weigh (the server says the same). */
const MAX_PART_FILE = 2 * 1024 * 1024;

/** A PDF or an image: what a part drawing file may be (the server checks its bytes too). */
const PART_FILE_NAME = /\.(pdf|jpe?g|png|webp)$/i;
const IMAGE_NAME = /\.(jpe?g|png|webp)$/i;

/**
 * A photo over 2 MB, made smaller in the browser: a JPEG no wider or taller
 * than 2400 px (less if it must be), on white. Null if it cannot be.
 */
async function shrinkImage(f: File): Promise<File | null> {
  const bmp = await createImageBitmap(f).catch(() => null);
  if (!bmp) return null;
  for (const max of [2400, 1800, 1400]) {
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (blob && blob.size <= MAX_PART_FILE) return new File([blob], f.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  }
  return null;
}

/** "30 Dec 2026", in India, the same on the server and in the browser. */
function istDate(iso: unknown): string {
  const t = new Date(str(iso)).getTime();
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 5.5 * 3600 * 1000);
  return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const kb = (n: unknown) => {
  const b = Number(n) || 0;
  return b >= 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
};

/**
 * One part's files, PDFs and images: open or download each; Drawing uploads
 * more (2 MB each; a bigger photo is made smaller first) and deletes. Planning hears of both. A part that keeps its SharePoint
 * link also gets "Updated in SharePoint", for files changed behind the link.
 */
function PartFiles({ itemId, part, canEdit, hasLink }: { itemId: string; part: Row; canEdit: boolean; hasLink: boolean }) {
  const router = useRouter();
  const files = Array.isArray(part.files) ? (part.files as Row[]) : [];
  const removed = Array.isArray(part.removed_files) ? (part.removed_files as Row[]) : [];
  const updates = Array.isArray(part.link_updates) ? (part.link_updates as Row[]) : [];
  const partId = str(part.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [mounted] = useState(() => Date.now());
  const fresh = (iso: unknown) => mounted - new Date(str(iso)).getTime() < 3 * 24 * 3600 * 1000;

  async function upload(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (picked.length === 0) return;
    setBusy("upload");
    setError(null);
    const ids: string[] = [];
    const errs: string[] = [];
    for (const chosen of picked) {
      let f = chosen;
      if (!PART_FILE_NAME.test(f.name)) {
        errs.push(`${f.name}: only a PDF or an image (JPG, PNG, WebP).`);
        continue;
      }
      if (f.size > MAX_PART_FILE) {
        const small = IMAGE_NAME.test(f.name) ? await shrinkImage(f) : null;
        if (!small) {
          errs.push(`${f.name} is over 2 MB.`);
          continue;
        }
        f = small;
      }
      const fd = new FormData();
      fd.append("file", f);
      const res = await uploadPartFileAction(partId, fd);
      if (res.ok) ids.push(res.id);
      else errs.push(res.error);
    }
    if (ids.length) {
      const told = await notifyPartFilesAddedAction(itemId, ids);
      if (!told.ok) errs.push(told.error);
    }
    setBusy(null);
    setError(errs.length ? errs.join(" ") : null);
    if (ids.length) router.refresh();
  }

  async function remove(f: Row) {
    if (!window.confirm(`Delete ${str(f.file_name)}? Planning and Central will be told.`)) return;
    setBusy(str(f.id));
    setError(null);
    const res = await deletePartFileAction(str(f.id));
    setBusy(null);
    if (!res.ok) setError(res.error);
    else router.refresh();
  }

  async function saveNote() {
    const text = (note ?? "").trim();
    if (!text) {
      setError("Write what changed.");
      return;
    }
    setBusy("note");
    setError(null);
    const res = await markSharePointUpdatedAction(partId, text);
    setBusy(null);
    if (!res.ok) setError(res.error);
    else {
      setNote(null);
      router.refresh();
    }
  }

  return (
    <div className="space-y-1.5">
      {files.length > 0 ? (
        <ul className="space-y-1">
          {files.map((f) => {
            const href = `/api/orders/part-drawing-files/${str(f.id)}`;
            return (
              <li key={str(f.id)} className="flex items-start gap-1.5">
                {str(f.mime_type).startsWith("image/") ? (
                  <ImageIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-300" />
                ) : (
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-300" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="max-w-[14rem] truncate font-medium text-foreground" title={str(f.file_name)}>
                      {str(f.file_name)}
                    </span>
                    {fresh(f.uploaded_at) && (
                      <span className="rounded-full bg-indigo-50 px-1.5 py-px text-[10px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-500/30">
                        New
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                    <span>
                      {kb(f.file_size)} · {istDate(f.uploaded_at)}
                      {str(f.uploaded_by_name) ? ` · ${str(f.uploaded_by_name)}` : ""}
                    </span>
                    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline">
                      <ExternalLink className="h-3 w-3" />
                      Open
                    </a>
                    <a href={`${href}?download=1`} download={str(f.file_name)} className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline">
                      <Download className="h-3 w-3" />
                      Download
                    </a>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => remove(f)}
                        disabled={busy !== null}
                        title="Delete this file"
                        className="inline-flex items-center gap-0.5 text-muted hover:text-rose-600 disabled:opacity-50"
                      >
                        {busy === str(f.id) ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        !hasLink && <span className="text-xs text-muted">No files yet</span>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-card-border px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-background ${busy ? "pointer-events-none opacity-50" : ""}`}
          >
            {busy === "upload" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
            {busy === "upload" ? "Uploading…" : "Upload files"}
            <input
              type="file"
              accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              multiple
              className="sr-only"
              onChange={(e) => {
                void upload(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
          <span className="text-[10px] text-muted">PDF or image, up to 2 MB each</span>
          {hasLink && note === null && (
            <button
              type="button"
              onClick={() => setNote("")}
              className="inline-flex items-center gap-1 rounded-md border border-card-border px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-background"
            >
              <RefreshCw className="h-3 w-3" />
              Updated in SharePoint
            </button>
          )}
        </div>
      )}
      {note !== null && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setError(null);
            }}
            placeholder="What changed in SharePoint?"
            maxLength={500}
            className={`${input} h-8 min-w-[13rem] flex-1 text-xs`}
          />
          <button
            type="button"
            onClick={saveNote}
            disabled={busy !== null}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {busy === "note" && <Loader2 className="h-3 w-3 animate-spin" />}
            Save & notify
          </button>
          <button type="button" onClick={() => setNote(null)} className="text-[11px] text-muted hover:underline">
            Cancel
          </button>
        </div>
      )}
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
      {/* What changed behind the SharePoint link, newest first. */}
      {updates.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-muted">
          {updates
            .slice()
            .reverse()
            .map((u, n) => (
              <li key={n}>
                Updated in SharePoint · {istDate(u.at)}
                {str(u.by) ? ` · ${str(u.by)}` : ""} — {str(u.remark)}
              </li>
            ))}
        </ul>
      )}
      {/* Files deleted: their names stay. */}
      {removed.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-muted">
          {removed
            .slice()
            .reverse()
            .map((f, n) => (
              <li key={n}>
                Deleted: <span className="line-through">{str(f.file_name)}</span> · {istDate(f.deleted_at)}
                {str(f.deleted_by_name) ? ` · ${str(f.deleted_by_name)}` : ""}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

/** Another department's look at an EC's part drawings: each part and how far it is, read-only. */
export function PartDrawingView({ itemId, label, parts, onClose }: { itemId: string; label: string; parts: Row[]; onClose: () => void }) {
  return (
    <Shell title={`Part drawing · ${label}`} onClose={onClose}>
      <PartProgress itemId={itemId} parts={parts} canEdit={false} />
    </Shell>
  );
}

/** The parts an EC is short of, on the front: none, or how many and which. */
export function ShortageCell({ parts }: { parts: Row[] }) {
  if (parts.length === 0) return <span className="text-xs text-muted">None</span>;
  const names = parts.map((p) => `${str(p.part_name)}${str(p.qty) ? ` ×${str(p.qty)}` : ""}${str(p.moc) ? ` (${str(p.moc)})` : ""}`);
  return (
    <span title={names.join(", ")} className="flex flex-col items-start gap-0.5">
      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30">
        {parts.length} short
      </span>
      <span className="max-w-[12rem] truncate text-[11px] text-muted">
        {names.slice(0, 2).join(", ")}
        {names.length > 2 ? ` +${names.length - 2}` : ""}
      </span>
    </span>
  );
}

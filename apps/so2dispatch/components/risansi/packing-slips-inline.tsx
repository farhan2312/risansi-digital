"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  addOrderChildAction,
  deleteOrderChildAction,
  updateOrderChildAction,
} from "@/app/risansi/orders/actions";
import { addSlipPicturesAction } from "@/app/risansi/orders/picture-actions";
import { normaliseDocLink } from "@/lib/drawing-docs";
import { PACKING_SLIP_FIELDS, dependsOnSatisfied, type OrderField } from "@/lib/order-schema";
import { LOT_NOS_FIELD, lotNosLabel, parseLotNos } from "@/lib/ready-lots";
import { SlipPictures, type PictureLink } from "./slip-pictures";

type Row = Record<string, unknown>;

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

function day(v: unknown): string {
  const s = str(v).slice(0, 10);
  if (!s) return "";
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * Assembly & Packing's packing slips, on the queue row itself: one line per
 * slip — No., date and the order's pictures — with Edit and Delete, and "+ Packing slip" below.
 * With Packing Details Required, the rest of a slip (box, weights, qty…) opens
 * in a pop-up from the eye icon. Add and Edit open the same pop-up to fill in.
 */
export function PackingSlipsInline({
  orderId,
  soLabel,
  slips,
  context,
  gateOk,
  canEdit,
  canEditCentral,
  lotCount = 0,
  packedLots = [],
  lotPacking,
}: {
  orderId: string;
  soLabel: string;
  slips: Row[];
  /** How many readiness lots the SO's ECs have at most (Lot 1…N); 0 for no lots. */
  lotCount?: number;
  /** Lot numbers with something packed. */
  packedLots?: number[];
  /** A pump SO: each lot's packing status (by lot number), shown beside its tick. */
  lotPacking?: Record<string, string>;
  // The SO's market type and Packing Details Required: which fields apply.
  context: Row;
  // Packing slips need a Market Type on the SO first.
  gateOk: boolean;
  canEdit: boolean;
  canEditCentral: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ slip: Row | null; view?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fields = PACKING_SLIP_FIELDS.filter((f) =>
    dependsOnSatisfied(f, (col) => str(context[col]))
  );
  // Fields beyond Slip No. and date: shown in the pop-up, not the list.
  const details = fields.length > 2;

  if (!gateOk) {
    return <span className="text-xs text-muted">Set Market Type to record packing slips.</span>;
  }

  async function remove(slip: Row) {
    const pictures = ((slip.picture_links as PictureLink[] | undefined) ?? []).length;
    if (!confirm(`Delete packing slip ${str(slip.packing_slip_no) || "(blank)"}?${pictures ? ` Its ${pictures === 1 ? "picture goes" : "pictures go"} too.` : ""}`)) return;
    setBusy(str(slip.id));
    setError(null);
    const res = await deleteOrderChildAction(str(slip.id), "order_packing_slips", orderId);
    setBusy(null);
    if (!res.ok) setError(res.error);
    else router.refresh();
  }

  return (
    <div className="w-[24.5rem]">
      {slips.length === 0 ? (
        <p className="text-xs text-muted">No packing slip yet</p>
      ) : (
        <table className="w-full table-fixed text-xs">
          <colgroup>
            <col />
            <col className="w-[6.5rem]" />
            <col className="w-[6.5rem]" />
            <col className="w-[4.5rem]" />
          </colgroup>
          <thead>
            <tr className="text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              <th className="pb-1 pl-1.5 pr-1.5">Slip No.</th>
              <th className="pb-1 pr-1.5">Date</th>
              <th className="pb-1 pr-1.5 whitespace-nowrap">Pictures</th>
              <th className="pb-1" />
            </tr>
          </thead>
          <tbody className="[&>tr:nth-child(odd)]:bg-slate-100/70 dark:[&>tr:nth-child(odd)]:bg-white/[0.04]">
            {slips.map((s) => (
              <tr key={str(s.id)} className="align-top">
                <td className="rounded-l-md py-1.5 pl-1.5 pr-1.5 break-words font-medium text-foreground">
                  {str(s.packing_slip_no) || <span className="text-amber-700">—</span>}
                  {/* The lots it carries; a Spare slip without them is flagged. */}
                  {lotNosLabel(s.lot_nos) ? (
                    <span className="block text-[10.5px] font-normal text-muted">{lotNosLabel(s.lot_nos)}</span>
                  ) : lotCount > 0 && str(s.packing_slip_no) ? (
                    <span className="block text-[10.5px] font-semibold text-amber-700">Lots not set</span>
                  ) : null}
                </td>
                <td className="py-1.5 pr-1.5 whitespace-nowrap">{day(s.packing_slip_date) || "—"}</td>
                <td className="py-1.5 pr-1.5">
                  <SlipPictures
                    slipId={str(s.id)}
                    label={`SO ${soLabel} · Packing Slip ${str(s.packing_slip_no) || "—"}`}
                    links={s.picture_links as PictureLink[] | undefined}
                    canEdit={canEdit}
                  />
                </td>
                <td className="rounded-r-md py-1.5 pr-1 text-right whitespace-nowrap">
                  <span className="inline-flex items-center gap-0.5">
                    {details && (
                      <button
                        type="button"
                        onClick={() => setEditing({ slip: s, view: true })}
                        aria-label={`Packing details of slip ${str(s.packing_slip_no)}`}
                        title="Packing details"
                        className="rounded p-0.5 text-primary hover:bg-background"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                    )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditing({ slip: s })}
                        aria-label={`Edit packing slip ${str(s.packing_slip_no)}`}
                        className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(s)}
                        disabled={busy === str(s.id)}
                        aria-label={`Delete packing slip ${str(s.packing_slip_no)}`}
                        className="rounded p-0.5 text-rose-500 hover:bg-rose-50 disabled:opacity-50"
                      >
                        {busy === str(s.id) ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </>
                  )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {error && <p className="mt-1 text-[11px] text-danger">{error}</p>}

      {canEdit && (
        <button
          type="button"
          onClick={() => setEditing({ slip: null })}
          className="mt-1.5 inline-flex h-7 items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
          Packing slip
        </button>
      )}

      {editing?.view && editing.slip && (
        <SlipView
          slip={editing.slip}
          soLabel={soLabel}
          fields={fields}
          onEdit={canEdit ? () => setEditing({ slip: editing.slip }) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
      {editing && !editing.view && (
        <SlipForm
          orderId={orderId}
          soLabel={soLabel}
          slip={editing.slip}
          fields={fields}
          canEditCentral={canEditCentral}
          lotCount={lotCount}
          packedLots={packedLots}
          lotPacking={lotPacking}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SlipForm({
  orderId,
  soLabel,
  slip,
  fields,
  canEditCentral,
  lotCount,
  packedLots,
  lotPacking,
  onClose,
}: {
  orderId: string;
  soLabel: string;
  slip: Row | null;
  fields: OrderField[];
  canEditCentral: boolean;
  lotCount: number;
  lotPacking?: Record<string, string>;
  packedLots: number[];
  onClose: () => void;
}) {
  const router = useRouter();
  // The readiness lots this slip carries: Lot 1, Lot 2…
  const [lots, setLots] = useState<number[]>(() => parseLotNos(slip?.lot_nos));
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [f.column, f.type === "date" ? str(slip?.[f.column]).slice(0, 10) : str(slip?.[f.column])])
    )
  );
  // A new slip's order pictures: SharePoint links, one on each line — at least one.
  const [pictures, setPictures] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const editable = (f: OrderField) => !f.computed && !f.readOnly && (!f.centralOnly || canEditCentral);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    // A new slip goes in with its order pictures: at least one link, each a web link.
    const links = pictures.split(/\s+/).filter(Boolean);
    if (!slip) {
      if (links.length === 0) {
        setError("Add the order picture link: a packing slip needs at least one picture.");
        return;
      }
      const bad = links.find((l) => !normaliseDocLink(l));
      if (bad) {
        setError(`Not a web link: ${bad.slice(0, 60)}`);
        return;
      }
    }
    setSaving(true);
    let id = slip ? str(slip.id) : "";
    let created = false;
    if (!id) {
      const added = await addOrderChildAction(orderId, "order_packing_slips", "actual");
      if (!added.ok || !added.id) {
        setSaving(false);
        setError(added.ok ? "Could not add the packing slip." : added.error);
        return;
      }
      id = added.id;
      created = true;
    }
    if (lotCount > 0 && (values.packing_slip_no ?? "").trim() && lots.length === 0) {
      if (created) await deleteOrderChildAction(id, "order_packing_slips", orderId);
      setSaving(false);
      setError("Tick the lot(s) this packing slip carries.");
      return;
    }
    const res = await updateOrderChildAction(
      id,
      "order_packing_slips",
      lotCount > 0 ? { ...values, [LOT_NOS_FIELD]: lots.join(",") } : values,
      orderId
    );
    if (!res.ok) {
      // A new slip that could not be filled is not left behind blank.
      if (created) await deleteOrderChildAction(id, "order_packing_slips", orderId);
      setSaving(false);
      setError(res.error);
      return;
    }
    if (created) {
      const pics = await addSlipPicturesAction(id, links.join("\n"));
      if (!pics.ok) {
        // No slip without its pictures.
        await deleteOrderChildAction(id, "order_packing_slips", orderId);
        setSaving(false);
        setError(pics.error);
        return;
      }
    }
    setSaving(false);
    router.refresh();
    onClose();
  }

  const input =
    "h-10 w-full rounded-[10px] border border-input-border bg-surface px-3 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:opacity-60";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={slip ? "Edit packing slip" : "New packing slip"}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {slip ? "Edit packing slip" : "New packing slip"}
            </h2>
            <p className="text-xs text-muted">SO {soLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {error && (
          <div role="alert" className="mb-3 rounded-[10px] border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f, i) => (
            <label
              key={f.column}
              className={`block text-sm ${f.column === "description" || f.column === "marking_on_case" ? "sm:col-span-2" : ""}`}
            >
              <span className="mb-1 block text-[13px] font-medium text-brand-label">{f.label}</span>
              <input
                type={f.type === "date" ? "date" : f.type === "int" || f.type === "number" ? "number" : "text"}
                step={f.type === "number" ? "any" : f.type === "int" ? 1 : undefined}
                min={f.type === "int" || f.type === "number" ? 0 : undefined}
                value={values[f.column] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [f.column]: e.target.value }))}
                disabled={!editable(f)}
                autoFocus={i === 0}
                className={input}
              />
            </label>
          ))}
        </div>
        {lotCount > 0 && (
          <fieldset className="mt-4 rounded-xl border border-card-border p-3">
            <legend className="px-1 text-[13px] font-medium text-brand-label">
              Lots in this slip <span className="text-danger">*</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: lotCount }, (_, i) => i + 1).map((n) => {
                const on = lots.includes(n);
                const packed = packedLots.includes(n);
                const packing = lotPacking?.[String(n)];
                // Only a packed lot can go on; one already here can still come off.
                const shut = !packed && !on;
                return (
                  <label
                    key={n}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                      shut
                        ? "cursor-not-allowed border-input-border text-muted opacity-60"
                        : on
                          ? "cursor-pointer border-primary bg-primary/[0.06] text-foreground"
                          : "cursor-pointer border-input-border text-foreground hover:bg-background"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={on}
                      disabled={shut}
                      onChange={() => setLots((cur) => (on ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b)))}
                    />
                    Lot {n}
                    {!packed ? (
                      <span className={`text-[11px] ${on ? "font-semibold text-amber-700" : "text-muted"}`}>
                        {packing ?? "not packed yet"}{on ? ": untick it to save" : ""}
                      </span>
                    ) : (
                      lotPacking && <span className="text-[11px] text-muted">{packing ?? "Packed"}</span>
                    )}
                  </label>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              Lot 1 is Lot 1 of every EC. Only packed lots can go on a slip.
            </p>
          </fieldset>
        )}
        {!slip && (
          <label className="mt-4 block text-sm">
            <span className="mb-1 block text-[13px] font-medium text-brand-label">
              Order picture links <span className="text-danger">*</span>
            </span>
            <textarea
              value={pictures}
              onChange={(e) => setPictures(e.target.value)}
              rows={3}
              placeholder="https://…sharepoint.com/…"
              className="w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
            />
            <span className="mt-1 block text-[11px] text-muted">SharePoint links, one on each line. At least one is needed.</span>
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-9 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground transition-colors hover:bg-background"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {slip ? "Save" : "Add packing slip"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** A slip's packing details, read-only — what the list leaves out. */
function SlipView({
  slip,
  soLabel,
  fields,
  onEdit,
  onClose,
}: {
  slip: Row;
  soLabel: string;
  fields: OrderField[];
  onEdit?: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Packing slip details"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              Packing slip {str(slip.packing_slip_no) || "—"}
            </h2>
            <p className="text-xs text-muted">SO {soLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {lotNosLabel(slip.lot_nos) && (
          <p className="mb-3 text-sm text-foreground">
            <span className="text-muted">Lots:</span> <span className="font-semibold">{lotNosLabel(slip.lot_nos)}</span>
          </p>
        )}
        <dl className="grid gap-x-4 gap-y-3 rounded-xl border border-card-border p-4 sm:grid-cols-2">
          {fields.map((f) => (
            <div
              key={f.column}
              className={f.column === "description" || f.column === "marking_on_case" ? "sm:col-span-2" : ""}
            >
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{f.label}</dt>
              <dd className="mt-0.5 text-sm text-foreground">
                {(f.type === "date" ? day(slip[f.column]) : str(slip[f.column])) || "—"}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex justify-end gap-2">
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-input-border px-4 text-sm font-medium text-foreground transition-colors hover:bg-background"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

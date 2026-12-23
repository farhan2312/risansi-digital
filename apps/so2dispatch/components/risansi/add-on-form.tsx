"use client";

import { Fragment, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import {
  saveEcBoiItemsAction,
  saveEcPackingItemsAction,
  ecPackingItemsAction,
  saveEcPartItemsAction,
  ecPartItemsAction,
  boiItemsAction,
  createItemAction,
  createSpareItemAction,
  updateOrderSectionAction,
} from "@/app/risansi/orders/actions";
import {
  ADD_ON_SPARE_FIELDS,
  BOI_ITEM_OPTIONS,
  isAddOnOptional,
  addOnFieldsFor,
  firstMissingAddOnField,
  selectOptionsFor,
  ecNoPrefix,
  numberFormatNote,
  STATOR_MODEL_GROUPS,
  STATOR_MODELS,
} from "@/lib/order-schema";
import {
  cleanBoiRows,
  cleanPackingRows,
  cleanPartRows,
  packingItemsOf,
  partItemsOf,
  MAX_PACKING_ITEMS,
  MAX_PART_ITEMS,
} from "@/lib/order-validation";
import type { NewItemInput } from "@/lib/orders";

const inputClass =
  "h-10 w-full rounded-[10px] border border-input-border bg-surface px-3 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20";

// One bought-out item as the form holds it. Central Visibility lists what is
// bought out for the EC; Purchase records what happens to each afterwards.
type BoiRow = {
  /** A row already saved on the EC (editing); none on a new one. */
  id?: string;
  boi_item: string;
  boi_item_other: string;
  boi_make: string;
  boi_qty: string;
  boi_description: string;
};

// One packing accessory as the form holds it (order_items.packing_items).
type PackingRow = { item_code: string; description: string; qty: string; remarks: string };
const blankPackingRow = (): PackingRow => ({ item_code: "", description: "", qty: "", remarks: "" });
const toPackingRows = (raw: unknown): PackingRow[] => packingItemsOf(raw).map((r) => ({ ...r, qty: String(r.qty) }));

// One part on a Spare EC as the form holds it (order_items.part_items).
type PartRow = { item_code: string; description: string; uom: string; req_qty: string; remarks: string };
const blankPartRow = (): PartRow => ({ item_code: "", description: "", uom: "", req_qty: "", remarks: "" });
const toPartRows = (raw: unknown): PartRow[] => partItemsOf(raw).map((r) => ({ ...r, req_qty: String(r.req_qty) }));

const blankBoiRow = (): BoiRow => ({
  boi_item: "",
  boi_item_other: "",
  boi_make: "",
  boi_qty: "",
  boi_description: "",
});

export function AddOnForm({
  orderId,
  soLabel,
  orderType,
  boiFlag,
  item,
  onClose,
}: {
  orderId: string;
  soLabel: string;
  // The SO's Order Type (Pump/Spare) drives which form is rendered. Falls back
  // to Pump when the SO hasn't set an Order Type yet.
  orderType?: string | null;
  // The SO's BOI field. The bought-out list is offered only when it is Yes —
  // on any other SO there is nothing bought out to list.
  boiFlag?: string | null;
  /** An existing EC to edit: its Add-On fields, and more bought-out items when its BOI is Yes (no file). */
  item?: Record<string, unknown> | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const isSpare = orderType === "Spare";
  const fields = addOnFieldsFor(orderType);
  const editing = !!item;
  // EC No. opens with all but its own number: "EC/26/1/1833/" from the SO
  // No. (soLabel is it, when the SO has one). The whole stays editable.
  const ecStart = ecNoPrefix(soLabel);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = item
      ? Object.fromEntries(
          fields.map((f) => [f.column, item[f.column] == null ? "" : String(item[f.column]).slice(0, f.type === "date" ? 10 : undefined)])
        )
      : // A new pump: BOI No until said otherwise (the SO's own answer, if Yes).
        isSpare
        ? {}
        : { boi: (boiFlag ?? "") === "Yes" ? "Yes" : "No" };
    if (!String(start.ec_no ?? "").trim()) start.ec_no = ecStart;
    // A pump's Base Plate is No until said Yes.
    if (!isSpare && !start.base_plate) start.base_plate = "No";
    return start;
  });
  const [boi, setBoi] = useState<BoiRow[]>([]);
  // A pump's packing accessories: its saved list when editing. A row opened
  // without the list has it read first; until then the saved list is not
  // touched on Save (never replaced by an empty one).
  const [packing, setPacking] = useState<PackingRow[]>(() => toPackingRows(item?.packing_items));
  const packingInRow = !item || "packing_items" in item;
  const packingItemId = item ? String(item.id) : null;
  const [packingLoaded, setPackingLoaded] = useState(packingInRow);
  useEffect(() => {
    if (packingInRow || !packingItemId || isSpare) return;
    let live = true;
    ecPackingItemsAction(packingItemId).then((res) => {
      if (!live || !res.ok) return;
      setPacking((rows) => [...toPackingRows(res.rows), ...rows]);
      setPackingLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [packingInRow, packingItemId, isSpare]);
  // A Spare's part details, the same way: read first when the row has none.
  const [parts, setParts] = useState<PartRow[]>(() => toPartRows(item?.part_items));
  const partsInRow = !item || "part_items" in item;
  const [partsLoaded, setPartsLoaded] = useState(partsInRow);
  useEffect(() => {
    if (partsInRow || !packingItemId || !isSpare) return;
    let live = true;
    ecPartItemsAction(packingItemId).then((res) => {
      if (!live || !res.ok) return;
      setParts((rows) => [...toPartRows(res.rows), ...rows]);
      setPartsLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [partsInRow, packingItemId, isSpare]);
  // A pump's BOI Yes opens its bought-out item list — adding the EC, or
  // editing one (its saved items load as rows to change or remove).
  const listsBoi = !isSpare && values.boi === "Yes";
  const itemId = item ? String(item.id) : null;
  const [existingBoi, setExistingBoi] = useState<Record<string, unknown>[] | null>(null);
  // Its saved items could not be read: Save then leaves them alone (never
  // replaced by what the form shows without them).
  const [boiLoadError, setBoiLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!itemId || isSpare) return;
    let live = true;
    boiItemsAction(itemId).then((res) => {
      if (!live) return;
      if (!res.ok) {
        setBoiLoadError(res.error);
        return;
      }
      setExistingBoi(res.rows);
      const s = (v: unknown) => (v == null ? "" : String(v));
      setBoi((rows) => [
        ...res.rows.map((r) => ({
          id: s(r.id),
          boi_item: s(r.boi_item),
          boi_item_other: s(r.boi_item_other),
          boi_make: s(r.boi_make),
          boi_qty: s(r.boi_qty),
          boi_description: s(r.boi_description),
        })),
        ...rows,
      ]);
    });
    return () => {
      live = false;
    };
  }, [itemId, isSpare]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();

    // The Add-On's mandatory fields (lib/order-schema isAddOnOptional).
    // Checked again server-side.
    const missing = firstMissingAddOnField(orderType, values);
    if (missing) {
      setError(`${missing.label} is required.`);
      document.getElementById(`addon-${missing.column}`)?.focus();
      return;
    }

    // Packing accessories: each row started needs its code, description and qty.
    const packed = cleanPackingRows(isSpare ? [] : packing);
    if (!packed.ok) {
      setError(packed.error);
      return;
    }

    // Part details: each row started needs its code, description, UOM and req qty.
    const partsClean = cleanPartRows(isSpare ? parts : []);
    if (!partsClean.ok) {
      setError(partsClean.error);
      return;
    }

    if (item && !isSpare && boiLoadError) {
      setError(`Its bought-out items could not be read (${boiLoadError}), so they can't be saved from here.`);
      return;
    }

    // The same check the action runs, so a bad row is caught before the EC
    // is created rather than after.
    const rows = cleanBoiRows(listsBoi ? boi : []);
    if (!rows.ok) {
      setError(rows.error);
      return;
    }
    // BOI Yes needs its bought-out items: at least one.
    if (listsBoi && rows.rows.length === 0) {
      setError("BOI is Yes: add the bought-out items.");
      if (boi.length === 0) setBoi([blankBoiRow()]);
      return;
    }

    // Editing an EC whose BOI is now No: its saved items go, once confirmed.
    const hadItems = (existingBoi?.length ?? 0) > 0;
    if (item && !isSpare && !listsBoi && hadItems && !window.confirm("BOI is No: remove this EC's bought-out items (and Purchase's details on them)?")) {
      return;
    }

    setSaving(true);
    setError(null);

    let ok: boolean;
    let err: string | undefined;
    if (item) {
      const res = await updateOrderSectionAction(
        String(item.id),
        "order_items",
        Object.fromEntries(fields.map((f) => [f.column, values[f.column] ?? ""]))
      );
      ok = res.ok;
      err = res.ok ? undefined : res.error;
      // Its packing accessories as the form leaves them (once its saved list was read).
      if (ok && !isSpare && packingLoaded) {
        const saved = await saveEcPackingItemsAction(String(item.id), packed.rows);
        ok = saved.ok;
        err = saved.ok ? undefined : saved.error;
      }
      // A Spare's part details as the form leaves them (once its saved list was read).
      if (ok && isSpare && partsLoaded) {
        const saved = await saveEcPartItemsAction(String(item.id), partsClean.rows);
        ok = saved.ok;
        err = saved.ok ? undefined : saved.error;
      }
      // Then its bought-out items as the form leaves them: changed, added,
      // removed — all of them gone when BOI is now No.
      if (ok && !isSpare && (listsBoi || hadItems)) {
        const saved = await saveEcBoiItemsAction(String(item.id), listsBoi ? boi : []);
        ok = saved.ok;
        err = saved.ok ? undefined : saved.error;
      }
    } else if (isSpare) {
      const fd = new FormData();
      for (const f of ADD_ON_SPARE_FIELDS) fd.append(f.column, values[f.column] ?? "");
      // FormData carries only strings, so the rows travel as JSON.
      if (rows.rows.length > 0) fd.append("boi", JSON.stringify(rows.rows));
      if (partsClean.rows.length > 0) fd.append("parts", JSON.stringify(partsClean.rows));
      const res = await createSpareItemAction(orderId, fd);
      ok = res.ok;
      err = res.ok ? undefined : res.error;
    } else {
      const res = await createItemAction(
        orderId,
        values as NewItemInput,
        rows.rows,
        packed.rows
      );
      ok = res.ok;
      err = res.ok ? undefined : res.error;
    }

    setSaving(false);
    if (!ok) {
      setError(err ?? "Something went wrong.");
      return;
    }
    router.refresh();
    onClose();
  }

  const title = editing
    ? `Edit EC ${String(item?.ec_no ?? "")}`.trim()
    : isSpare
      ? "Add spare order"
      : "Add pump order";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      {/* A pump has many fields (name plate, BOI): a wide form, several to a row. */}
      <div className={`relative max-h-[92vh] w-full ${isSpare ? "max-w-4xl" : "max-w-6xl"} overflow-y-auto rounded-t-2xl border border-card-border bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:p-6 sm:pb-6`}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 text-muted-foreground hover:text-foreground"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 className="font-display text-lg font-semibold text-foreground">{title}</h2>
        <p className="mb-5 text-sm text-muted">
          EC under {soLabel}
          {orderType ? ` · Type: ${orderType}` : ""}
        </p>

        <form onSubmit={submit}>
          {error && (
            <div className="mb-4 rounded-[10px] border border-danger-border bg-danger-bg px-4 py-2.5 text-sm text-danger">
              {error}
            </div>
          )}

          <div className={`grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2 ${isSpare ? "" : "lg:grid-cols-3 xl:grid-cols-4"}`}>
            {fields.map((field, i) => (
              <Fragment key={field.column}>
              {/* A pump's packing accessories, right after its name plate. */}
              {!isSpare && field.column === "base_plate" && (
                <PackingSection rows={packing} setRows={setPacking} />
              )}
              {/* A pump's name plate, under its own heading. */}
              {field.group && field.group !== fields[i - 1]?.group && (
                <h3 className="col-span-full mt-2 border-t border-card-border pt-4 text-sm font-semibold text-foreground">
                  {field.group}
                </h3>
              )}
              {/* The EC attachment's link, the whole width at the top. */}
              <div className={field.column === "ec_link" ? "col-span-full" : undefined}>
                <label
                  htmlFor={`addon-${field.column}`}
                  className="mb-1.5 block text-[13px] font-medium text-brand-label"
                >
                  {field.label}
                  {!isAddOnOptional(orderType, field.column) && <span className="text-danger"> *</span>}
                </label>
                {field.column === "stator_model" ? (
                  <StatorModelInput
                    id={`addon-${field.column}`}
                    required={!isAddOnOptional(orderType, field.column)}
                    value={values.stator_model ?? ""}
                    onChange={(next) => setValues((v) => ({ ...v, stator_model: next }))}
                  />
                ) : field.type === "select" ? (
                  <select
                    id={`addon-${field.column}`}
                    required={!isAddOnOptional(orderType, field.column)}
                    value={values[field.column] ?? ""}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [field.column]: e.target.value }))
                    }
                    className={`${inputClass} cursor-pointer`}
                  >
                    <option value="">—</option>
                    {selectOptionsFor(field, values[field.column] ?? "").map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : field.column === "ec_link" ? (
                  // As many attachments as there are: one SharePoint link per line.
                  <textarea
                    id={`addon-${field.column}`}
                    required={!isAddOnOptional(orderType, field.column)}
                    rows={Math.min(6, Math.max(2, (values.ec_link ?? "").split("\n").length + 1))}
                    placeholder={"Paste the SharePoint links, one per line (https://…sharepoint.com/…)"}
                    value={values.ec_link ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, ec_link: e.target.value }))}
                    className={`${inputClass} h-auto py-2`}
                  />
                ) : (
                  <input
                    id={`addon-${field.column}`}
                    required={!isAddOnOptional(orderType, field.column)}
                    type={
                      field.column === "ec_link"
                        ? "url"
                        : field.type === "date"
                          ? "date"
                          : field.type === "text"
                            ? "text"
                            : "number"
                    }
                    placeholder={field.column === "ec_link" ? "Paste the SharePoint link (https://…sharepoint.com/…)" : undefined}
                    step={field.type === "number" ? "any" : undefined}
                    value={values[field.column] ?? ""}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [field.column]: e.target.value }))
                    }
                    className={inputClass}
                  />
                )}
                {/* EC No.: a note when it strays from the usual form; it still saves. */}
                {field.column === "ec_no" && numberFormatNote("ec_no", values.ec_no) && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{numberFormatNote("ec_no", values.ec_no)}</p>
                )}
              </div>
              </Fragment>
            ))}
          </div>

          {/* A Spare's parts, under their own heading after its fields. */}
          {isSpare && <PartSection rows={parts} setRows={setParts} />}

          {/* Bought-out items: optional, and the only part of this form that
              is a list rather than one value per EC. Offered only on an SO
              whose BOI is Yes — the flag is what puts them in front of
              Purchase, so without it there is nothing to list. */}
          {listsBoi && (
          <div className="mt-6 rounded-[10px] border border-card-border bg-surface/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[13px] font-medium text-brand-label">
                  Bought-out items
                </p>
                <p className="text-xs text-muted">
                  What is bought out for this EC. Purchase records the expected
                  and actual receipt dates against each.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBoi((r) => [...r, blankBoiRow()])}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background"
              >
                <Plus className="h-3.5 w-3.5" />
                Add item
              </button>
            </div>

            {boi.length > 0 && (
              <div className="mt-3 space-y-3">
                {boi.map((row, i) => {
                  const set = (patch: Partial<BoiRow>) =>
                    setBoi((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
                  return (
                    <div
                      key={i}
                      className="rounded-[10px] border border-card-border bg-surface p-3"
                    >
                      <div className="flex items-start gap-2">
                        <div className="grid flex-1 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-3">
                          <div>
                            <label
                              htmlFor={`boi-item-${i}`}
                              className="mb-1.5 block text-[12px] font-medium text-brand-label"
                            >
                              Item <span className="text-danger">*</span>
                            </label>
                            <select
                              id={`boi-item-${i}`}
                              value={row.boi_item}
                              onChange={(e) => set({ boi_item: e.target.value })}
                              className={`${inputClass} cursor-pointer`}
                            >
                              <option value="">—</option>
                              {BOI_ITEM_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`boi-make-${i}`}
                              className="mb-1.5 block text-[12px] font-medium text-brand-label"
                            >
                              BOI Make <span className="text-danger">*</span>
                            </label>
                            <input
                              id={`boi-make-${i}`}
                              type="text"
                              value={row.boi_make}
                              onChange={(e) => set({ boi_make: e.target.value })}
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`boi-qty-${i}`}
                              className="mb-1.5 block text-[12px] font-medium text-brand-label"
                            >
                              Qty <span className="text-danger">*</span>
                            </label>
                            <input
                              id={`boi-qty-${i}`}
                              type="number"
                              min={0}
                              step={1}
                              value={row.boi_qty}
                              onChange={(e) => set({ boi_qty: e.target.value })}
                              className={inputClass}
                            />
                          </div>
                          <div className="sm:col-span-full">
                            <label
                              htmlFor={`boi-desc-${i}`}
                              className="mb-1.5 block text-[12px] font-medium text-brand-label"
                            >
                              Description <span className="text-danger">*</span>
                            </label>
                            <textarea
                              id={`boi-desc-${i}`}
                              rows={2}
                              value={row.boi_description}
                              onChange={(e) => set({ boi_description: e.target.value })}
                              className="w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
                            />
                          </div>
                          {/* Others has to say which item it actually is. */}
                          {row.boi_item === "Others" && (
                            <div className="sm:col-span-3">
                              <label
                                htmlFor={`boi-other-${i}`}
                                className="mb-1.5 block text-[12px] font-medium text-brand-label"
                              >
                                Item (Others)
                              </label>
                              <input
                                id={`boi-other-${i}`}
                                type="text"
                                value={row.boi_item_other}
                                onChange={(e) => set({ boi_item_other: e.target.value })}
                                className={inputClass}
                              />
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            // A saved item takes Purchase's details on it with it.
                            if (row.id && !window.confirm(`Remove ${row.boi_item === "Others" ? row.boi_item_other || "this item" : row.boi_item || "this item"}? Purchase's details on it go too (on Save).`)) return;
                            setBoi((rs) => rs.filter((_, j) => j !== i));
                          }}
                          aria-label="Remove this bought-out item"
                          className="mt-7 shrink-0 rounded-lg border border-input-border p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}

          <div className="mt-6 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-[10px] border border-input-border bg-surface text-sm font-medium text-foreground transition-colors hover:bg-background"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[10px] bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-70"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? (editing ? "Saving…" : "Adding…") : editing ? "Save changes" : "Add EC"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** A Spare's part details: as many rows as needed, each an item code, description, UOM, req qty and remarks. */
function PartSection({
  rows,
  setRows,
}: {
  rows: PartRow[];
  setRows: (update: (rows: PartRow[]) => PartRow[]) => void;
}) {
  const set = (i: number, patch: Partial<PartRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const label = "mb-1.5 block text-[12px] font-medium text-brand-label";
  const cell = (i: number, key: keyof PartRow, text: string, required: boolean, type: "text" | "number" = "text") => (
    <div>
      <label htmlFor={`part-${key}-${i}`} className={label}>
        {text}
        {required && <span className="text-danger"> *</span>}
      </label>
      <input
        id={`part-${key}-${i}`}
        type={type}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "any" : undefined}
        value={rows[i][key]}
        onChange={(e) => set(i, { [key]: e.target.value })}
        className={inputClass}
      />
    </div>
  );
  return (
    <div className="mt-6 border-t border-card-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Part Details</h3>
        <button
          type="button"
          onClick={() => setRows((r) => [...r, blankPartRow()])}
          disabled={rows.length >= MAX_PART_ITEMS}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add item
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-muted">No parts added.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {rows.map((_, i) => (
            <div key={i} className="flex items-start gap-2 rounded-[10px] border border-card-border bg-surface/60 p-3">
              <div className="grid flex-1 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_minmax(0,0.6fr)_minmax(0,0.7fr)_minmax(0,1.3fr)]">
                {cell(i, "item_code", "Item Code", true)}
                {cell(i, "description", "Description", true)}
                {cell(i, "uom", "UOM", true)}
                {cell(i, "req_qty", "Req Qty", true, "number")}
                {cell(i, "remarks", "Remarks", false)}
              </div>
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                aria-label="Remove this part"
                className="mt-7 shrink-0 rounded-lg border border-input-border p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A pump's packing accessories: as many rows as needed, each an item code, description, qty and remarks. */
function PackingSection({
  rows,
  setRows,
}: {
  rows: PackingRow[];
  setRows: (update: (rows: PackingRow[]) => PackingRow[]) => void;
}) {
  const set = (i: number, patch: Partial<PackingRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const label = "mb-1.5 block text-[12px] font-medium text-brand-label";
  return (
    <div className="col-span-full mt-2 border-t border-card-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Packing Accessories Details</h3>
        <button
          type="button"
          onClick={() => setRows((r) => [...r, blankPackingRow()])}
          disabled={rows.length >= MAX_PACKING_ITEMS}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-background disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add item
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-muted">No packing accessories added.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {rows.map((row, i) => (
            <div key={i} className="flex items-start gap-2 rounded-[10px] border border-card-border bg-surface/60 p-3">
              <div className="grid flex-1 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,0.6fr)_minmax(0,1.5fr)]">
                <div>
                  <label htmlFor={`packing-code-${i}`} className={label}>
                    Item Code <span className="text-danger">*</span>
                  </label>
                  <input
                    id={`packing-code-${i}`}
                    type="text"
                    value={row.item_code}
                    onChange={(e) => set(i, { item_code: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor={`packing-desc-${i}`} className={label}>
                    Item Description <span className="text-danger">*</span>
                  </label>
                  <input
                    id={`packing-desc-${i}`}
                    type="text"
                    value={row.description}
                    onChange={(e) => set(i, { description: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor={`packing-qty-${i}`} className={label}>
                    Qty <span className="text-danger">*</span>
                  </label>
                  <input
                    id={`packing-qty-${i}`}
                    type="number"
                    min={0}
                    step="any"
                    value={row.qty}
                    onChange={(e) => set(i, { qty: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor={`packing-remarks-${i}`} className={label}>
                    Remarks
                  </label>
                  <input
                    id={`packing-remarks-${i}`}
                    type="text"
                    value={row.remarks}
                    onChange={(e) => set(i, { remarks: e.target.value })}
                    className={inputClass}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                aria-label="Remove this packing accessory"
                className="mt-7 shrink-0 rounded-lg border border-input-border p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Stator Model: a dropdown of the models by series (STATOR_MODEL_GROUPS), and
 * Others for one typed in. The value is the model either way; one not in the
 * list (typed, or saved before the list) opens as Others with it filled in.
 */
function StatorModelInput({
  id,
  required,
  value,
  onChange,
}: {
  id: string;
  required: boolean;
  value: string;
  onChange: (next: string) => void;
}) {
  const listed = STATOR_MODELS.has(value.trim());
  // Others picked with nothing typed yet stays Others.
  const [others, setOthers] = useState(() => value.trim() !== "" && !listed);
  const showOthers = others || (value.trim() !== "" && !listed);
  return (
    <>
      <select
        id={id}
        required={required}
        value={showOthers ? "__others" : value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__others") {
            setOthers(true);
            if (listed) onChange("");
          } else {
            setOthers(false);
            onChange(v);
          }
        }}
        className={`${inputClass} cursor-pointer`}
      >
        <option value="">—</option>
        {STATOR_MODEL_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </optgroup>
        ))}
        <option value="__others">Others</option>
      </select>
      {showOthers && (
        <input
          id={`${id}-other`}
          aria-label="Stator Model (Others)"
          required={required || others}
          type="text"
          placeholder="Type the stator model"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputClass} mt-2`}
          autoFocus={others && value === ""}
        />
      )}
    </>
  );
}

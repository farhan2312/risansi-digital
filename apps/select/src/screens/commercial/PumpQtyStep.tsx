"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleCheck, Save } from "lucide-react";

import { DRIVE_GROUP_LABEL, type CommercialTag } from "../../lib/commercial";
import { EMPTY_PARTS, fieldsFromParts, partsFromHints, type CodeOption, type CodeParts } from "../../lib/pump-code";
import { listPumpCodeOptions } from "../../services/pumpCodeService";
import { addProductPump, listProductPumps } from "../../services/productPumpService";
import { CodeFields, CodeModeToggle, codeError, codeOf, editedCodeToAdd, editedFromSaved, type CodeMode } from "./PumpCodeInput";
import { saveWizardInput } from "../../services/wizardInputService";
import { Badge } from "@/components/shadcn/badge";
import { buttonVariants } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";

// Commercial step 1 — Pump & Qty: per tag the ERP pump product code and the
// number of pumps. The code is BUILT from its parts (lib/pump-code.ts — series,
// sub-category, size, stage, model, MOC, rubber, sealing, housing; prefilled
// from the pump selection) or PICKED from the existing product_pump list. A
// built code that isn't in product_pump yet is added on save. Saved to
// pump_model_qty_input (product_code + the parts).

type Row = { mode: CodeMode; parts: CodeParts; picked: string; edited?: string; quantity: string };

const errorsOf = (r: Row) => ({
  code: codeError(r),
  quantity: /^[1-9]\d*$/.test(r.quantity.trim()) ? "" : "Enter a whole number, 1 or more.",
});

const btn = buttonVariants({ variant: "outline" });
const btnPrimary = buttonVariants({ variant: "default" });
// The border colour is added per use (border-input, or destructive when invalid).
const selectCls =
  "h-8 w-full rounded-md border bg-card px-2.5 text-[12.5px] text-foreground shadow-xs outline-none transition-[box-shadow,border-color] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50";

// The code options + known product codes, shared between an early start (the
// Commercial page calls loadPumpQtyLists() on open, alongside the summary)
// and this step's mount. Kept 30 s; dropped on failure or when an option is added.
let lists: { at: number; p: Promise<[CodeOption[], { productCode: string }[]]> } | null = null;
export function loadPumpQtyLists() {
  if (!lists || Date.now() - lists.at > 30_000) {
    const p = Promise.all([listPumpCodeOptions(), listProductPumps()]);
    lists = { at: Date.now(), p };
    p.catch(() => {
      if (lists?.p === p) lists = null;
    });
  }
  return lists.p;
}

export default function PumpQtyStep({
  projectId,
  tags,
  onSaved,
  onNext,
  nextLabel,
}: {
  projectId: string;
  tags: CommercialTag[];
  /** A tag's saved code, quantity and parts, so the page's data follows. */
  onSaved: (tagId: string, productCode: string, quantity: number, codeParts: CodeParts | null) => void;
  onNext: () => void;
  /** Label of the save-and-continue button. */
  nextLabel?: string;
}) {
  const [options, setOptions] = useState<CodeOption[] | null>(null);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    loadPumpQtyLists()
      .then(([opts, pumps]) => {
        if (cancelled) return;
        setOptions(opts);
        setKnown(new Set(pumps.map((p) => p.productCode.toUpperCase())));
      })
      .catch(() => !cancelled && setLoadError("Couldn't load the pump code options."));
    return () => {
      cancelled = true;
    };
  }, []);

  if (loadError) return <p className="rounded-md border border-destructive/25 bg-destructive/8 p-4 text-[13px] font-medium text-destructive">{loadError}</p>;
  if (!options) return <p className="rounded-lg border border-border bg-card p-5 text-center text-[13px] text-muted-foreground">Loading…</p>;
  return (
    <Editor
      projectId={projectId}
      tags={tags}
      options={options}
      known={known}
      onOptionAdded={(o) => {
        lists = null;
        setOptions((list) => [...(list ?? []), o]);
      }}
      onCodeAdded={(code) => {
        lists = null;
        setKnown((s) => new Set(s).add(code.toUpperCase()));
      }}
      onSaved={onSaved}
      onNext={onNext}
      nextLabel={nextLabel}
    />
  );
}

function Editor({
  projectId,
  tags,
  options,
  known,
  onOptionAdded,
  onCodeAdded,
  onSaved,
  onNext,
  nextLabel = "Next →",
}: {
  projectId: string;
  tags: CommercialTag[];
  options: CodeOption[];
  known: Set<string>;
  onOptionAdded: (o: CodeOption) => void;
  onCodeAdded: (code: string) => void;
  onSaved: (tagId: string, productCode: string, quantity: number, codeParts: CodeParts | null) => void;
  onNext: () => void;
  nextLabel?: string;
}) {
  // What is saved now, per tag — the baseline for "changed".
  const saved = useMemo(
    () =>
      Object.fromEntries(
        tags.map((t) => [
          t.tagId,
          { code: t.productCode ?? "", quantity: t.quantity === null ? "" : String(t.quantity), parts: t.codeParts },
        ]),
      ),
    [tags],
  );
  // Built parts when saved that way; a code picked from the list opens on
  // "pick"; a new tag opens on "build", prefilled from the pump selection.
  const startRow = (t: CommercialTag): Row => ({
    mode: t.codeParts || !t.productCode ? "build" : "pick",
    parts: t.codeParts ?? { ...EMPTY_PARTS, ...partsFromHints(t.codeHints, options) },
    picked: t.productCode ?? "",
    edited: editedFromSaved(t.productCode, t.codeParts),
    quantity: t.quantity === null ? "1" : String(t.quantity),
  });
  const [rowState, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(tags.map((t) => [t.tagId, startRow(t)])));
  const rows: Record<string, Row> = Object.fromEntries(tags.map((t) => [t.tagId, rowState[t.tagId] ?? startRow(t)]));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savedOnce, setSavedOnce] = useState(false);

  const set = (id: string, patch: Partial<Row>) => {
    setRows((m) => ({ ...m, [id]: { ...rows[id], ...m[id], ...patch } }));
    setSavedOnce(false);
  };
  const ids = tags.map((t) => t.tagId);
  const dirtyIds = ids.filter((id) => {
    const r = rows[id];
    const s = saved[id];
    const partsNow = r.mode === "build" ? JSON.stringify(r.parts) : "null";
    const partsSaved = s.parts ? JSON.stringify(s.parts) : "null";
    return codeOf(r) !== s.code || r.quantity.trim() !== s.quantity || partsNow !== partsSaved;
  });
  const invalidIds = ids.filter((id) => Object.values(errorsOf(rows[id])).some(Boolean));

  /** Saves every changed, valid row. Returns true when nothing is left invalid. */
  const save = async (): Promise<boolean> => {
    setSaveError("");
    if (invalidIds.length > 0) setShowErrors(true);
    const toSave = dirtyIds.filter((id) => !invalidIds.includes(id));
    if (toSave.length === 0) return invalidIds.length === 0;
    setSaving(true);
    try {
      for (const id of toSave) {
        const r = rows[id];
        // A built code is saved on the tag only — not added to the product code
        // list (user 2026-10-07); one edited by hand is, for next time, unless it or the
        // code it came from is already there (2026-11-04).
        const code = codeOf(r);
        const toAdd = editedCodeToAdd(r, known);
        if (toAdd) {
          await addProductPump(toAdd);
          onCodeAdded(toAdd);
        }
        const parts = r.mode === "build" ? r.parts : null;
        const quantity = r.quantity.trim();
        await saveWizardInput(
          "pump-model-qty",
          projectId,
          { productCode: code, pumpFamily: "PCP", quantity, ...fieldsFromParts(parts) },
          id,
        );
        onSaved(id, code, Number(quantity), parts);
      }
      setSavedOnce(true);
      return invalidIds.length === 0;
    } catch {
      setSaveError("Couldn't save — check your connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-foreground">Pump &amp; Qty</h3>
          <p className="text-[12px] text-muted-foreground">
            Build each tag&apos;s pump product code from its parts (prefilled from the pump selection) or pick an existing
            one, and set the number of pumps.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {savedOnce && dirtyIds.length === 0 && (
            <Badge tone="success">
              <CircleCheck /> Saved
            </Badge>
          )}
          <button type="button" className={btn} onClick={() => void save()} disabled={saving || dirtyIds.length === 0}>
            <Save /> {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" className={btnPrimary} onClick={() => void save().then((ok) => ok && onNext())} disabled={saving}>
            {nextLabel}
          </button>
        </div>
      </header>

      <div className="flex flex-col divide-y divide-border">
        {tags.map((t) => {
          const r = rows[t.tagId];
          const err = errorsOf(r);
          return (
            <div key={t.tagId} className="flex flex-col gap-3 px-4 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-foreground">
                    {t.tagName}
                    <span className="ml-2 text-[12.5px] font-normal text-muted-foreground">
                      {t.model ?? "No pump selected"}
                      {t.model && !t.modelConfirmed ? " (not confirmed)" : ""} ·{" "}
                      {t.driveGroup ? DRIVE_GROUP_LABEL[t.driveGroup] : "No drive yet"} · Pump type PCP
                    </span>
                  </p>
                  <div className="mt-1.5">
                    <CodeModeToggle mode={r.mode} onChange={(mode) => set(t.tagId, { mode })} />
                  </div>
                </div>
                <label className="flex w-[140px] flex-col gap-1">
                  <span className="text-[12px] font-medium text-foreground">Quantity (Nos)</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    className={`${selectCls} text-right font-mono tabular-nums ${showErrors && err.quantity ? "border-destructive" : "border-input"}`}
                    value={r.quantity}
                    onChange={(e) => set(t.tagId, { quantity: e.target.value })}
                    aria-label={`Quantity for ${t.tagName}`}
                  />
                  {showErrors && err.quantity && <span className="text-[11.5px] font-medium text-destructive">{err.quantity}</span>}
                </label>
              </div>

              <CodeFields
                value={r}
                options={options}
                known={known}
                showErrors={showErrors}
                onChange={(patch) => set(t.tagId, patch)}
                onOptionAdded={onOptionAdded}
                otherRubber={t.codeHints.statorRubber}
              />
            </div>
          );
        })}
      </div>

      {(saveError || (showErrors && invalidIds.length > 0)) && (
        <p className="border-t border-destructive/25 bg-destructive/8 px-4 py-2.5 text-[12.5px] font-medium text-destructive" role="alert">
          {saveError ||
            `${invalidIds.length} tag${invalidIds.length === 1 ? " needs" : "s need"} a complete product code and quantity before moving on.`}
        </p>
      )}
    </Card>
  );
}

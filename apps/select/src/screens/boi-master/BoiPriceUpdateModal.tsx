"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Percent, Upload } from "lucide-react";

import { BOI_PRICE_ITEMS, boiPriceItemsOnTab, type BoiPriceField, type BoiPriceItem } from "../../lib/boi-prices";
import { listBoiPriceRows, saveBoiPriceUpdate, type BoiTableRow } from "../../services/boiMasterService";
import { downloadXlsx, type XlsxCell } from "../../lib/xlsx";
import { readXlsxRows } from "../../lib/xlsx-read";
import Spinner from "../../components/ui/Spinner";
import { AlertIcon } from "../../components/ui/adminIcons";
import { PricePct, dotDate, money, pctChange } from "../../components/ui/PriceTrendChart";
import { boiFieldText } from "./BoiPriceHistoryModal";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Alert, Field } from "@/components/shadcn/field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

const TH = "sticky top-0 z-[1] border-b border-border bg-muted px-2 py-2 text-left text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase";
const TD = "px-2 py-1.5 align-middle";
const INPUT =
  "h-8 rounded-md border border-input bg-card px-2 text-right font-mono text-[12.5px] text-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30";

export type BoiPriceTab = "vfd" | "drp" | "mechseal";
const TAB_TITLES: Record<BoiPriceTab, string> = { vfd: "VFD", drp: "DRP", mechseal: "Mechanical Seal" };
// The sheet's key column. Upload finds its columns by their headers.
const H_KEY = "Row Key";
const newHeader = (f: BoiPriceField) => `New ${f.label}`;

type Row = BoiTableRow;
type Line = { item: BoiPriceItem; r: Row };

const parseNum = (v: string): number => parseFloat(v.replace(/[,₹%\s]/g, ""));
const round2 = (n: number) => String(Math.round(n * 100) / 100);
const inputWidth = (f: BoiPriceField) => (f.kind === "pct" ? "w-[72px]" : "w-[104px]");

/** What's wrong with a typed value, or "" (blank keeps the current value). */
function fieldProblem(f: BoiPriceField, v: string): string {
  if (!v.trim()) return "";
  const n = parseNum(v);
  if (!Number.isFinite(n)) return "not a number";
  if (f.kind === "money" && n <= 0) return "must be above 0";
  if (f.kind === "pct" && (n < 0 || n >= 100)) return "must be 0 to below 100";
  if (f.kind === "extra" && n < 0) return "can't be below 0";
  return "";
}

/**
 * BOI Master → Update prices (user, 2026-12-11): a new price list for the open
 * tab (VFD, DRP probe + panel, or Mechanical Seal) without losing the old
 * prices. One line per row with a New box for each price field (no grouping -
 * every row has its own price, user). Fill by typing, "Change %" on the list
 * prices, "Set for all rows" for the VFD discount / BOP, or the Excel download
 * → fill → upload. Saving makes them the current prices the Commercial Summary
 * suggests and keeps the previous prices in the history.
 */
export default function BoiPriceUpdateModal({
  tab,
  onClose,
  onSaved,
}: {
  tab: BoiPriceTab;
  onClose: () => void;
  onSaved: (rows: number, effectiveDate: string) => void;
}) {
  const items = useMemo(() => boiPriceItemsOnTab(tab), [tab]);
  // The tab's price fields (DRP's probe and panel share theirs).
  const fields = useMemo(() => {
    const seen = new Map<string, BoiPriceField>();
    for (const it of items) for (const f of BOI_PRICE_ITEMS[it].fields) if (!seen.has(f.key)) seen.set(f.key, f);
    return [...seen.values()];
  }, [items]);

  const [rowsByItem, setRowsByItem] = useState<Partial<Record<BoiPriceItem, Row[]>> | null>(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  // New value per "<row id>|<field>".
  const [vals, setVals] = useState<Record<string, string>>({});
  const [pct, setPct] = useState("");
  // "Set for all rows" boxes (fields not moved by %, e.g. the VFD discount / BOP).
  const [fill, setFill] = useState<Record<string, string>>({});
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const [uploadProblems, setUploadProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(items.map((it) => listBoiPriceRows(it)))
      .then((lists) => !cancelled && setRowsByItem(Object.fromEntries(items.map((it, i) => [it, lists[i]]))))
      .catch(() => !cancelled && setLoadError("Couldn't load the BOI rows."));
    return () => {
      cancelled = true;
    };
  }, [items]);

  const lines = useMemo<Line[]>(
    () =>
      rowsByItem
        ? items.flatMap((item) => [...(rowsByItem[item] ?? [])].sort(BOI_PRICE_ITEMS[item].sort).map((r) => ({ item, r })))
        : [],
    [rowsByItem, items],
  );
  // Row id -> its item, for the Excel upload.
  const rowItem = useMemo(() => new Map(lines.map(({ item, r }) => [r.id, item] as const)), [lines]);

  const fieldsOf = (item: BoiPriceItem) => BOI_PRICE_ITEMS[item].fields;
  const owns = (item: BoiPriceItem, f: BoiPriceField) => fieldsOf(item).some((x) => x.key === f.key);
  const val = (id: string, f: string) => vals[`${id}|${f}`] ?? "";
  const hasNew = ({ item, r }: Line) => fieldsOf(item).some((f) => val(r.id, f.key).trim() !== "");

  const q = search.trim().toLowerCase();
  const inFilter = lines.filter(({ item, r }) => {
    if (!q) return true;
    const def = BOI_PRICE_ITEMS[item];
    return `${def.title} ${def.label(r)} ${def.details(r)}`.toLowerCase().includes(q);
  });
  const shown = onlyChanged ? inFilter.filter(hasNew) : inFilter;

  const rowProblem = (line: Line): string => {
    const { item, r } = line;
    if (!hasNew(line)) return "";
    for (const f of fieldsOf(item)) {
      const p = fieldProblem(f, val(r.id, f.key));
      if (p) return `${f.label} ${p}`;
    }
    const date = r[BOI_PRICE_ITEMS[item].dateField] as string | null;
    if (effectiveDate && date && effectiveDate < date) return `Current list is newer (${dotDate(date)})`;
    return "";
  };
  /** The row with its new values in place (for the net price and the % change). */
  const merged = ({ item, r }: Line): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...r };
    for (const f of fieldsOf(item)) {
      const v = val(r.id, f.key);
      if (v.trim() && !fieldProblem(f, v)) out[f.key] = String(parseNum(v));
    }
    return out;
  };

  const changed = lines.filter(hasNew);
  const problems = changed.filter((l) => rowProblem(l));

  const pctFields = fields.filter((f) => f.byPct);
  const fillFields = fields.filter((f) => !f.byPct);
  const applyPct = () => {
    const p = parseFloat(pct);
    if (!Number.isFinite(p)) return;
    setVals((prev) => {
      const next = { ...prev };
      for (const { item, r } of inFilter)
        for (const f of fieldsOf(item))
          if (f.byPct && Number(r[f.key]) > 0) next[`${r.id}|${f.key}`] = round2(Number(r[f.key]) * (1 + p / 100));
      return next;
    });
  };
  const applyFill = (f: BoiPriceField) => {
    const v = (fill[f.key] ?? "").trim();
    if (!v) return;
    setVals((prev) => {
      const next = { ...prev };
      for (const { item, r } of inFilter) if (owns(item, f)) next[`${r.id}|${f.key}`] = v;
      return next;
    });
  };

  const downloadSheet = () => {
    const head = (value: string, fillColor?: string): XlsxCell => ({ value, bold: true, fill: fillColor ?? "D9E1F2", wrap: true });
    const numCell = (v: unknown): XlsxCell => ({ value: v === null || v === undefined || v === "" ? null : Number(v) });
    const sheetRows: XlsxCell[][] = [
      [
        head("Item"), head("Row"), head("Details"),
        ...fields.flatMap((f) => [head(`Current ${f.label}`), head(newHeader(f), "FFF2CC")]),
        head("Current List Date"), head(H_KEY),
      ],
      ...inFilter.map(({ item, r }) => {
        const def = BOI_PRICE_ITEMS[item];
        return [
          { value: def.title },
          { value: def.label(r) },
          { value: def.details(r) || null },
          ...fields.flatMap((f) => {
            const own = owns(item, f);
            const v = val(r.id, f.key);
            return [own ? numCell(r[f.key]) : { value: null }, own && v.trim() && !fieldProblem(f, v) ? numCell(parseNum(v)) : { value: null }];
          }),
          { value: dotDate(r[def.dateField] as string | null, "") || null },
          { value: `${item}|${r.id}` },
        ];
      }),
    ];
    const keyCol = 3 + fields.length * 2 + 1;
    const today = new Date().toISOString().slice(0, 10);
    downloadXlsx(`BOI-${TAB_TITLES[tab].replace(" ", "-")}-Prices-${today}.xlsx`, [
      {
        name: `${TAB_TITLES[tab]} Prices`.slice(0, 31),
        columnWidths: [14, 28, 22, ...fields.flatMap(() => [13, 13]), 14, 46],
        hiddenColumns: [keyCol],
        rows: sheetRows,
      },
    ]);
  };

  const uploadSheet = async (file: File) => {
    setUploadNote("");
    setUploadProblems([]);
    try {
      const sheet = await readXlsxRows(file);
      const norm = (s: string) => s.trim().toLowerCase();
      const headerAt = sheet.findIndex((row) => row.some((c) => norm(c) === norm(H_KEY)));
      const header = sheet[headerAt] ?? [];
      const cKey = header.findIndex((c) => norm(c) === norm(H_KEY));
      const cols = fields.map((f) => ({ f, c: header.findIndex((h) => norm(h) === norm(newHeader(f))) })).filter((x) => x.c >= 0);
      if (headerAt < 0 || cols.length === 0) {
        setUploadProblems([`This isn't the BOI Master ${TAB_TITLES[tab]} price sheet: download it from here, fill the New columns, and upload that file.`]);
        return;
      }
      const found: Record<string, string> = {};
      const bad: string[] = [];
      const rowsRead = new Set<string>();
      for (let i = headerAt + 1; i < sheet.length; i++) {
        const row = sheet[i] ?? [];
        const filled = cols.filter(({ c }) => (row[c] ?? "").trim() !== "");
        if (filled.length === 0) continue; // nothing new on this line: keeps its current prices
        const key = (row[cKey] ?? "").trim();
        const cut = key.indexOf("|");
        const id = cut < 0 ? "" : key.slice(cut + 1);
        const item = rowItem.get(id);
        if (!id || item !== key.slice(0, cut)) {
          bad.push(`Row ${i + 1}: this row is no longer in the BOI Master (deleted since the download?)`);
          continue;
        }
        for (const { f, c } of filled) {
          if (!owns(item, f)) continue;
          const v = (row[c] ?? "").trim();
          const p = fieldProblem(f, v);
          if (p) {
            bad.push(`Row ${i + 1}: ${f.label} "${v}" ${p}`);
            continue;
          }
          found[`${id}|${f.key}`] = round2(parseNum(v));
          rowsRead.add(id);
        }
      }
      const n = rowsRead.size;
      setVals((prev) => ({ ...prev, ...found }));
      setUploadProblems(bad);
      setUploadNote(n ? `Read new prices for ${n} row${n === 1 ? "" : "s"} from ${file.name}. Check them below, then Save.` : `No new prices found in ${file.name}.`);
      if (n) {
        setSearch("");
        setOnlyChanged(true);
      }
    } catch (e) {
      setUploadProblems([(e as Error).message || "Couldn't read this file."]);
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const payload = changed.map(({ item, r }) => ({
        item,
        id: r.id,
        prices: Object.fromEntries(
          fieldsOf(item)
            .filter((f) => val(r.id, f.key).trim() !== "")
            .map((f) => [f.key, String(parseNum(val(r.id, f.key)))]),
        ),
      }));
      const res = await saveBoiPriceUpdate(effectiveDate, payload);
      onSaved(res.updated, effectiveDate);
    } catch (err) {
      setSaveError((err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save the new prices.");
      setSaving(false);
    }
  };

  const canSave = !!effectiveDate && changed.length > 0 && problems.length === 0 && !saving;
  const colCount = 2 + fields.length + 2;
  const multiItem = items.length > 1;

  /** "Net price ₹16,299 +8.3%" per chart value that the new prices move. */
  const changeText = (line: Line) => {
    const def = BOI_PRICE_ITEMS[line.item];
    const now = merged(line);
    return def.series
      .map((s) => ({ s, a: s.value(now), b: s.value(line.r) }))
      .filter(({ a, b }) => a !== null && a !== b)
      .map(({ s, a, b }) => (
        <div key={s.label} className="text-[11.5px]">
          <span className="text-muted-foreground">{s.label}</span> <span className="font-mono">{money(a)}</span> <PricePct v={pctChange(a, b)} />
        </div>
      ));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="full" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Update {TAB_TITLES[tab]} prices</DialogTitle>
          <DialogDescription>
            Fill a new value on any row; blank keeps the current one. New prices become the ones the Commercial Summary
            suggests; the previous prices stay in each row&apos;s history.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {loadError && <Alert>{loadError}</Alert>}
          {!rowsByItem && !loadError && (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          )}
          {rowsByItem && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Search" htmlFor="bpu-search">
                  <Input id="bpu-search" type="search" placeholder="Drive, drawing no., size…" value={search} onChange={(e) => setSearch(e.target.value)} />
                </Field>
                <Field label="New price list effective date" required htmlFor="bpu-date">
                  <Input id="bpu-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
                </Field>
              </div>

              <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/40 p-3">
                {pctFields.length > 0 && (
                  <>
                    <div className="w-[110px]">
                      <Field label="Change %" htmlFor="bpu-pct">
                        <Input id="bpu-pct" type="number" step="any" placeholder="e.g. 5" value={pct} onChange={(e) => setPct(e.target.value)} />
                      </Field>
                    </div>
                    <Button variant="outline" onClick={applyPct} disabled={!inFilter.length || pct.trim() === ""}>
                      <Percent /> Apply to {pctFields.map((f) => f.label).join(" & ")} ({inFilter.length} row{inFilter.length === 1 ? "" : "s"})
                    </Button>
                  </>
                )}
                {fillFields.map((f) => (
                  <div key={f.key} className="flex items-end gap-2">
                    <span className="mx-1 hidden h-8 w-px bg-border sm:block" />
                    <div className="w-[110px]">
                      <Field label={f.label} htmlFor={`bpu-fill-${f.key}`}>
                        <Input
                          id={`bpu-fill-${f.key}`}
                          type="number"
                          step="any"
                          value={fill[f.key] ?? ""}
                          onChange={(e) => setFill((p) => ({ ...p, [f.key]: e.target.value }))}
                        />
                      </Field>
                    </div>
                    <Button variant="outline" onClick={() => applyFill(f)} disabled={!inFilter.length || !(fill[f.key] ?? "").trim()}>
                      Set for all {inFilter.length} rows
                    </Button>
                  </div>
                ))}
                <span className="mx-1 hidden h-8 w-px bg-border sm:block" />
                <Button variant="outline" onClick={downloadSheet} disabled={!inFilter.length}>
                  <Download /> Download Excel
                </Button>
                <Button variant="outline" onClick={() => fileRef.current?.click()}>
                  <Upload /> Upload Excel
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void uploadSheet(f);
                  }}
                />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                    <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />
                    Only rows with a new price
                  </label>
                  {changed.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => setVals({})}>
                      Clear new prices
                    </Button>
                  )}
                </div>
              </div>

              {uploadNote && <p className="text-[12.5px] text-foreground">{uploadNote}</p>}
              {uploadProblems.length > 0 && (
                <Alert className="text-[12.5px]">
                  <p className="font-medium">
                    {uploadProblems.length} value{uploadProblems.length === 1 ? "" : "s"} not taken from the file:
                  </p>
                  <ul className="mt-1 list-disc pl-5">
                    {uploadProblems.slice(0, 8).map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                    {uploadProblems.length > 8 && <li>+{uploadProblems.length - 8} more</li>}
                  </ul>
                </Alert>
              )}

              <div className="max-h-[50vh] overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className={TH}>Row</th>
                      <th className={TH}>Details</th>
                      {fields.map((f) => (
                        <th key={f.key} className={`${TH} text-right`}>
                          {f.label} <span className="font-normal normal-case">(current → new)</span>
                        </th>
                      ))}
                      <th className={TH}>Current list</th>
                      <th className={TH}>Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {shown.map((line) => {
                      const { item, r } = line;
                      const def = BOI_PRICE_ITEMS[item];
                      const problem = rowProblem(line);
                      const isNew = hasNew(line);
                      return (
                        <tr key={r.id} className={problem ? "bg-destructive/5" : isNew ? "bg-amber-50/60" : undefined}>
                          <td className={`${TD} font-mono text-foreground`}>
                            {def.label(r)}
                            {multiItem && <span className="ml-1.5 font-sans text-[11px] text-muted-foreground">{def.title}</span>}
                          </td>
                          <td className={`${TD} text-muted-foreground`}>{def.details(r) || "—"}</td>
                          {fields.map((f) => (
                            <td key={f.key} className={TD}>
                              {owns(item, f) && (
                                <div className="flex items-center justify-end gap-2">
                                  <span className="font-mono text-muted-foreground tabular-nums">{boiFieldText(f, r[f.key])}</span>
                                  <input
                                    className={`${INPUT} ${inputWidth(f)}`}
                                    inputMode="decimal"
                                    aria-label={`New ${f.label}, ${def.label(r)}`}
                                    value={val(r.id, f.key)}
                                    onChange={(e) => setVals((prev) => ({ ...prev, [`${r.id}|${f.key}`]: e.target.value }))}
                                  />
                                </div>
                              )}
                            </td>
                          ))}
                          <td className={`${TD} font-mono text-muted-foreground`}>{dotDate(r[def.dateField] as string | null, "Undated")}</td>
                          <td className={`${TD} whitespace-nowrap`}>
                            {problem ? <span className="text-[12px] text-destructive">{problem}</span> : isNew ? changeText(line) : ""}
                          </td>
                        </tr>
                      );
                    })}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={colCount} className="px-3 py-6 text-center text-muted-foreground">
                          {onlyChanged ? "No row has a new price yet." : "No rows match."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {saveError && (
            <Alert className="flex items-center gap-2 [&_svg]:size-4">
              <AlertIcon />
              <span>{saveError}</span>
            </Alert>
          )}
        </DialogBody>
        <DialogFooter className="justify-between">
          <p className="mr-auto text-[12.5px] text-muted-foreground">
            {problems.length > 0
              ? `${problems.length} row${problems.length === 1 ? "" : "s"} to fix before saving.`
              : changed.length === 0
                ? "No new prices yet."
                : !effectiveDate
                  ? `${changed.length} row${changed.length === 1 ? "" : "s"} with new prices — enter the effective date.`
                  : `${changed.length} row${changed.length === 1 ? "" : "s"} get new prices from ${dotDate(effectiveDate)}.`}
          </p>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave}>
            {saving && <Spinner size="sm" inline />}
            {saving ? "Saving…" : "Save new prices"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

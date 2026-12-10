"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Percent, Upload } from "lucide-react";

import {
  listGearboxRows,
  saveGearboxPriceUpdate,
  type GearboxMasterRow,
  type GearboxTableKey,
} from "../../services/gearboxMasterService";
import { downloadXlsx, type XlsxCell } from "../../lib/xlsx";
import { readXlsxRows } from "../../lib/xlsx-read";
import Spinner from "../../components/ui/Spinner";
import { AlertIcon } from "../../components/ui/adminIcons";
import { PricePct, dotDate, money, pctChange } from "../../components/ui/PriceTrendChart";
import { GEARBOX_LABELS } from "./GearboxPriceHistoryModal";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Alert, Field } from "@/components/shadcn/field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

const TH = "sticky top-0 z-[1] border-b border-border bg-muted px-2 py-2 text-left text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase";
const TD = "px-2 py-1.5 align-middle";
const NUM = `${TD} font-mono tabular-nums text-foreground text-right`;
const SELECT =
  "h-8 w-full rounded-md border border-input bg-card px-2 text-[12.5px] text-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30";
const RATE_INPUT = `${SELECT} w-[120px] text-right font-mono`;

const TABLES: GearboxTableKey[] = ["pbl", "ptl", "top-gear"];
// The sheet's column headers. Upload finds its columns by these names.
const H_KEY = "Row Key";
const H_NEW = "New Rate";

/** One model in one gearbox table, with all its rows (one per power rating × output RPM). */
interface ModelGroup {
  key: string;
  table: GearboxTableKey;
  model: string;
  gearBoxType: string | null;
  rows: GearboxMasterRow[];
}

function buildGroups(rowsByTable: Record<GearboxTableKey, GearboxMasterRow[]>): ModelGroup[] {
  const map = new Map<string, ModelGroup>();
  for (const table of TABLES) {
    for (const r of rowsByTable[table] ?? []) {
      const key = `${table}|${r.model}`;
      let g = map.get(key);
      if (!g) {
        g = { key, table, model: r.model, gearBoxType: r.gearBoxType, rows: [] };
        map.set(key, g);
      }
      g.rows.push(r);
    }
  }
  const n = (v: string | null) => (v === null ? Infinity : Number(v));
  for (const g of map.values()) {
    g.rows.sort((a, b) => n(a.powerRatingKw) - n(b.powerRatingKw) || Number(a.outputRpm) - Number(b.outputRpm));
  }
  return [...map.values()].sort(
    (a, b) => TABLES.indexOf(a.table) - TABLES.indexOf(b.table) || a.model.localeCompare(b.model, undefined, { numeric: true }),
  );
}

/** "0.37 – 7.5", or the one value when all are the same. */
const span = (vals: (string | null)[], fmt: (n: number) => string = String): string => {
  const ns = vals.filter((v): v is string => v !== null && v !== "").map(Number).filter(Number.isFinite);
  if (!ns.length) return "—";
  const lo = Math.min(...ns);
  const hi = Math.max(...ns);
  return lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`;
};
const numOrDash = (v: string | null) => (v === null || v === "" ? "—" : String(Number(v)));
const parseRate = (v: string): number => parseFloat(v.replace(/[,₹\s]/g, ""));
const round2 = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Gearbox Master → Update prices (user, 2026-12-11): new rates for PBL / PTL /
 * Top Gear without losing the old ones. A New rate box on every row; rows are
 * grouped under their model, and the model's line fills the same rate into all
 * its rows (then single rows can still be changed). Fill by typing, "Change all
 * by %", or the Excel download → fill → upload (one line per row). Saving makes
 * them the current rates for selection and keeps the previous rates in the history.
 */
export default function GearboxPriceUpdateModal({
  initialTable,
  onClose,
  onSaved,
}: {
  initialTable: GearboxTableKey;
  onClose: () => void;
  onSaved: (rows: number, effectiveDate: string) => void;
}) {
  const [rowsByTable, setRowsByTable] = useState<Record<GearboxTableKey, GearboxMasterRow[]> | null>(null);
  const [loadError, setLoadError] = useState("");
  const [table, setTable] = useState<GearboxTableKey | "">(initialTable);
  const [search, setSearch] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  // New rate per gearbox row id.
  const [rates, setRates] = useState<Record<string, string>>({});
  const [pct, setPct] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [uploadNote, setUploadNote] = useState("");
  const [uploadProblems, setUploadProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(TABLES.map((t) => listGearboxRows(t)))
      .then(([pbl, ptl, top]) => !cancelled && setRowsByTable({ pbl, ptl, "top-gear": top }))
      .catch(() => !cancelled && setLoadError("Couldn't load the gearbox rows."));
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(() => (rowsByTable ? buildGroups(rowsByTable) : []), [rowsByTable]);
  // Row id -> its table, for the Excel upload.
  const rowTable = useMemo(() => new Map(groups.flatMap((g) => g.rows.map((r) => [r.id, g.table] as const))), [groups]);

  const hasNew = (id: string) => !!rates[id]?.trim();
  const q = search.trim().toLowerCase();
  const inFilter = groups.filter((g) => (!table || g.table === table) && (!q || g.model.toLowerCase().includes(q)));
  const inFilterRows = inFilter.reduce((n, g) => n + g.rows.length, 0);
  const shown = inFilter
    .map((g) => ({ g, rows: onlyChanged ? g.rows.filter((r) => hasNew(r.id)) : g.rows }))
    .filter((x) => x.rows.length > 0);

  const problemOf = (r: GearboxMasterRow): string => {
    const v = rates[r.id];
    if (!v?.trim()) return "";
    if (!(parseRate(v) > 0)) return "Not a rate";
    if (effectiveDate && r.effectiveDate && effectiveDate < r.effectiveDate) return `Current list is newer (${dotDate(r.effectiveDate)})`;
    return "";
  };
  const changed = groups.flatMap((g) => g.rows.filter((r) => hasNew(r.id)).map((r) => ({ g, r })));
  const problems = changed.filter(({ r }) => problemOf(r));
  const changedModels = new Set(changed.map(({ g }) => g.key)).size;

  /** The model line's box: the rows' shared new rate, or null when they differ. */
  const groupValue = (g: ModelGroup): string | null => {
    const vals = g.rows.map((r) => rates[r.id] ?? "");
    return vals.every((v) => v === vals[0]) ? vals[0] : null;
  };
  const setGroup = (g: ModelGroup, value: string) =>
    setRates((prev) => {
      const next = { ...prev };
      for (const r of g.rows) next[r.id] = value;
      return next;
    });
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const applyPct = () => {
    const p = parseFloat(pct);
    if (!Number.isFinite(p)) return;
    setRates((prev) => {
      const next = { ...prev };
      for (const g of inFilter) for (const r of g.rows) if (Number(r.ratePerNos) > 0) next[r.id] = round2(Number(r.ratePerNos) * (1 + p / 100));
      return next;
    });
  };

  const downloadSheet = () => {
    const head = (value: string, fill?: string): XlsxCell => ({ value, bold: true, fill: fill ?? "D9E1F2", wrap: true });
    const sheetRows: XlsxCell[][] = [
      [
        head("Gearbox"), head("Model"), head("Gear Box Type"), head("Power Rating (kW)"), head("Output RPM"), head("Service Factor"),
        head("Current Rate"), head("Current Effective Date"), head(H_NEW, "FFF2CC"), head(H_KEY),
      ],
      ...inFilter.flatMap((g) =>
        g.rows.map((r) => [
          { value: GEARBOX_LABELS[g.table] },
          { value: r.model },
          { value: r.gearBoxType },
          { value: r.powerRatingKw === null ? null : Number(r.powerRatingKw) },
          { value: Number(r.outputRpm) },
          { value: r.serviceFactor === null ? null : Number(r.serviceFactor) },
          { value: r.ratePerNos === null ? null : Number(r.ratePerNos) },
          { value: dotDate(r.effectiveDate, "On record") },
          { value: hasNew(r.id) && parseRate(rates[r.id]) > 0 ? parseRate(rates[r.id]) : null },
          { value: `${g.table}|${r.id}` },
        ]),
      ),
    ];
    const today = new Date().toISOString().slice(0, 10);
    downloadXlsx(`Gearbox-Rates-${table ? GEARBOX_LABELS[table].replace(" ", "-") : "All"}-${today}.xlsx`, [
      { name: "Gearbox Rates", columnWidths: [10, 14, 16, 12, 11, 11, 12, 13, 12, 46], hiddenColumns: [9], rows: sheetRows },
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
      const cNew = header.findIndex((c) => norm(c) === norm(H_NEW));
      if (headerAt < 0 || cNew < 0) {
        setUploadProblems(["This isn't the Gearbox Master rate sheet: download it from here, fill New Rate, and upload that file."]);
        return;
      }
      const found: Record<string, string> = {};
      const bad: string[] = [];
      for (let i = headerAt + 1; i < sheet.length; i++) {
        const row = sheet[i] ?? [];
        const v = (row[cNew] ?? "").trim();
        if (!v) continue; // no new rate on this line: keeps its current one
        const key = (row[cKey] ?? "").trim();
        const cut = key.indexOf("|");
        const id = cut < 0 ? "" : key.slice(cut + 1);
        if (!id || rowTable.get(id) !== key.slice(0, cut)) {
          bad.push(`Row ${i + 1}: this gearbox row is no longer in the Gearbox Master (deleted since the download?)`);
          continue;
        }
        const n = parseRate(v);
        if (!(n > 0)) {
          bad.push(`Row ${i + 1}: "${v}" isn't a rate`);
          continue;
        }
        found[id] = round2(n);
      }
      const n = Object.keys(found).length;
      setRates((r) => ({ ...r, ...found }));
      setUploadProblems(bad);
      setUploadNote(n ? `Read new rates for ${n} row${n === 1 ? "" : "s"} from ${file.name}. Check them below, then Save.` : `No new rates found in ${file.name}.`);
      if (n) {
        setTable("");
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
      const items = changed.map(({ g, r }) => ({ table: g.table, id: r.id, ratePerNos: String(parseRate(rates[r.id])) }));
      const res = await saveGearboxPriceUpdate(effectiveDate, items);
      onSaved(res.updated, effectiveDate);
    } catch (err) {
      setSaveError((err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save the new rates.");
      setSaving(false);
    }
  };

  const canSave = !!effectiveDate && changed.length > 0 && problems.length === 0 && !saving;
  const allCollapsed = inFilter.length > 0 && inFilter.every((g) => collapsed.has(g.key));

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="full" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Update gearbox rates</DialogTitle>
          <DialogDescription>
            Fill a New rate on any row. Rows are grouped under their model: type in the model&apos;s line to give all its
            rows the same rate, then change single rows if needed. New rates become the current ones for selection; the
            previous rates stay in each row&apos;s history. A blank New rate keeps the current one.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {loadError && <Alert>{loadError}</Alert>}
          {!rowsByTable && !loadError && (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          )}
          {rowsByTable && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Gearbox" htmlFor="gpu-table">
                  <select id="gpu-table" className={SELECT} value={table} onChange={(e) => setTable(e.target.value as GearboxTableKey | "")}>
                    <option value="">All gearboxes</option>
                    {TABLES.map((t) => (
                      <option key={t} value={t}>
                        {GEARBOX_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Model" htmlFor="gpu-search">
                  <Input id="gpu-search" type="search" placeholder="e.g. M0222" value={search} onChange={(e) => setSearch(e.target.value)} />
                </Field>
                <Field label="New price list effective date" required htmlFor="gpu-date">
                  <Input id="gpu-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
                </Field>
              </div>

              <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="w-[120px]">
                  <Field label="Rate change %" htmlFor="gpu-pct">
                    <Input id="gpu-pct" type="number" step="any" placeholder="e.g. 5" value={pct} onChange={(e) => setPct(e.target.value)} />
                  </Field>
                </div>
                <Button variant="outline" onClick={applyPct} disabled={!inFilterRows || pct.trim() === ""}>
                  <Percent /> Apply to {inFilterRows} row{inFilterRows === 1 ? "" : "s"}
                </Button>
                <span className="mx-1 hidden h-8 w-px bg-border sm:block" />
                <Button variant="outline" onClick={downloadSheet} disabled={!inFilterRows}>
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
                    Only rows with a new rate
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!inFilter.length}
                    onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(inFilter.map((g) => g.key)))}
                  >
                    {allCollapsed ? "Expand all" : "Collapse all"}
                  </Button>
                  {changed.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => setRates({})}>
                      Clear new rates
                    </Button>
                  )}
                </div>
              </div>

              {uploadNote && <p className="text-[12.5px] text-foreground">{uploadNote}</p>}
              {uploadProblems.length > 0 && (
                <Alert className="text-[12.5px]">
                  <p className="font-medium">
                    {uploadProblems.length} line{uploadProblems.length === 1 ? "" : "s"} not taken from the file:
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
                      <th className={TH}>Gearbox</th>
                      <th className={TH}>Model</th>
                      <th className={TH}>Type</th>
                      <th className={`${TH} text-right`}>Power (kW)</th>
                      <th className={`${TH} text-right`}>Output RPM</th>
                      <th className={`${TH} text-right`}>Service factor</th>
                      <th className={`${TH} text-right`}>Current rate</th>
                      <th className={TH}>Current list</th>
                      <th className={TH}>New rate</th>
                      <th className={`${TH} text-right`}>Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(({ g, rows }) => {
                      const open = !collapsed.has(g.key);
                      const gv = groupValue(g);
                      const dates = new Set(g.rows.map((r) => r.effectiveDate ?? ""));
                      const nNew = g.rows.filter((r) => hasNew(r.id)).length;
                      const nBad = g.rows.filter((r) => problemOf(r)).length;
                      const currentRates = new Set(g.rows.map((r) => r.ratePerNos ?? ""));
                      return (
                        <Fragment key={g.key}>
                          <tr className="border-t border-border bg-muted/50">
                            <td className={TD}>
                              <button
                                type="button"
                                className="flex items-center gap-1 font-medium text-foreground"
                                onClick={() => toggle(g.key)}
                                aria-expanded={open}
                                aria-label={`${open ? "Collapse" : "Expand"} ${g.model}`}
                              >
                                {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                                {GEARBOX_LABELS[g.table]}
                              </button>
                            </td>
                            <td className={`${TD} font-mono font-semibold text-foreground`}>
                              {g.model}
                              <span className="ml-1.5 font-sans text-[11.5px] font-normal text-muted-foreground">
                                {g.rows.length} row{g.rows.length === 1 ? "" : "s"}
                              </span>
                            </td>
                            <td className={`${TD} text-muted-foreground`}>{g.gearBoxType ?? "—"}</td>
                            <td className={NUM}>{span(g.rows.map((r) => r.powerRatingKw))}</td>
                            <td className={NUM}>{span(g.rows.map((r) => r.outputRpm))}</td>
                            <td className={NUM}>{span(g.rows.map((r) => r.serviceFactor))}</td>
                            <td className={NUM}>{span(g.rows.map((r) => r.ratePerNos), money)}</td>
                            <td className={`${TD} font-mono text-muted-foreground`}>
                              {dates.size === 1 ? dotDate(g.rows[0].effectiveDate, "On record") : "Mixed"}
                            </td>
                            <td className={TD}>
                              <input
                                className={RATE_INPUT}
                                inputMode="decimal"
                                placeholder={gv === null ? "Mixed" : "All rows"}
                                aria-label={`New rate for all ${g.rows.length} rows of ${g.model}`}
                                title={`Fills the same new rate into all ${g.rows.length} rows of ${g.model}`}
                                value={gv ?? ""}
                                onChange={(e) => setGroup(g, e.target.value)}
                              />
                            </td>
                            <td className={`${TD} text-right whitespace-nowrap text-[12px]`}>
                              {nBad > 0 ? (
                                <span className="text-destructive">{nBad} to fix</span>
                              ) : gv && currentRates.size === 1 ? (
                                <PricePct v={pctChange(parseRate(gv), g.rows[0].ratePerNos)} />
                              ) : nNew > 0 ? (
                                <span className="text-muted-foreground">
                                  {nNew} of {g.rows.length} new
                                </span>
                              ) : (
                                ""
                              )}
                            </td>
                          </tr>
                          {open &&
                            rows.map((r) => {
                              const problem = problemOf(r);
                              const v = rates[r.id] ?? "";
                              return (
                                <tr
                                  key={r.id}
                                  className={`border-t border-border/60 ${problem ? "bg-destructive/5" : v.trim() ? "bg-amber-50/60" : ""}`}
                                >
                                  <td colSpan={3} />
                                  <td className={NUM}>{numOrDash(r.powerRatingKw)}</td>
                                  <td className={NUM}>{numOrDash(r.outputRpm)}</td>
                                  <td className={NUM}>{numOrDash(r.serviceFactor)}</td>
                                  <td className={NUM}>
                                    {r.ratePerNos === null ? <span className="text-muted-foreground">No rate</span> : money(r.ratePerNos)}
                                  </td>
                                  <td className={`${TD} font-mono text-muted-foreground`}>{dotDate(r.effectiveDate, "On record")}</td>
                                  <td className={TD}>
                                    <input
                                      className={RATE_INPUT}
                                      inputMode="decimal"
                                      aria-label={`New rate, ${g.model} ${numOrDash(r.powerRatingKw)} kW @ ${numOrDash(r.outputRpm)} RPM`}
                                      value={v}
                                      onChange={(e) => setRates((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                    />
                                  </td>
                                  <td className={`${TD} text-right whitespace-nowrap`}>
                                    {problem ? (
                                      <span className="text-[12px] text-destructive">{problem}</span>
                                    ) : v.trim() ? (
                                      <PricePct v={pctChange(parseRate(v), r.ratePerNos)} />
                                    ) : (
                                      ""
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                          {onlyChanged ? "No row has a new rate yet." : "No gearbox rows match."}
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
                ? "No new rates yet."
                : !effectiveDate
                  ? `${changed.length} row${changed.length === 1 ? "" : "s"} (${changedModels} model${changedModels === 1 ? "" : "s"}) with new rates — enter the effective date.`
                  : `${changed.length} row${changed.length === 1 ? "" : "s"} (${changedModels} model${changedModels === 1 ? "" : "s"}) get new rates from ${dotDate(effectiveDate)}.`}
          </p>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave}>
            {saving && <Spinner size="sm" inline />}
            {saving ? "Saving…" : "Save new rates"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useMemo, useRef, useState } from "react";
import { Download, Percent, Upload } from "lucide-react";

import { saveMotorPriceUpdate, type MotorMasterRow } from "../../services/motorMasterService";
import { downloadXlsx, type XlsxCell } from "../../lib/xlsx";
import { readXlsxRows } from "../../lib/xlsx-read";
import Spinner from "../../components/ui/Spinner";
import { AlertIcon } from "../../components/ui/adminIcons";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Alert, Field } from "@/components/shadcn/field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

const TH = "sticky top-0 z-[1] border-b border-border bg-muted px-2 py-2 text-left text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase";
const TD = "px-2 py-1.5 align-middle";
const NUM = `${TD} font-mono tabular-nums text-foreground text-right`;
const SELECT =
  "h-8 w-full rounded-md border border-input bg-card px-2 text-[12.5px] text-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30";

// The sheet's column headers. Upload finds its columns by these names.
const H_ID = "Motor ID";
const H_NEW_LP = "New LP";
const H_NEW_FINAL = "New Final";

type NewPrice = { lp: string; final: string };

/** "2026-05-22" -> "22.05.2026" (from the parts, so no time-zone shift). */
const dotDate = (v: string | null | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "—";
};
const money = (v: string | number | null | undefined): string => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—";
};
/** A typed / uploaded price → number, or NaN; "" stays blank. */
const parsePrice = (v: string): number => parseFloat(v.replace(/[,₹\s]/g, ""));
const round2 = (n: number) => String(Math.round(n * 100) / 100);

const byMotor = (a: MotorMasterRow, b: MotorMasterRow) =>
  String(a.brand ?? "").localeCompare(String(b.brand ?? "")) ||
  Number(a.motorKw) - Number(b.motorKw) ||
  Number(a.motorRpm) - Number(b.motorRpm) ||
  String(a.motorType ?? "").localeCompare(String(b.motorType ?? "")) ||
  String(a.frameSize ?? "").localeCompare(String(b.frameSize ?? ""));

/**
 * Motor Master → Update prices (user, 2026-12-11): new prices for a brand's
 * motors (or all) without losing the old ones. Fill the New LP / New Final
 * columns by typing, by "Change all by %", or by downloading the Excel,
 * filling it and uploading it back (rows matched by the hidden Motor ID).
 * Saving makes them the current prices (used by selection from then on) and
 * keeps the previous prices in the price history.
 */
export default function MotorPriceUpdateModal({
  rows,
  onClose,
  onSaved,
}: {
  rows: MotorMasterRow[];
  onClose: () => void;
  onSaved: (updated: MotorMasterRow[], effectiveDate: string) => void;
}) {
  const [brand, setBrand] = useState("");
  const [motorType, setMotorType] = useState("");
  const [rpm, setRpm] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [prices, setPrices] = useState<Record<string, NewPrice>>({});
  const [lpPct, setLpPct] = useState("");
  const [finalPct, setFinalPct] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const [uploadProblems, setUploadProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const options = (pick: (r: MotorMasterRow) => string | number | null) =>
    [...new Set(rows.map(pick).filter((v) => v !== null && v !== "").map(String))].sort((a, b) =>
      Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) - Number(b) : a.localeCompare(b),
    );
  const brands = useMemo(() => options((r) => r.brand), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const types = useMemo(() => options((r) => r.motorType), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const rpms = useMemo(() => options((r) => r.motorRpm), [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasNew = (id: string) => !!(prices[id]?.lp.trim() || prices[id]?.final.trim());
  // The motors the filters pick (what "Change all by %" and Download use).
  const inFilter = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            (!brand || r.brand === brand) &&
            (!motorType || r.motorType === motorType) &&
            (!rpm || String(r.motorRpm) === rpm),
        )
        .sort(byMotor),
    [rows, brand, motorType, rpm],
  );
  const shown = onlyChanged ? inFilter.filter((r) => hasNew(r.id)) : inFilter;

  /** What is wrong with a motor's new prices ("" = fine). */
  const problemOf = (r: MotorMasterRow): string => {
    const p = prices[r.id];
    if (!p || (!p.lp.trim() && !p.final.trim())) return "";
    const lp = p.lp.trim() ? parsePrice(p.lp) : Number(r.lpPrice);
    const final = p.final.trim() ? parsePrice(p.final) : Number(r.finalPrice);
    if ((p.lp.trim() && !(lp > 0)) || (p.final.trim() && !(final > 0))) return "Not a price";
    if (lp > 0 && final > 0 && final > lp) return "Final above LP";
    if (effectiveDate && r.effectiveDate && effectiveDate < r.effectiveDate)
      return `Current list is newer (${dotDate(r.effectiveDate)})`;
    return "";
  };
  const changed = rows.filter((r) => hasNew(r.id));
  const problems = changed.filter((r) => problemOf(r));

  const setPrice = (id: string, key: keyof NewPrice, value: string) =>
    setPrices((p) => ({ ...p, [id]: { lp: p[id]?.lp ?? "", final: p[id]?.final ?? "", [key]: value } }));

  const applyPct = () => {
    const lp = parseFloat(lpPct);
    const fin = finalPct.trim() === "" ? lp : parseFloat(finalPct);
    if (!Number.isFinite(lp) && !Number.isFinite(fin)) return;
    setPrices((p) => {
      const next = { ...p };
      for (const r of inFilter) {
        const curLp = Number(r.lpPrice);
        const curFinal = Number(r.finalPrice);
        next[r.id] = {
          lp: Number.isFinite(lp) && curLp > 0 ? round2(curLp * (1 + lp / 100)) : (next[r.id]?.lp ?? ""),
          final: Number.isFinite(fin) && curFinal > 0 ? round2(curFinal * (1 + fin / 100)) : (next[r.id]?.final ?? ""),
        };
      }
      return next;
    });
  };

  const downloadSheet = () => {
    const head = (value: string, fill?: string): XlsxCell => ({ value, bold: true, fill: fill ?? "D9E1F2", wrap: true });
    const cellNum = (v: string | null): XlsxCell => ({ value: v === null || v === "" ? null : Number(v) });
    const sheetRows: XlsxCell[][] = [
      [
        head("Brand"), head("Motor kW"), head("Motor HP"), head("RPM"), head("Motor Type"), head("Mounting"), head("Frame Size"),
        head("Current LP"), head("Current Final"), head("Current Effective Date"),
        head(H_NEW_LP, "FFF2CC"), head(H_NEW_FINAL, "FFF2CC"), head(H_ID),
      ],
      ...inFilter.map((r) => [
        { value: r.brand },
        cellNum(r.motorKw),
        cellNum(r.motorHp),
        { value: r.motorRpm },
        { value: r.motorType },
        { value: r.mounting },
        { value: r.frameSize },
        cellNum(r.lpPrice),
        cellNum(r.finalPrice),
        { value: dotDate(r.effectiveDate) },
        cellNum(prices[r.id]?.lp.trim() ? String(parsePrice(prices[r.id].lp)) : null),
        cellNum(prices[r.id]?.final.trim() ? String(parsePrice(prices[r.id].final)) : null),
        { value: r.id },
      ]),
    ];
    const today = new Date().toISOString().slice(0, 10);
    downloadXlsx(`Motor-Prices-${brand || "All-brands"}-${today}.xlsx`, [
      { name: "Motor Prices", columnWidths: [10, 9, 9, 7, 11, 10, 16, 12, 12, 12, 12, 12, 38], hiddenColumns: [12], rows: sheetRows },
    ]);
  };

  const uploadSheet = async (file: File) => {
    setUploadNote("");
    setUploadProblems([]);
    try {
      const sheet = await readXlsxRows(file);
      const norm = (s: string) => s.trim().toLowerCase();
      const headerAt = sheet.findIndex((row) => row.some((c) => norm(c) === norm(H_ID)));
      const header = sheet[headerAt] ?? [];
      const col = (name: string) => header.findIndex((c) => norm(c) === norm(name));
      const [cId, cLp, cFinal] = [col(H_ID), col(H_NEW_LP), col(H_NEW_FINAL)];
      if (headerAt < 0 || cLp < 0 || cFinal < 0) {
        setUploadProblems(["This isn't the Motor Master price sheet: download it from here, fill New LP / New Final, and upload that file."]);
        return;
      }
      const found: Record<string, NewPrice> = {};
      const bad: string[] = [];
      for (let i = headerAt + 1; i < sheet.length; i++) {
        const row = sheet[i] ?? [];
        const id = (row[cId] ?? "").trim();
        const lp = (row[cLp] ?? "").trim();
        const final = (row[cFinal] ?? "").trim();
        if (!id && !lp && !final) continue;
        if (!lp && !final) continue; // no new price on this row: keeps its current one
        if (!byId.has(id)) {
          bad.push(`Row ${i + 1}: motor not found in the Motor Master (was the Motor ID column changed?)`);
          continue;
        }
        const lpN = lp ? parsePrice(lp) : NaN;
        const finalN = final ? parsePrice(final) : NaN;
        if ((lp && !(lpN > 0)) || (final && !(finalN > 0))) {
          bad.push(`Row ${i + 1}: "${lp || final}" isn't a price`);
          continue;
        }
        found[id] = { lp: lp ? round2(lpN) : "", final: final ? round2(finalN) : "" };
      }
      const n = Object.keys(found).length;
      setPrices((p) => ({ ...p, ...found }));
      setUploadProblems(bad);
      setUploadNote(n ? `Read new prices for ${n} motor${n === 1 ? "" : "s"} from ${file.name}. Check them below, then Save.` : `No new prices found in ${file.name}.`);
      if (n) {
        // Show what came in, whichever brand it is.
        setBrand("");
        setMotorType("");
        setRpm("");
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
      const items = changed.map((r) => ({
        id: r.id,
        lpPrice: prices[r.id]?.lp.trim() ? String(parsePrice(prices[r.id].lp)) : "",
        finalPrice: prices[r.id]?.final.trim() ? String(parsePrice(prices[r.id].final)) : "",
      }));
      const res = await saveMotorPriceUpdate(effectiveDate, items);
      onSaved(res.rows, effectiveDate);
    } catch (err) {
      setSaveError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save the new prices.",
      );
      setSaving(false);
    }
  };

  const canSave = !!effectiveDate && changed.length > 0 && problems.length === 0 && !saving;

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="full" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Update motor prices</DialogTitle>
          <DialogDescription>
            New prices become the current ones for selection; the previous prices stay in each motor&apos;s price history.
            A blank New price keeps the current one.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Brand" htmlFor="mpu-brand">
              <select id="mpu-brand" className={SELECT} value={brand} onChange={(e) => setBrand(e.target.value)}>
                <option value="">All brands</option>
                {brands.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </Field>
            <Field label="Motor type" htmlFor="mpu-type">
              <select id="mpu-type" className={SELECT} value={motorType} onChange={(e) => setMotorType(e.target.value)}>
                <option value="">All types</option>
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="RPM" htmlFor="mpu-rpm">
              <select id="mpu-rpm" className={SELECT} value={rpm} onChange={(e) => setRpm(e.target.value)}>
                <option value="">All RPM</option>
                {rpms.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <Field label="New price list effective date" required htmlFor="mpu-date">
              <Input id="mpu-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
            </Field>
          </div>

          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <div className="w-[110px]">
              <Field label="LP change %" htmlFor="mpu-lp-pct">
                <Input id="mpu-lp-pct" type="number" step="any" placeholder="e.g. 5" value={lpPct} onChange={(e) => setLpPct(e.target.value)} />
              </Field>
            </div>
            <div className="w-[130px]">
              <Field label="Final change %" htmlFor="mpu-final-pct">
                <Input id="mpu-final-pct" type="number" step="any" placeholder="same as LP" value={finalPct} onChange={(e) => setFinalPct(e.target.value)} />
              </Field>
            </div>
            <Button variant="outline" onClick={applyPct} disabled={!inFilter.length || (lpPct.trim() === "" && finalPct.trim() === "")}>
              <Percent /> Apply to {inFilter.length} motor{inFilter.length === 1 ? "" : "s"}
            </Button>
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
            <label className="ml-auto flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
              <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />
              Only motors with a new price
            </label>
            {changed.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setPrices({})}>
                Clear new prices
              </Button>
            )}
          </div>

          {uploadNote && <p className="text-[12.5px] text-foreground">{uploadNote}</p>}
          {uploadProblems.length > 0 && (
            <Alert className="text-[12.5px]">
              <p className="font-medium">
                {uploadProblems.length} row{uploadProblems.length === 1 ? "" : "s"} not taken from the file:
              </p>
              <ul className="mt-1 list-disc pl-5">
                {uploadProblems.slice(0, 8).map((p) => (
                  <li key={p}>{p}</li>
                ))}
                {uploadProblems.length > 8 && <li>+{uploadProblems.length - 8} more</li>}
              </ul>
            </Alert>
          )}

          <div className="max-h-[48vh] overflow-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr>
                  <th className={TH}>Brand</th>
                  <th className={`${TH} text-right`}>kW</th>
                  <th className={`${TH} text-right`}>RPM</th>
                  <th className={TH}>Type</th>
                  <th className={TH}>Frame</th>
                  <th className={`${TH} text-right`}>Current LP</th>
                  <th className={`${TH} text-right`}>Current Final</th>
                  <th className={TH}>Current list</th>
                  <th className={TH}>New LP</th>
                  <th className={TH}>New Final</th>
                  <th className={`${TH} text-right`}>Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((r) => {
                  const p = prices[r.id];
                  const problem = problemOf(r);
                  const nf = p?.final.trim() ? parsePrice(p.final) : NaN;
                  const nl = p?.lp.trim() ? parsePrice(p.lp) : NaN;
                  // Final price change, else LP change.
                  const base = Number.isFinite(nf) ? Number(r.finalPrice) : Number(r.lpPrice);
                  const now = Number.isFinite(nf) ? nf : nl;
                  const pct = base > 0 && Number.isFinite(now) ? (now / base - 1) * 100 : null;
                  return (
                    <tr key={r.id} className={problem ? "bg-destructive/5" : hasNew(r.id) ? "bg-amber-50/60" : undefined}>
                      <td className={`${TD} font-medium text-foreground`}>{r.brand ?? "—"}</td>
                      <td className={NUM}>{r.motorKw === null ? "—" : Number(r.motorKw)}</td>
                      <td className={NUM}>{r.motorRpm ?? "—"}</td>
                      <td className={TD}>{r.motorType ?? "—"}</td>
                      <td className={`${TD} font-mono`}>{r.frameSize ?? "—"}</td>
                      <td className={NUM}>{money(r.lpPrice)}</td>
                      <td className={NUM}>{money(r.finalPrice)}</td>
                      <td className={`${TD} font-mono text-muted-foreground`}>{dotDate(r.effectiveDate)}</td>
                      <td className={TD}>
                        <input
                          className={`${SELECT} w-[110px] text-right font-mono`}
                          inputMode="decimal"
                          aria-label="New LP"
                          value={p?.lp ?? ""}
                          onChange={(e) => setPrice(r.id, "lp", e.target.value)}
                        />
                      </td>
                      <td className={TD}>
                        <input
                          className={`${SELECT} w-[110px] text-right font-mono`}
                          inputMode="decimal"
                          aria-label="New Final"
                          value={p?.final ?? ""}
                          onChange={(e) => setPrice(r.id, "final", e.target.value)}
                        />
                      </td>
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        {problem ? (
                          <span className="text-[12px] text-destructive">{problem}</span>
                        ) : pct === null ? (
                          ""
                        ) : (
                          <span className={`font-mono ${pct > 0 ? "text-amber-700" : pct < 0 ? "text-emerald-700" : "text-muted-foreground"}`}>
                            {pct > 0 ? "+" : ""}
                            {pct.toFixed(1)}%
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                      {onlyChanged ? "No motor has a new price yet." : "No motors match these filters."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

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
                  ? `${changed.length} motor${changed.length === 1 ? "" : "s"} with new prices — enter the effective date.`
                  : `${changed.length} motor${changed.length === 1 ? "" : "s"} get new prices from ${dotDate(effectiveDate)}.`}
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

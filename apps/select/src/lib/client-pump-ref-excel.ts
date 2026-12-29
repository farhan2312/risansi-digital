// Client Quoted Prices > Pump > Export Excel (user, 2026-12-22): the client's pump prices
// quoted from the portal laid out like the SharePoint "Client Pump Price Ref" sheets - one
// row per tag of each saved version (Save Version, the client track), oldest first, with
// the columns of those sheets the portal has: quotation, pump type, liquid, model, duty,
// motor, pump speed, P&A / BOI as listed, the discount and the quoted prices. Client-safe.
import { DRIVE_GROUP_LABEL, SPARE_GROUP, boiTotal, isDriveGroup } from "./commercial";
import { discountOf } from "./commercial-offer";
import type { ClientQuoteHistory } from "./client-quotes";
import type { XlsxCell, XlsxSheet } from "./xlsx";
import { pumpTypeLabel } from "./pump-type";

// The SharePoint sheets' colours.
const TITLE = "FCE4D6";
const HEAD = "B7DEE8";

/** dd-mm-yyyy (IST) - the sheets' date. */
const dmy = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(d).replace(/\//g, "-");
/** dd.mm.yyyy (IST), as the quotations print it. */
const dotDay = (iso: string) => dmy(new Date(iso)).replace(/-/g, ".");
/** "15 kW" -> 15, "320 RPM" -> 320; as typed when not a plain number. */
const bare = (s: string | undefined, unit: RegExp): string | number | null => {
  const v = (s ?? "").replace(unit, "").trim();
  if (!v) return null;
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : v;
};

const COLUMNS: { label: string; width: number; align?: XlsxCell["align"] }[] = [
  { label: "CLIENT CODE", width: 12, align: "center" },
  { label: "SUBMITTED TO", width: 26 },
  { label: "QT. NO.", width: 28 },
  { label: "QT. DATE", width: 11, align: "center" },
  { label: "QT. VER", width: 7, align: "center" },
  { label: "ENQUIRY NO.", width: 18, align: "center" },
  { label: "TAG", width: 14 },
  { label: "PUMP TYPE", width: 11, align: "center" },
  { label: "LIQUID / APPLICATION", width: 20, align: "center" },
  { label: "PUMP MODEL", width: 24, align: "center" },
  { label: "DRIVE", width: 15, align: "center" },
  { label: "QTY", width: 6, align: "center" },
  { label: "CAPACITY", width: 13, align: "center" },
  { label: "HEAD", width: 11, align: "center" },
  { label: "MOTOR kW", width: 9, align: "center" },
  { label: "PUMP RPM", width: 9, align: "center" },
  { label: "P&A PRICE", width: 12, align: "right" },
  { label: "BOI PRICE", width: 12, align: "right" },
  { label: "DIS (%)", width: 14, align: "center" },
  { label: "QUOTED UNIT PRICE", width: 13, align: "right" },
  { label: "SUB-TOTAL", width: 13, align: "right" },
  { label: "REMARKS", width: 22 },
];

/** The workbook's file name: the client and today's date. */
export const clientPumpRefFileName = (clientName: string, now = new Date()) =>
  `${clientName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()}_PUMP PRICE REF_${dmy(now)}.xlsx`;

/** The sheet, or null when the client has no saved pump version to show. */
export function clientPumpRefSheet(history: ClientQuoteHistory, now = new Date()): XlsxSheet | null {
  const versions = history.quotations
    .filter((q) => q.info.driveGroup !== SPARE_GROUP)
    .flatMap((q) => q.info.versions.filter((v) => v.track === "client" && v.createdAt).map((v) => ({ q, v })))
    .sort((a, b) => (a.v.createdAt ?? "").localeCompare(b.v.createdAt ?? "") || a.q.info.number.localeCompare(b.q.info.number));
  if (!versions.some(({ v }) => v.snapshot.tags.length)) return null;

  const rows: XlsxCell[][] = [];
  rows.push([{ value: `${history.client.name.toUpperCase()} VER DT ${dmy(now)}`, bold: true, align: "center", fill: TITLE, colSpan: COLUMNS.length, rowHeight: 22 }]);
  rows.push(COLUMNS.map((c) => ({ value: c.label, bold: true, align: "center", wrap: true, fill: HEAD, rowHeight: 30 })));

  for (const { q, v } of versions) {
    const snap = v.snapshot;
    const d = discountOf(snap.offer);
    const dis = [d.paPct > 0 ? (d.boiPct > 0 ? `P&A ${d.paPct}%` : `${d.paPct}%`) : "", d.boiPct > 0 ? `BOI ${d.boiPct}%` : ""].filter(Boolean).join(" · ");
    const remarks = snap.fx ? `Quoted in USD @ ${snap.fx.rate} (prices here in INR)` : "";
    for (const t of snap.tags) {
      const duty = t.tagId ? history.tagDuty?.[t.tagId] : undefined;
      const boi = boiTotal({ ...t.prices, others: t.prices.others ?? [] });
      const values: (string | number | null)[] = [
        history.client.code ?? q.info.clientCode ?? null,
        q.info.clientName ?? history.client.name,
        q.info.erpNumber ?? q.info.number,
        dotDay(v.createdAt!),
        `V${v.version}`,
        q.projectCode,
        t.tagName || null,
        pumpTypeLabel(t.tech?.pumpType) || null,
        t.tech?.liquid || null,
        t.productCode ?? t.model ?? null,
        isDriveGroup(q.info.driveGroup) ? DRIVE_GROUP_LABEL[q.info.driveGroup] : null,
        t.quantity,
        duty?.capacity ?? null,
        duty?.head ?? null,
        bare(t.tech?.motorKw, /\s*kw$/i),
        bare(t.tech?.pumpSpeed, /\s*rpm$/i),
        t.prices.paPrice ?? null,
        boi > 0 ? boi : null,
        dis || null,
        t.unit,
        t.sub,
        remarks || null,
      ];
      rows.push(values.map((value, i) => ({ value, align: COLUMNS[i].align })));
    }
  }

  return { name: "Pump Price Ref", columnWidths: COLUMNS.map((c) => c.width), rows };
}

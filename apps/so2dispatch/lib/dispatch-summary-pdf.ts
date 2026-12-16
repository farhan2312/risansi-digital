import "server-only";
// The month-wise Pump & Spare dispatch summary as a PDF (A4 landscape): the
// period's headline figures, the month table, monthly charts, then the clients
// and zones dispatched to. The Dashboard's has rupee values and client names;
// the Dispatch Plan's quantities only (no value, no client).

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { sanitize } from "@/lib/pdf-text";
import { CONTENT, Layout, MARGIN, MUTED, NAVY, PAGE, RULE, TILE, WHITE, istStamp, type Cell } from "@/lib/audit-report-pdf";
import {
  DISPATCH_KINDS,
  KIND_LABEL,
  addFigures,
  fmtNum,
  inrAxis,
  monthLabel,
  niceAxis,
  onTimePct,
  type DispatchSummary,
  type KindFigures,
  type RankRow,
} from "@/lib/dispatch-summary-shared";

export type DispatchSummaryMeta = { generatedBy: string };

/** The chart colours: Pump and Spare (the app's first two series colours). */
const PUMP = rgb(0x2a / 255, 0x78 / 255, 0xd6 / 255);
const SPARE = rgb(0xeb / 255, 0x68 / 255, 0x34 / 255);
const GRID = rgb(0.925, 0.937, 0.953);
const AXIS = rgb(0.83, 0.86, 0.9);

/** Rupees in short, as the PDF's font has them: Rs. 1.23 Cr, Rs. 45.60 L. */
function rs(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `Rs. ${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `Rs. ${(n / 1e5).toFixed(2)} L`;
  return `Rs. ${fmtNum(n)}`;
}
const pct = (f: KindFigures) => {
  const p = onTimePct(f);
  return p === null ? "—" : `${p}%`;
};
const days = (f: KindFigures) => (f.avgDays === null ? "—" : `${Math.round(f.avgDays)} d`);

/**
 * Bars by month on a common baseline: one bar a series per month, side by
 * side, with a 2pt gap; the axis labelled on the left, the months beneath.
 */
function barChart(
  L: Layout,
  font: PDFFont,
  bold: PDFFont,
  box: { x: number; y: number; w: number; h: number },
  title: string,
  months: string[],
  series: { label: string; color: ReturnType<typeof rgb>; values: number[] }[],
  axis: (n: number) => string
) {
  const page = L.page;
  page.drawText(sanitize(title, bold), { x: box.x, y: box.y - 10, size: 9.5, font: bold, color: NAVY });
  // Legend, top right: a swatch and the name of each series.
  if (series.length > 1) {
    let lx = box.x + box.w;
    for (const s of [...series].reverse()) {
      const w = font.widthOfTextAtSize(s.label, 7.5);
      lx -= w;
      page.drawText(s.label, { x: lx, y: box.y - 9.5, size: 7.5, font, color: MUTED });
      lx -= 11;
      page.drawRectangle({ x: lx, y: box.y - 9.5, width: 8, height: 7, color: s.color });
      lx -= 12;
    }
  }
  const labelW = 52;
  const plot = { x: box.x + labelW, y: box.y - box.h + 16, w: box.w - labelW, h: box.h - 34 };
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const { top, step } = niceAxis(max);
  for (let v = 0; v <= top + 1e-9; v += step) {
    const gy = plot.y + (v / top) * plot.h;
    page.drawLine({ start: { x: plot.x, y: gy }, end: { x: plot.x + plot.w, y: gy }, thickness: v === 0 ? 0.8 : 0.4, color: v === 0 ? AXIS : GRID });
    const t = sanitize(axis(v), font);
    page.drawText(t, { x: plot.x - 4 - font.widthOfTextAtSize(t, 6.5), y: gy - 2.2, size: 6.5, font, color: MUTED });
  }
  const group = plot.w / Math.max(1, months.length);
  const inner = Math.min(group * 0.72, 18 * series.length + 2 * (series.length - 1));
  const barW = (inner - 2 * (series.length - 1)) / series.length;
  months.forEach((m, i) => {
    const gx = plot.x + i * group + (group - inner) / 2;
    series.forEach((s, k) => {
      const v = s.values[i] ?? 0;
      if (v <= 0) return;
      page.drawRectangle({ x: gx + k * (barW + 2), y: plot.y, width: barW, height: Math.max(0.8, (v / top) * plot.h), color: s.color });
    });
    const lab = monthLabel(m, true);
    page.drawText(lab, { x: plot.x + i * group + group / 2 - font.widthOfTextAtSize(lab, 6.5) / 2, y: plot.y - 10, size: 6.5, font, color: MUTED });
  });
}

export async function buildDispatchSummaryPdf(data: DispatchSummary, meta: DispatchSummaryMeta): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Month-wise Dispatch Summary");
  pdf.setAuthor("Risansi SO to Dispatch");
  pdf.setCreationDate(new Date(data.generatedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = new Layout(pdf, font, bold);
  const period = `${monthLabel(data.from)} – ${monthLabel(data.to)}`;
  const { pump, spare } = data.totals;
  const all = addFigures(pump, spare);
  // The Dashboard's has rupee values and client names; the Dispatch Plan's, quantities only.
  const valued = data.valued;

  // --- title band -----------------------------------------------------------
  const band = 58;
  L.page.drawRectangle({ x: 0, y: PAGE.h - band, width: PAGE.w, height: band, color: NAVY });
  L.text("Month-wise Dispatch Summary", MARGIN, PAGE.h - 34, { size: 19, font: bold, color: WHITE });
  L.text(`Risansi · SO to Dispatch · ${valued ? "Dashboard" : "Dispatch Plan"} · Pump & Spare`, MARGIN, PAGE.h - 48, {
    size: 8.5,
    color: rgb(0.78, 0.83, 0.92),
  });
  const right = `As of ${istStamp(data.generatedAt)} IST`;
  L.text(right, PAGE.w - MARGIN - font.widthOfTextAtSize(sanitize(right, font), 8.5), PAGE.h - 34, { size: 8.5, color: WHITE });
  L.y = PAGE.h - band - 18;

  const facts: [string, string][] = [
    ["Period", period],
    ["Generated by", meta.generatedBy],
    ["A dispatch", "An invoice or challan with its Dispatch Date in the month"],
    ["Pump / Spare", "By the SO's Order Type"],
    valued ? ["Value", "Invoice value as entered on each invoice; challans apart"] : ["Quantity", "As invoiced: pumps on a Pump SO, items on a Spare SO"],
    ["On time", "Dispatched on or before the SO's Dispatch Target"],
  ];
  facts.forEach(([k, v], i) => {
    const x = MARGIN + (i % 2) * (CONTENT / 2);
    const y = L.y - Math.floor(i / 2) * 14;
    L.text(k.toUpperCase(), x, y, { size: 7, font: bold, color: MUTED });
    L.text(v, x + 80, y, { size: 9 });
  });
  L.y -= 52;

  // --- headline numbers -------------------------------------------------------
  const tiles: [string, string][] = valued
    ? [
        ["Pumps dispatched", fmtNum(pump.qty)],
        ["Pump value", rs(pump.value)],
        ["Spare value", rs(spare.value)],
        ["Total value", rs(all.value)],
        ["Dispatches", fmtNum(all.dispatches)],
        ["SOs fully dispatched", fmtNum(all.fullyDispatched)],
        ["On time", pct(all)],
      ]
    : [
        ["Pumps dispatched", fmtNum(pump.qty)],
        ["Spare quantity", fmtNum(spare.qty)],
        ["Dispatches", fmtNum(all.dispatches)],
        ["SOs dispatched", fmtNum(all.sos)],
        ["SOs fully dispatched", fmtNum(all.fullyDispatched)],
        ["On time", pct(all)],
        ["Avg SO to dispatch", days(all)],
      ];
  const gap = 6;
  const tileW = (CONTENT - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value], i) => {
    const x = MARGIN + i * (tileW + gap);
    L.page.drawRectangle({ x, y: L.y - 50, width: tileW, height: 50, color: TILE });
    L.page.drawRectangle({ x, y: L.y - 50, width: 3, height: 50, color: NAVY });
    L.text(value, x + 10, L.y - 25, { size: 13, font: bold, color: NAVY });
    L.text(label.toUpperCase(), x + 10, L.y - 40, { size: 6.5, font: bold, color: MUTED });
  });
  L.y -= 64;

  // --- the month table ----------------------------------------------------------
  const valuedRow = (label: string, p: KindFigures, s: KindFigures): Cell[] => {
    const t = addFigures(p, s);
    return [
      label,
      fmtNum(p.dispatches),
      fmtNum(p.sos),
      fmtNum(p.qty),
      rs(p.value),
      fmtNum(s.dispatches),
      fmtNum(s.sos),
      fmtNum(s.qty),
      rs(s.value),
      t.challans ? [fmtNum(t.challans), rs(t.challanValue)] : "—",
      rs(t.value),
      fmtNum(t.fullyDispatched),
      pct(t),
    ];
  };
  const qtyRow = (label: string, p: KindFigures, s: KindFigures): Cell[] => {
    const t = addFigures(p, s);
    return [
      label,
      fmtNum(p.dispatches),
      fmtNum(p.sos),
      fmtNum(p.qty),
      fmtNum(s.dispatches),
      fmtNum(s.sos),
      fmtNum(s.qty),
      fmtNum(t.dispatches),
      t.challans ? fmtNum(t.challans) : "—",
      fmtNum(t.fullyDispatched),
      pct(t),
      days(t),
    ];
  };
  const r = (label: string, width: number) => ({ label, width, align: "right" as const });
  L.section(
    "Month by month",
    valued ? "Pump and Spare: dispatches, SOs, quantity and invoice value" : "Pump and Spare: dispatches, SOs and quantity",
    valued
      ? [
          { label: "Month", width: 62 },
          r("Pump disp.", 50),
          r("Pump SOs", 48),
          r("Pumps", 46),
          r("Pump value", 72),
          r("Spare disp.", 52),
          r("Spare SOs", 50),
          r("Spare qty", 50),
          r("Spare value", 72),
          r("Challans", 70),
          r("Total value", 76),
          r("Fully disp.", 62),
          r("On time", 60),
        ]
      : [
          { label: "Month", width: 80 },
          r("Pump disp.", 62),
          r("Pump SOs", 60),
          r("Pumps", 60),
          r("Spare disp.", 64),
          r("Spare SOs", 62),
          r("Spare qty", 64),
          r("Total disp.", 66),
          r("Challans", 60),
          r("Fully disp.", 64),
          r("On time", 58),
          r("Avg SO to disp.", 70),
        ],
    [
      ...data.months.map((m) => (valued ? valuedRow : qtyRow)(monthLabel(m.month), m.pump, m.spare)),
      (valued ? valuedRow : qtyRow)("Total", pump, spare),
    ],
    { empty: "Nothing dispatched in this period." }
  );

  // --- the charts, side by side ----------------------------------------------------
  const chartH = 190;
  L.ensure(chartH + 20);
  L.y -= 6;
  const half = (CONTENT - 24) / 2;
  const months = data.months.map((m) => m.month);
  const both = (pick: (f: KindFigures) => number) => [
    { label: "Pump", color: PUMP, values: data.months.map((m) => pick(m.pump)) },
    { label: "Spare", color: SPARE, values: data.months.map((m) => pick(m.spare)) },
  ];
  if (valued) {
    barChart(L, font, bold, { x: MARGIN, y: L.y, w: half, h: chartH }, "Invoice value by month", months, both((f) => f.value), (n) =>
      inrAxis(n, "Rs. ")
    );
  } else {
    barChart(L, font, bold, { x: MARGIN, y: L.y, w: half, h: chartH }, "Dispatches by month", months, both((f) => f.dispatches), fmtNum);
  }
  barChart(
    L,
    font,
    bold,
    { x: MARGIN + half + 24, y: L.y, w: half, h: chartH },
    "Pumps dispatched by month",
    months,
    [{ label: "Pumps", color: PUMP, values: data.months.map((m) => m.pump.qty) }],
    fmtNum
  );
  L.y -= chartH + 12;
  L.page.drawLine({ start: { x: MARGIN, y: L.y }, end: { x: MARGIN + CONTENT, y: L.y }, thickness: 0.4, color: RULE });
  L.y -= 4;

  // --- Pump and Spare side figures ---------------------------------------------------
  const kinds = [...DISPATCH_KINDS.map((k) => [k, data.totals[k]] as const), ["all", all] as const];
  L.section(
    "Pump and Spare over the period",
    period,
    valued
      ? [
          { label: "", width: 90 },
          r("Dispatches", 70),
          r("SOs", 60),
          r("Quantity", 70),
          r("Invoice value", 100),
          r("Challans", 100),
          r("Fully dispatched", 90),
          r("On time", 80),
          r("Avg SO to dispatch", 110),
        ]
      : [
          { label: "", width: 130 },
          r("Dispatches", 90),
          r("SOs", 80),
          r("Quantity", 90),
          r("Challans", 90),
          r("Fully dispatched", 100),
          r("On time", 80),
          r("Avg SO to dispatch", 110),
        ],
    kinds.map(([k, f]) => [
      k === "all" ? "Total" : KIND_LABEL[k],
      fmtNum(f.dispatches),
      fmtNum(f.sos),
      k === "all" ? "—" : fmtNum(f.qty),
      ...(valued ? [rs(f.value), f.challans ? `${fmtNum(f.challans)} · ${rs(f.challanValue)}` : "—"] : [f.challans ? fmtNum(f.challans) : "—"]),
      fmtNum(f.fullyDispatched),
      pct(f),
      days(f),
    ])
  );

  // --- clients (Dashboard only) and zones ---------------------------------------------
  const ranking = (title: string, head: string, kind: (typeof DISPATCH_KINDS)[number], rows: RankRow[], limit?: number) => {
    const shown = limit ? rows.slice(0, limit) : rows;
    const measure = (row: RankRow) => (valued ? row.value : row.qty);
    const most = Math.max(1, ...shown.map(measure));
    const unit = kind === "pump" ? "Pumps" : "Qty";
    L.section(
      title,
      `${KIND_LABEL[kind]} · by ${valued ? "invoice value" : "quantity"}${limit && rows.length > limit ? ` · top ${limit} of ${rows.length}` : ""}`,
      valued
        ? [{ label: head, width: 280 }, r("SOs", 50), r(unit, 60), r("Invoice value", 90), { label: "", width: 290 }]
        : [{ label: head, width: 280 }, r("SOs", 70), r(unit, 80), { label: "", width: 340 }],
      shown.map((row) =>
        valued
          ? [row.label, fmtNum(row.sos), fmtNum(row.qty), rs(row.value), { bar: measure(row) / most, label: "" }]
          : [row.label, fmtNum(row.sos), fmtNum(row.qty), { bar: measure(row) / most, label: "" }]
      ),
      { empty: `No ${KIND_LABEL[kind].toLowerCase()} dispatch in this period.` }
    );
  };
  if (valued) for (const k of DISPATCH_KINDS) ranking("Top clients", "Client", k, data.clients[k], 10);
  for (const k of DISPATCH_KINDS) ranking("By zone", "Zone", k, data.zones[k]);

  // --- footer ------------------------------------------------------------------------
  const pages = pdf.getPages();
  pages.forEach((page, i) => {
    page.drawLine({ start: { x: MARGIN, y: MARGIN + 12 }, end: { x: PAGE.w - MARGIN, y: MARGIN + 12 }, thickness: 0.5, color: RULE });
    page.drawText(sanitize(`Month-wise Dispatch Summary · ${period} · ${istStamp(data.generatedAt)} IST · Confidential`, font), {
      x: MARGIN,
      y: MARGIN,
      size: 7.5,
      font,
      color: MUTED,
    });
    const label = `Page ${i + 1} of ${pages.length}`;
    page.drawText(label, { x: PAGE.w - MARGIN - font.widthOfTextAtSize(label, 7.5), y: MARGIN, size: 7.5, font, color: MUTED });
  });
  return pdf.save();
}

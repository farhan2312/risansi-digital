import "server-only";
// The month-wise Pump & Spare dispatch summary as a PDF (A4 landscape): the
// period's headline figures, the month table, value and pumps by month as
// charts, then the clients and zones dispatched to.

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

  // --- title band -----------------------------------------------------------
  const band = 58;
  L.page.drawRectangle({ x: 0, y: PAGE.h - band, width: PAGE.w, height: band, color: NAVY });
  L.text("Month-wise Dispatch Summary", MARGIN, PAGE.h - 34, { size: 19, font: bold, color: WHITE });
  L.text("Risansi · SO to Dispatch · Dispatch Plan · Pump & Spare", MARGIN, PAGE.h - 48, { size: 8.5, color: rgb(0.78, 0.83, 0.92) });
  const right = `As of ${istStamp(data.generatedAt)} IST`;
  L.text(right, PAGE.w - MARGIN - font.widthOfTextAtSize(sanitize(right, font), 8.5), PAGE.h - 34, { size: 8.5, color: WHITE });
  L.y = PAGE.h - band - 18;

  const facts: [string, string][] = [
    ["Period", period],
    ["Generated by", meta.generatedBy],
    ["A dispatch", "An invoice or challan with its Dispatch Date in the month"],
    ["Pump / Spare", "By the SO's Order Type"],
    ["Value", "Invoice value as entered on each invoice; challans apart"],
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
  const tiles: [string, string][] = [
    ["Pumps dispatched", fmtNum(pump.qty)],
    ["Pump value", rs(pump.value)],
    ["Spare value", rs(spare.value)],
    ["Total value", rs(all.value)],
    ["Dispatches", fmtNum(all.dispatches)],
    ["SOs fully dispatched", fmtNum(all.fullyDispatched)],
    ["On time", pct(all)],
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
  const row = (label: string, p: KindFigures, s: KindFigures): Cell[] => {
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
  L.section(
    "Month by month",
    "Pump and Spare: dispatches, SOs, quantity and invoice value",
    [
      { label: "Month", width: 62 },
      { label: "Pump disp.", width: 50, align: "right" },
      { label: "Pump SOs", width: 48, align: "right" },
      { label: "Pumps", width: 46, align: "right" },
      { label: "Pump value", width: 72, align: "right" },
      { label: "Spare disp.", width: 52, align: "right" },
      { label: "Spare SOs", width: 50, align: "right" },
      { label: "Spare qty", width: 50, align: "right" },
      { label: "Spare value", width: 72, align: "right" },
      { label: "Challans", width: 70, align: "right" },
      { label: "Total value", width: 76, align: "right" },
      { label: "Fully disp.", width: 62, align: "right" },
      { label: "On time", width: 60, align: "right" },
    ],
    [...data.months.map((m) => row(monthLabel(m.month), m.pump, m.spare)), row("Total", pump, spare)],
    { empty: "Nothing dispatched in this period." }
  );

  // --- the charts, side by side ----------------------------------------------------
  const chartH = 190;
  L.ensure(chartH + 20);
  L.y -= 6;
  const half = (CONTENT - 24) / 2;
  const months = data.months.map((m) => m.month);
  barChart(
    L,
    font,
    bold,
    { x: MARGIN, y: L.y, w: half, h: chartH },
    "Invoice value by month",
    months,
    [
      { label: "Pump", color: PUMP, values: data.months.map((m) => m.pump.value) },
      { label: "Spare", color: SPARE, values: data.months.map((m) => m.spare.value) },
    ],
    (n) => inrAxis(n, "Rs. ")
  );
  barChart(
    L,
    font,
    bold,
    { x: MARGIN + half + 24, y: L.y, w: half, h: chartH },
    "Pumps dispatched by month",
    months,
    [{ label: "Pumps", color: PUMP, values: data.months.map((m) => m.pump.qty) }],
    (n) => fmtNum(n)
  );
  L.y -= chartH + 12;
  L.page.drawLine({ start: { x: MARGIN, y: L.y }, end: { x: MARGIN + CONTENT, y: L.y }, thickness: 0.4, color: RULE });
  L.y -= 4;

  // --- Pump and Spare side figures ---------------------------------------------------
  L.section(
    "Pump and Spare over the period",
    period,
    [
      { label: "", width: 90 },
      { label: "Dispatches", width: 70, align: "right" },
      { label: "SOs", width: 60, align: "right" },
      { label: "Quantity", width: 70, align: "right" },
      { label: "Invoice value", width: 100, align: "right" },
      { label: "Challans", width: 100, align: "right" },
      { label: "Fully dispatched", width: 90, align: "right" },
      { label: "On time", width: 80, align: "right" },
      { label: "Avg SO to dispatch", width: 110, align: "right" },
    ],
    [...DISPATCH_KINDS.map((k) => [k, data.totals[k]] as const), ["all", all] as const].map(([k, f]) => [
      k === "all" ? "Total" : KIND_LABEL[k],
      fmtNum(f.dispatches),
      fmtNum(f.sos),
      k === "all" ? "—" : fmtNum(f.qty),
      rs(f.value),
      f.challans ? `${fmtNum(f.challans)} · ${rs(f.challanValue)}` : "—",
      fmtNum(f.fullyDispatched),
      pct(f),
      days(f),
    ])
  );

  // --- clients and zones -----------------------------------------------------------
  const ranking = (title: string, head: string, kind: (typeof DISPATCH_KINDS)[number], rows: RankRow[], limit?: number) => {
    const shown = limit ? rows.slice(0, limit) : rows;
    const most = Math.max(1, ...shown.map((r) => r.value));
    L.section(
      title,
      `${KIND_LABEL[kind]} · by invoice value${limit && rows.length > limit ? ` · top ${limit} of ${rows.length}` : ""}`,
      [
        { label: head, width: 280 },
        { label: "SOs", width: 50, align: "right" },
        { label: kind === "pump" ? "Pumps" : "Qty", width: 60, align: "right" },
        { label: "Invoice value", width: 90, align: "right" },
        { label: "", width: 290 },
      ],
      shown.map((r) => [r.label, fmtNum(r.sos), fmtNum(r.qty), rs(r.value), { bar: r.value / most, label: "" }]),
      { empty: `No ${KIND_LABEL[kind].toLowerCase()} dispatch in this period.` }
    );
  };
  for (const k of DISPATCH_KINDS) ranking("Top clients", "Client", k, data.clients[k], 10);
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

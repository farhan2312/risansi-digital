import "server-only";
import { PDFDocument, StandardFonts, rgb, type RGB } from "pdf-lib";
import { chatLabel, roleLabel } from "@/lib/roles";
import { sanitize } from "@/lib/pdf-text";
import {
  CONTENT,
  Layout,
  MARGIN,
  MUTED,
  NAVY,
  PAGE,
  RULE,
  TILE,
  WHITE,
  fmtInt,
  istStamp,
  type Cell,
} from "@/lib/audit-report-pdf";
import { GRID, Painter, SLOT, ramp } from "@/lib/audit-overview-pdf";
import {
  AGE_BANDS,
  formatAge,
  oldestUnread,
  rankUnread,
  summarizeUnread,
  type UnreadSummary,
  type UnreadUserRow,
} from "@/lib/unread-analytics-shared";

export type UnreadReportMeta = {
  department: string;
  age: string;
  search: string | null;
  generatedBy: string;
  generatedAt: string;
};

const share = (n: number, total: number): Cell => ({
  bar: total ? n / total : 0,
  label: `${total ? Math.round((n / total) * 100) : 0}%`,
});

// ---------------------------------------------------------------------------
// Analysis — the tab's charts, drawn for print
// ---------------------------------------------------------------------------

const BAND_COLOR = AGE_BANDS.map((_, i) => ramp(i + 1));

/** People by how many unread SO messages they hold, as on screen. */
const LOAD_BANDS: { label: string; test: (n: number) => boolean; color: RGB }[] = [
  { label: "All read", test: (n) => n === 0, color: SLOT[2] },
  { label: "1–10 unread", test: (n) => n >= 1 && n <= 10, color: SLOT[0] },
  { label: "11–100 unread", test: (n) => n > 10 && n <= 100, color: SLOT[3] },
  { label: "Over 100 unread", test: (n) => n > 100, color: SLOT[1] },
];

const pctOf = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

function ageLegend(P: Painter, right: number, y: number) {
  let x = right;
  for (let i = AGE_BANDS.length - 1; i >= 0; i--) {
    const w = P.width(AGE_BANDS[i], 6.5);
    x -= w;
    P.text(AGE_BANDS[i], x, y, { size: 6.5, color: MUTED });
    x -= 10;
    P.rect(x, y - 0.5, 7, 7, BAND_COLOR[i]);
    x -= 10;
  }
}

function highlightStrip(P: Painter, s: UnreadSummary, rows: UnreadUserRow[]) {
  const topDept = s.depts.find((d) => d.messages > 0);
  const topPerson = rankUnread(rows)[0];
  const sorted = rows.map((r) => r.messages).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
  const items: [string, string][] = [
    ["Most behind department", topDept ? `${roleLabel(topDept.role)} · ${fmtInt(topDept.messages)}` : "—"],
    ["Most behind person", topPerson && topPerson.messages ? `${topPerson.name} · ${fmtInt(topPerson.messages)}` : "—"],
    ["Median per person", fmtInt(median)],
    ["Over 7 days", `${pctOf(s.stale, s.messages)}% of unread`],
    ["All read", `${fmtInt(s.people - s.behind)} people`],
  ];
  P.block(30, (top) => {
    P.rect(MARGIN, top - 22, CONTENT, 22, TILE);
    let x = MARGIN + 10;
    for (const [label, value] of items) {
      P.text(label, x, top - 14, { size: 7, color: MUTED });
      x += P.width(label, 7) + 5;
      const v = P.fit(value, 150, 8, true);
      P.text(v, x, top - 14, { size: 8, bold: true });
      x += P.width(v, 8, true) + 18;
    }
  });
}

/** Departments as bars of unread volume, each split into its age bands. */
function departmentBars(P: Painter, x0: number, top: number, w: number, s: UnreadSummary, now: number) {
  const y0 = P.title(x0, top, "By department", "Unread SO messages per main role; colours show how long they have waited");
  ageLegend(P, x0 + w, top - 9);
  const rowH = 15;
  const labelW = 110;
  const numW = 92;
  const trackW = w - labelW - numW;
  const max = Math.max(1, ...s.depts.map((d) => d.messages));
  s.depts.forEach((d, i) => {
    const y = y0 - (i + 1) * rowH;
    P.text(P.fit(roleLabel(d.role), labelW - 6, 7.5), x0, y + 2, { size: 7.5 });
    P.rect(x0 + labelW, y + 0.5, trackW, 8, GRID);
    let bx = x0 + labelW;
    const total = d.ages.reduce((a, b) => a + b, 0);
    const barW = (d.messages / max) * trackW;
    if (total) {
      d.ages.forEach((n, b) => {
        const segW = (n / total) * barW;
        P.rect(bx, y + 0.5, segW, 8, BAND_COLOR[b]);
        bx += segW;
      });
    }
    P.text(fmtInt(d.messages), x0 + w - 44, y + 2, { size: 7.5, bold: true, align: "right" });
    P.text(d.messages ? formatAge(d.oldest, now) : "all read", x0 + w, y + 2, { size: 7, color: MUTED, align: "right" });
  });
  if (!s.depts.length) P.text("No one matches these filters.", x0, y0 - 14, { color: MUTED });
}

/** The age bands as columns, oldest darkest. */
function ageColumns(P: Painter, x0: number, top: number, w: number, h: number, s: UnreadSummary) {
  const y0 = P.title(x0, top, "How long messages have waited", "Unread SO messages by age");
  const max = Math.max(1, ...s.ages);
  const base = y0 - h + 24;
  const plotH = h - 24 - 18;
  const colW = w / AGE_BANDS.length;
  AGE_BANDS.forEach((band, i) => {
    const n = s.ages[i];
    const cx = x0 + i * colW;
    const bh = n ? Math.max(2, (n / max) * plotH) : 0;
    P.rect(cx + colW * 0.18, base, colW * 0.64, bh, BAND_COLOR[i]);
    P.text(fmtInt(n), cx + colW / 2, base + bh + 4, { size: 7.5, bold: true, align: "center" });
    P.text(band, cx + colW / 2, base - 10, { size: 6.5, color: MUTED, align: "center" });
    P.text(`${pctOf(n, s.messages)}%`, cx + colW / 2, base - 19, { size: 6.5, color: MUTED, align: "center" });
  });
  P.line(x0, base, x0 + w, base, GRID);
}

function backlogSpread(P: Painter, x0: number, top: number, w: number, rows: UnreadUserRow[]) {
  const y0 = P.title(x0, top, "People by backlog", "How many unread SO messages each person has");
  const counts = LOAD_BANDS.map((b) => rows.filter((r) => b.test(r.messages)).length);
  const total = rows.length;
  P.rect(x0, y0 - 12, w, 11, GRID);
  let bx = x0;
  counts.forEach((n, i) => {
    const segW = total ? (n / total) * w : 0;
    P.rect(bx, y0 - 12, Math.max(0, segW - (segW > 2 ? 1 : 0)), 11, LOAD_BANDS[i].color);
    bx += segW;
  });
  const gap = 8;
  const boxW = (w - gap) / 2;
  LOAD_BANDS.forEach((b, i) => {
    const bx2 = x0 + (i % 2) * (boxW + gap);
    const by = y0 - 22 - Math.floor(i / 2) * 40;
    P.rect(bx2, by - 34, boxW, 34, TILE);
    P.rect(bx2 + 8, by - 13, 6, 6, b.color);
    P.text(b.label, bx2 + 18, by - 12, { size: 7, color: MUTED });
    P.text(fmtInt(counts[i]), bx2 + 8, by - 28, { size: 12, bold: true, color: NAVY });
    P.text(
      `${counts[i] === 1 ? "person" : "people"} · ${pctOf(counts[i], total)}%`,
      bx2 + 12 + P.width(fmtInt(counts[i]), 12, true),
      by - 28,
      { size: 7, color: MUTED }
    );
  });
}

function sourceBars(P: Painter, x0: number, top: number, w: number, s: UnreadSummary) {
  const y0 = P.title(x0, top, "Who the unread messages are from", "By the side that wrote them");
  const rowH = 13;
  const labelW = 110;
  const numW = 70;
  const trackW = w - labelW - numW;
  const max = Math.max(1, ...s.bySource.map((r) => r.count));
  s.bySource.forEach((r, i) => {
    const y = y0 - (i + 1) * rowH;
    P.text(P.fit(chatLabel(r.lane), labelW - 6, 7.5), x0, y + 2, { size: 7.5 });
    P.rect(x0 + labelW, y + 1.5, trackW, 6, GRID);
    P.rect(x0 + labelW, y + 1.5, (r.count / max) * trackW, 6, SLOT[0]);
    P.text(`${fmtInt(r.count)}  ${pctOf(r.count, s.messages)}%`, x0 + w, y + 2, { size: 7, align: "right" });
  });
  if (!s.bySource.length) P.text("Nothing unread.", x0, y0 - 14, { size: 7.5, color: MUTED });
}

function drawUnreadAnalysis(L: Layout, P: Painter, s: UnreadSummary, rows: UnreadUserRow[], now: number) {
  L.heading("Analysis", "The backlog at a glance");
  highlightStrip(P, s, rows);

  const gap = 20;
  const wl = (CONTENT - gap) * 0.62;
  const wr = CONTENT - gap - wl;
  const deptH = 28 + Math.max(1, s.depts.length) * 15 + 12;
  P.block(Math.max(deptH, 190), (top) => {
    departmentBars(P, MARGIN, top, wl, s, now);
    ageColumns(P, MARGIN + wl + gap, top, wr, 160, s);
  });

  const half = (CONTENT - gap) / 2;
  const srcH = 28 + Math.max(1, s.bySource.length) * 13 + 12;
  P.block(Math.max(srcH, 28 + 22 + 80 + 12), (top) => {
    backlogSpread(P, MARGIN, top, half, rows);
    sourceBars(P, MARGIN + half + gap, top, half, s);
  });
}

/**
 * Unread messages per person as a PDF: the backlog at a glance, where it sits
 * by department and age, who it is from, then every person ranked. Counts
 * only — no message text, and direct messages by number alone.
 */
export async function buildUnreadReportPdf(rows: UnreadUserRow[], meta: UnreadReportMeta): Promise<Uint8Array> {
  const now = new Date(meta.generatedAt).getTime();
  const s = summarizeUnread(rows);
  const pdf = await PDFDocument.create();
  pdf.setTitle("Unread Messages Report");
  pdf.setAuthor("Risansi SO to Dispatch");
  pdf.setCreationDate(new Date(meta.generatedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = new Layout(pdf, font, bold);

  // --- title band -----------------------------------------------------------
  const band = 58;
  L.page.drawRectangle({ x: 0, y: PAGE.h - band, width: PAGE.w, height: band, color: NAVY });
  L.text("Unread Messages Report", MARGIN, PAGE.h - 34, { size: 19, font: bold, color: WHITE });
  L.text("Risansi · SO to Dispatch · Audit Log", MARGIN, PAGE.h - 48, { size: 8.5, color: rgb(0.78, 0.83, 0.92) });
  const right = `As of ${istStamp(meta.generatedAt)} IST`;
  L.text(right, PAGE.w - MARGIN - font.widthOfTextAtSize(sanitize(right, font), 8.5), PAGE.h - 34, {
    size: 8.5,
    color: WHITE,
  });
  L.y = PAGE.h - band - 18;

  const facts: [string, string][] = [
    ["Scope", "All SOs · each person's own read state"],
    ["Department", meta.department],
    ["Unread for", meta.age],
    ["Search", meta.search || "—"],
    ["Generated by", meta.generatedBy],
    ["Left out", "Admins, depts with no SO chat, accounts withdrawn at the hub"],
  ];
  facts.forEach(([k, v], i) => {
    const x = MARGIN + (i % 2) * (CONTENT / 2);
    const y = L.y - Math.floor(i / 2) * 14;
    L.text(k.toUpperCase(), x, y, { size: 7, font: bold, color: MUTED });
    L.text(v, x + 72, y, { size: 9 });
  });
  L.y -= 52;

  // --- headline numbers -----------------------------------------------------
  const tiles: [string, string][] = [
    ["Unread SO messages", fmtInt(s.messages)],
    ["People behind", `${fmtInt(s.behind)} / ${fmtInt(s.people)}`],
    ["Avg per person", s.people ? fmtInt(Math.round(s.messages / s.people)) : "0"],
    ["Older than 7 days", fmtInt(s.stale)],
    ["Oldest unread", formatAge(s.oldest, now)],
    ["Unread direct msgs", fmtInt(s.dms)],
  ];
  const gap = 6;
  const tileW = (CONTENT - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value], i) => {
    const x = MARGIN + i * (tileW + gap);
    L.page.drawRectangle({ x, y: L.y - 50, width: tileW, height: 50, color: TILE });
    L.page.drawRectangle({ x, y: L.y - 50, width: 3, height: 50, color: NAVY });
    L.text(value, x + 10, L.y - 25, { size: 16, font: bold, color: NAVY });
    L.text(label.toUpperCase(), x + 10, L.y - 40, { size: 6.5, font: bold, color: MUTED });
  });
  L.y -= 64;

  // --- analysis ---------------------------------------------------------------
  drawUnreadAnalysis(L, new Painter(L, font, bold), s, rows, now);

  // --- by department --------------------------------------------------------
  L.heading("By department", "Each person under their main role");
  L.table(
    [
      { label: "Department", width: 150 },
      { label: "People", width: 55, align: "right" },
      { label: "Behind", width: 55, align: "right" },
      { label: "Unread SO msgs", width: 90, align: "right" },
      { label: "Share of unread", width: 190 },
      { label: "Avg / person", width: 75, align: "right" },
      { label: "Direct msgs", width: 70, align: "right" },
      { label: "Oldest", width: 85, align: "right" },
    ],
    s.depts.map((d) => [
      roleLabel(d.role),
      fmtInt(d.people),
      fmtInt(d.behind),
      fmtInt(d.messages),
      share(d.messages, s.messages),
      fmtInt(Math.round(d.messages / Math.max(1, d.people))),
      fmtInt(d.dms),
      formatAge(d.oldest, now),
    ]),
    { empty: "No one matches these filters." }
  );

  // --- every person -----------------------------------------------------------
  L.heading("By person", `${fmtInt(rows.length)} people, most behind first`);
  L.table(
    [
      { label: "#", width: 26, align: "right" },
      { label: "Person", width: 230 },
      { label: "Department", width: 130 },
      { label: "Unread SO msgs", width: 80, align: "right" },
      { label: "SOs", width: 60, align: "right" },
      { label: "Over 7 days", width: 70, align: "right" },
      { label: "Oldest unread", width: 110 },
      { label: "Direct msgs", width: 64, align: "right" },
    ],
    rankUnread(rows).map((r, i) => {
      const oldest = oldestUnread(r);
      return [
        String(i + 1),
        [r.name, r.email],
        roleLabel(r.role),
        fmtInt(r.messages),
        fmtInt(r.orders),
        fmtInt(r.ages[3] + r.ages[4]),
        oldest ? [formatAge(oldest, now), istStamp(oldest)] : "—",
        fmtInt(r.dms),
      ];
    }),
    { empty: "No one matches these filters.", muted: [0] }
  );

  // --- footer -------------------------------------------------------------------
  const pages = pdf.getPages();
  pages.forEach((page, i) => {
    page.drawLine({
      start: { x: MARGIN, y: MARGIN + 12 },
      end: { x: PAGE.w - MARGIN, y: MARGIN + 12 },
      thickness: 0.5,
      color: RULE,
    });
    page.drawText(sanitize(`Unread Messages Report · ${istStamp(meta.generatedAt)} IST · Confidential`, font), {
      x: MARGIN,
      y: MARGIN,
      size: 7.5,
      font,
      color: MUTED,
    });
    const label = `Page ${i + 1} of ${pages.length}`;
    page.drawText(label, {
      x: PAGE.w - MARGIN - font.widthOfTextAtSize(label, 7.5),
      y: MARGIN,
      size: 7.5,
      font,
      color: MUTED,
    });
  });

  return pdf.save();
}

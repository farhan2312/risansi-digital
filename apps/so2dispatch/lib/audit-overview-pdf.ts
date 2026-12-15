import "server-only";
import { rgb, type PDFFont, type RGB } from "pdf-lib";
import { roleLabel } from "@/lib/roles";
import { sanitize } from "@/lib/pdf-text";
import type { AuditOverview, OverviewKpis } from "@/lib/audit-overview";
import {
  DEVICE_ORDER,
  PLATFORM_ORDER,
  WEEKDAYS,
  actionParts,
  dayLabel,
  deltaText,
  overviewHighlights,
  parts,
  roleRows,
  weekday,
  type Part,
} from "@/lib/audit-overview-shared";
import { CONTENT, MARGIN, MUTED, NAVY, PAGE, TILE, INK, WHITE, type Layout, fmtInt, istStamp } from "@/lib/audit-report-pdf";

// The Overview tab, drawn for print: the same figures, groupings and colours
// as on screen (lib/audit-overview-shared), as static charts.

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** The screen's categorical slots, in order, and its gray Other. */
export const SLOT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4"].map(hex);
const OTHER = hex("#b8bec8");
export const GRID = hex("#eceff3");
const AXIS = hex("#d4dce6");
const SEQ_LO = [0xee, 0xf3, 0xfa];
const SEQ_HI = [0x10, 0x42, 0x81];

/** 0 stays at the lightest; otherwise five equal steps toward the dark end. */
function rampStep(v: number, max: number): number {
  if (!v || !max) return 0;
  return Math.max(1, Math.ceil((v / max) * 5));
}

export function ramp(step: number): RGB {
  const t = [0, 0.22, 0.4, 0.58, 0.78, 1][step];
  const c = SEQ_LO.map((lo, i) => (lo + (SEQ_HI[i] - lo) * t) / 255);
  return rgb(c[0], c[1], c[2]);
}

const partColor = (p: Part) => (p.slot === null ? OTHER : SLOT[p.slot]);

/** The smallest 1 / 2 / 4 / 5 / 8 × 10ⁿ at or above `v` that splits into four whole steps. */
function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 4, 5, 8, 10]) {
    const top = m * p;
    if (top >= v && top % 4 === 0) return top;
  }
  return 20 * p;
}

function compact(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

/** Drawing helpers over a report Layout; shared with the unread-messages report. */
export class Painter {
  constructor(
    private L: Layout,
    private font: PDFFont,
    private bold: PDFFont
  ) {}

  width(text: string, size: number, bold = false) {
    const font = bold ? this.bold : this.font;
    return font.widthOfTextAtSize(sanitize(text, font), size);
  }

  text(text: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right" | "center" } = {}) {
    const size = o.size ?? 7.5;
    const font = o.bold ? this.bold : this.font;
    const w = this.width(text, size, o.bold);
    const tx = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
    this.L.text(text, tx, y, { size, font, color: o.color ?? INK });
  }

  /** Text cut to fit a width, with an ellipsis. */
  fit(text: string, width: number, size: number, bold = false): string {
    if (this.width(text, size, bold) <= width) return text;
    let t = text;
    while (t.length > 1 && this.width(`${t}…`, size, bold) > width) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }

  rect(x: number, y: number, w: number, h: number, color: RGB) {
    if (w <= 0 || h <= 0) return;
    this.L.page.drawRectangle({ x, y, width: w, height: h, color });
  }

  line(x1: number, y1: number, x2: number, y2: number, color: RGB, thickness = 0.6) {
    this.L.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color });
  }

  /**
   * A path through points in page coordinates (y up): filled when `fill`,
   * stroked when `stroke`.
   */
  path(points: [number, number][], o: { fill?: RGB; stroke?: RGB; width?: number; close?: boolean }) {
    if (points.length < 2) return;
    // SVG paths run y-down from the origin given; the page origin is bottom-left.
    const d =
      points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${(PAGE.h - y).toFixed(2)}`).join(" ") +
      (o.close ? " Z" : "");
    this.L.page.drawSvgPath(d, {
      x: 0,
      y: PAGE.h,
      color: o.fill,
      borderColor: o.stroke,
      borderWidth: o.stroke ? (o.width ?? 1) : 0,
      borderLineCap: 1,
    });
  }

  /** A panel's title and subtitle at its top-left; returns the y below them. */
  title(x: number, top: number, title: string, subtitle?: string): number {
    this.text(title, x, top - 9, { size: 9, bold: true, color: NAVY });
    if (subtitle) this.text(subtitle, x, top - 20, { size: 7, color: MUTED });
    return top - (subtitle ? 28 : 16);
  }

  /** Reserve `height` (a new page if it does not fit), draw, move below. */
  block(height: number, draw: (top: number) => void) {
    this.L.ensure(height);
    draw(this.L.y);
    this.L.y -= height;
  }
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const KPI_TILES: { key: keyof OverviewKpis; label: string }[] = [
  { key: "events", label: "Total events" },
  { key: "actions", label: "Actions on orders & users" },
  { key: "activeUsers", label: "Active users" },
  { key: "logins", label: "Sign-ins" },
  { key: "failed", label: "Failed sign-ins" },
  { key: "ordersTouched", label: "Orders touched" },
  { key: "uniqueIps", label: "Distinct IP addresses" },
];

/** Each headline figure beside the same figure for the period just before. */
function comparison(P: Painter, data: AuditOverview) {
  const prev = data.previous;
  if (!prev) return;
  const h = 44;
  P.block(h + 18, (top) => {
    P.text("Compared with the period of the same length just before", MARGIN, top - 9, { size: 7, color: MUTED });
    const y = top - 14;
    const gap = 6;
    const w = (CONTENT - gap * (KPI_TILES.length - 1)) / KPI_TILES.length;
    KPI_TILES.forEach((t, i) => {
      const x = MARGIN + i * (w + gap);
      P.rect(x, y - h, w, h, TILE);
      P.text(P.fit(t.label.toUpperCase(), w - 12, 5.8, true), x + 6, y - 11, { size: 5.8, bold: true, color: MUTED });
      P.text(deltaText(data.kpis[t.key], prev[t.key]) ?? "—", x + 6, y - 26, { size: 11, bold: true, color: NAVY });
      P.text(`${fmtInt(data.kpis[t.key])} vs ${fmtInt(prev[t.key])}`, x + 6, y - 37, { size: 6.5, color: MUTED });
    });
  });
}

function highlights(P: Painter, data: AuditOverview) {
  const items = overviewHighlights(data);
  P.block(30, (top) => {
    P.rect(MARGIN, top - 22, CONTENT, 22, TILE);
    let x = MARGIN + 10;
    for (const i of items) {
      P.text(i.label, x, top - 14, { size: 7, color: MUTED });
      x += P.width(i.label, 7) + 5;
      P.text(i.value, x, top - 14, { size: 8, bold: true });
      x += P.width(i.value, 8, true) + 22;
    }
  });
}

/** An area line of one value per day, with gridlines and the latest value labelled. */
function trend(P: Painter, x0: number, top: number, w: number, h: number, days: string[], values: number[], color: RGB) {
  const pad = { l: 30, r: 8, t: 8, b: 16 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  const base = top - h + pad.b;
  const max = niceMax(Math.max(0, ...values));
  const n = values.length;
  const x = (i: number) => x0 + pad.l + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => base + (v / max) * plotH;

  [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
    const t = Math.round(max * f);
    P.line(x0 + pad.l, y(t), x0 + w - pad.r, y(t), f === 0 ? AXIS : GRID);
    P.text(compact(t), x0 + pad.l - 5, y(t) - 2.5, { size: 6.5, color: MUTED, align: "right" });
  });
  if (!n) return;
  const ticks = n <= 1 ? [0] : n <= 8 ? values.map((_, i) => i) : [0, Math.round((n - 1) / 2), n - 1];
  for (const i of ticks) {
    const align = n <= 1 ? "center" : i === 0 ? "left" : i === n - 1 ? "right" : "center";
    P.text(dayLabel(days[i]), x(i), top - h + 4, { size: 6.5, color: MUTED, align });
  }
  // The area under the line, tinted, then the line itself.
  if (n > 1) {
    const fill = rgb(
      color.red + (1 - color.red) * 0.88,
      color.green + (1 - color.green) * 0.88,
      color.blue + (1 - color.blue) * 0.88
    );
    const pts = values.map((v, i) => [x(i), y(v)] as [number, number]);
    P.path([...pts, [x(n - 1), base], [x(0), base]], { fill, close: true });
    P.path(pts, { stroke: color, width: 1.4 });
  }
  const last = n - 1;
  P.text(fmtInt(values[last]), x(last), y(values[last]) + 4, { size: 7, bold: true, align: n <= 1 ? "center" : "right" });
}

function trends(P: Painter, data: AuditOverview) {
  const days = data.daily.map((d) => d.day);
  const h = 150;
  P.block(h + 40, (top) => {
    const gap = 16;
    const wl = (CONTENT - gap) * 0.64;
    const wr = CONTENT - gap - wl;
    let y = P.title(MARGIN, top, "Total activity", "Every recorded event per day (IST)");
    if (days.length) trend(P, MARGIN, y, wl, h, days, data.daily.map((d) => d.events), SLOT[0]);
    else P.text("No activity in this period.", MARGIN, y - 20, { color: MUTED });
    const xr = MARGIN + wl + gap;
    y = P.title(xr, top, "Active users per day", "Distinct people who did anything");
    if (days.length) trend(P, xr, y, wr, h, days, data.daily.map((d) => d.activeUsers), SLOT[2]);
  });
}

function legendRamp(P: Painter, right: number, y: number, max: number) {
  const label = fmtInt(max);
  let x = right - P.width(label, 6.5);
  P.text(label, x, y, { size: 6.5, color: MUTED });
  x -= 4;
  for (let s = 5; s >= 0; s--) {
    x -= 12;
    P.rect(x, y - 1, 10, 7, ramp(s));
  }
  P.text("0", x - 4, y, { size: 6.5, color: MUTED, align: "right" });
}

function heatmap(P: Painter, data: AuditOverview) {
  const cell = 12;
  const h = 7 * (cell + 2) + 50;
  P.block(h, (top) => {
    const y0 = P.title(MARGIN, top, "When people work", "Events by weekday and hour of day (IST), failed sign-ins excluded");
    const labelW = 26;
    const totalW = 40;
    const cw = (CONTENT - labelW - totalW) / 24;
    const max = Math.max(0, ...data.heatmap.flat());
    for (let hr = 0; hr < 24; hr += 3) {
      P.text(String(hr).padStart(2, "0"), MARGIN + labelW + hr * cw + cw / 2, y0 - 7, { size: 6, color: MUTED, align: "center" });
    }
    P.text("Total", MARGIN + CONTENT, y0 - 7, { size: 6, color: MUTED, align: "right" });
    data.heatmap.forEach((row, d) => {
      const yy = y0 - 12 - (d + 1) * (cell + 2);
      P.text(WEEKDAYS[d], MARGIN, yy + 3.5, { size: 7, color: MUTED });
      row.forEach((c, hr) => P.rect(MARGIN + labelW + hr * cw + 0.8, yy, cw - 1.6, cell, ramp(rampStep(c, max))));
      P.text(fmtInt(row.reduce((a, b) => a + b, 0)), MARGIN + CONTENT, yy + 3.5, { size: 7, align: "right" });
    });
    legendRamp(P, MARGIN + CONTENT, y0 - 12 - 7 * (cell + 2) - 12, max);
  });
}

/** One part-to-whole: a 100% bar and its legend in two columns. */
function partsPanel(P: Painter, x: number, top: number, w: number, title: string, subtitle: string, list: Part[]) {
  const y = P.title(x, top, title, subtitle);
  const total = list.reduce((s, p) => s + p.count, 0);
  P.rect(x, y - 10, w, 9, GRID);
  let bx = x;
  if (total) {
    for (const p of list) {
      const pw = (p.count / total) * w;
      P.rect(bx, y - 10, Math.max(0, pw - (pw > 2 ? 1 : 0)), 9, partColor(p));
      bx += pw;
    }
  }
  const colW = (w - 10) / 2;
  list.forEach((p, i) => {
    const cx = x + (i % 2) * (colW + 10);
    const cy = y - 24 - Math.floor(i / 2) * 11;
    P.rect(cx, cy - 1, 6, 6, partColor(p));
    const right = `${fmtInt(p.count)}  ${total ? Math.round((p.count / total) * 100) : 0}%`;
    P.text(P.fit(p.label, colW - 14 - P.width(right, 7) - 6, 7), cx + 10, cy, { size: 7 });
    P.text(right, cx + colW, cy, { size: 7, color: MUTED, align: "right" });
  });
  if (!total) P.text("Nothing in this period.", x, y - 24, { size: 7, color: MUTED });
}

function partsHeight(list: Part[]): number {
  return 28 + 14 + Math.ceil(Math.max(1, list.length) / 2) * 11 + 10;
}

function rolesAndParts(P: Painter, data: AuditOverview) {
  const roles = roleRows(data.roles);
  const actions = actionParts(data.actions);
  const devices = parts(data.devices, DEVICE_ORDER);
  const platforms = parts(data.platforms, PLATFORM_ORDER);
  const rowH = 13;
  const left = 28 + roles.length * rowH + 6;
  const right = partsHeight(actions) + partsHeight(devices) + partsHeight(platforms);
  P.block(Math.max(left, right) + 8, (top) => {
    const gap = 20;
    const wl = (CONTENT - gap) / 2;
    const xr = MARGIN + wl + gap;

    let y = P.title(MARGIN, top, "By role", "Events, and how many people behind them");
    const max = Math.max(1, ...roles.map((r) => r.count));
    const labelW = 120;
    const numW = 90;
    roles.forEach((r, i) => {
      const yy = y - (i + 1) * rowH;
      P.text(P.fit(r.label, labelW - 6, 7.5), MARGIN, yy + 2, { size: 7.5 });
      const trackW = wl - labelW - numW;
      P.rect(MARGIN + labelW, yy + 1.5, trackW, 6, GRID);
      P.rect(MARGIN + labelW, yy + 1.5, (r.count / max) * trackW, 6, SLOT[0]);
      const note = r.count ? `${fmtInt(r.count)} · ${r.users} ${r.users === 1 ? "user" : "users"}` : "no activity";
      P.text(note, MARGIN + wl, yy + 2, { size: 7, color: r.count ? INK : MUTED, align: "right" });
    });

    y = top;
    partsPanel(P, xr, y, wl, "Actions", "What the events were", actions);
    y -= partsHeight(actions);
    partsPanel(P, xr, y, wl, "Devices", "Desktop, phone or tablet", devices);
    y -= partsHeight(devices);
    partsPanel(P, xr, y, wl, "Browser & OS", "Which browser, on which system", platforms);
  });
}

function userGrid(P: Painter, data: AuditOverview) {
  const g = data.userGrid;
  const rowH = 17;
  const h = 28 + 20 + Math.max(1, g.users.length) * rowH + 22;
  P.block(h, (top) => {
    const y0 = P.title(
      MARGIN,
      top,
      "User activity by day",
      `Events per person per day over the last ${g.days.length} days of the period — the ${g.users.length} busiest people in those days`
    );
    if (!g.users.length) {
      P.text("No one was active in this period.", MARGIN, y0 - 14, { color: MUTED });
      return;
    }
    const nameW = 170;
    const totalW = 44;
    const cw = (CONTENT - nameW - totalW) / Math.max(1, g.days.length);
    const max = Math.max(0, ...g.users.flatMap((u) => u.perDay));
    g.days.forEach((d, i) => {
      const cx = MARGIN + nameW + i * cw + cw / 2;
      P.text(weekday(d).slice(0, 2), cx, y0 - 6, { size: 6, color: MUTED, align: "center" });
      P.text(d.slice(8), cx, y0 - 14, { size: 6.5, color: MUTED, align: "center" });
    });
    P.text("Total", MARGIN + CONTENT, y0 - 14, { size: 6.5, color: MUTED, align: "right" });
    g.users.forEach((u, r) => {
      const yy = y0 - 20 - (r + 1) * rowH;
      P.text(P.fit(u.name ?? u.email, nameW - 8, 7.5, true), MARGIN, yy + 8, { size: 7.5, bold: true });
      P.text(P.fit(u.role ? roleLabel(u.role) : "—", nameW - 8, 6.5), MARGIN, yy + 1, { size: 6.5, color: MUTED });
      u.perDay.forEach((v, i) => {
        const step = rampStep(v, max);
        const cx = MARGIN + nameW + i * cw;
        P.rect(cx + 0.8, yy, cw - 1.6, rowH - 2, ramp(step));
        if (v) P.text(String(v), cx + cw / 2, yy + 5, { size: 6.5, color: step >= 3 ? WHITE : INK, align: "center" });
      });
      P.text(fmtInt(u.total), MARGIN + CONTENT, yy + 5, { size: 7.5, bold: true, align: "right" });
    });
    legendRamp(P, MARGIN + CONTENT, y0 - 20 - g.users.length * rowH - 14, max);
  });
}

/**
 * The Overview's analysis for the report's period: the change on the period
 * before, highlights, daily trends, the weekday-by-hour heatmap, roles, what
 * the events were and where from, the busiest people day by day, and the
 * sign-in security tables.
 */
export function drawOverviewAnalysis(
  L: Layout,
  data: AuditOverview,
  fonts: { font: PDFFont; bold: PDFFont },
  note: string
) {
  const P = new Painter(L, fonts.font, fonts.bold);
  L.heading("Overview analysis", note);
  comparison(P, data);
  highlights(P, data);
  trends(P, data);
  heatmap(P, data);
  rolesAndParts(P, data);
  userGrid(P, data);

  if (data.withoutOrigin > 0) {
    P.block(16, (top) =>
      P.text(
        data.withoutOrigin >= data.kpis.events
          ? `Device, browser and IP address are recorded from now on — none of the ${fmtInt(data.withoutOrigin)} events in this period carry them yet.`
          : `${fmtInt(data.withoutOrigin)} events in this period were logged before device and IP address were recorded; they read as Unknown.`,
        MARGIN,
        top - 9,
        { size: 7, color: MUTED }
      )
    );
  }

  L.section(
    "Failed sign-ins by IP address",
    "Several emails tried from one address is worth a look",
    [
      { label: "IP address", width: 250 },
      { label: "Attempts", width: 140, align: "right" },
      { label: "Emails tried", width: 140, align: "right" },
      { label: "Last attempt (IST)", width: 240 },
    ],
    data.failedByIp.map((r) => [r.ip, fmtInt(r.attempts), fmtInt(r.emails), istStamp(r.lastAt)]),
    { empty: "No failed sign-in with a recorded address in this period.", muted: [3] }
  );
  L.section(
    "Addresses and devices per user",
    "People seen from the most places",
    [
      { label: "User", width: 330 },
      { label: "IPs", width: 110, align: "right" },
      { label: "Devices", width: 110, align: "right" },
      { label: "Latest IP", width: 220 },
    ],
    data.ipsByUser.map((r) => [r.email, fmtInt(r.ips), fmtInt(r.devices), r.lastIp ?? "—"]),
    { empty: "No addresses recorded in this period yet.", muted: [3] }
  );
}

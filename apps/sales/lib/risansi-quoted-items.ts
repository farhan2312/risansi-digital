import 'server-only';

/**
 * The quoted line items of an opportunity — the rows typed into QUOTED ITEMS
 * on the quotation form, kept in `opportunity_items`.
 *
 * Eight fields a person fills in (specification, model, qty, speed, geared
 * motor, motor price, gearbox/V-belt price, offer) and until now they were
 * visible in exactly two places: the form that wrote them, and the
 * single-opportunity export. Not on the board, not searchable, and not in
 * either of the two exports people actually pull. So "which quotes had a
 * RTOH6170 on them" had no answer short of opening quotes one at a time.
 *
 * This module is the one place that knows those eight columns:
 *
 *   quotedItemsFor      the rows, for a set of opportunities
 *   summariseItems      one cell per opportunity, for a flat sheet
 *   addQuotedItemsSheet the detail sheet, shared by both list exports
 *
 * The predicate behind the board's filter is the one thing NOT here: it has
 * to be readable by a module with no database import, so it lives in
 * lib/risansi-opp-filters.ts with the rest of the filter set, and is
 * re-exported below. A ninth field on the quotation form is added in these
 * two files and nowhere else.
 */

import ExcelJS from 'exceljs';
import risansiPool from '@/lib/db-risansi';

// The filter predicate and the column list it searches live in
// lib/risansi-opp-filters.ts, which is pure and so can also be read by the
// board. Re-exported here so a caller that wants the items and the predicate
// needs one import, and so there is only ever one list of columns to extend.
export { QUOTED_ITEM_TEXT_COLS, quotedItemSql } from '@/lib/risansi-opp-filters';

export interface QuotedItemRow {
  opportunity_id:          number;
  sort_order:              number | null;
  detailed_specifications: string | null;
  pump_model:              string | null;
  pump_qty:                number | null;
  pump_speed:              string | null;
  geared_motor_detail:     string | null;
  motor_price:             number | null;
  gearbox_vbelt_price:     number | null;
  offer_value_inr:         number | null;
}

/**
 * Every line of every one of these opportunities, in form order.
 *
 * One query for the whole export rather than one per opportunity. An empty
 * list short-circuits: `= ANY('{}')` is a valid query and a wasted round trip.
 */
export async function quotedItemsFor(oppIds: number[]): Promise<QuotedItemRow[]> {
  if (!oppIds.length) return [];
  const { rows } = await risansiPool.query<QuotedItemRow>(
    `SELECT opportunity_id, sort_order, detailed_specifications, pump_model,
            pump_qty, pump_speed, geared_motor_detail,
            motor_price::float8        AS motor_price,
            gearbox_vbelt_price::float8 AS gearbox_vbelt_price,
            offer_value_inr::float8    AS offer_value_inr
       FROM opportunity_items
      WHERE opportunity_id = ANY($1::int[])
      ORDER BY opportunity_id, sort_order NULLS LAST, id`,
    [oppIds],
  );
  return rows.map(r => ({ ...r, opportunity_id: Number(r.opportunity_id) }));
}

/** The lines grouped by opportunity, in form order. */
export function groupItems(items: QuotedItemRow[]): Map<number, QuotedItemRow[]> {
  const by = new Map<number, QuotedItemRow[]>();
  for (const it of items) {
    const a = by.get(it.opportunity_id) ?? [];
    a.push(it);
    by.set(it.opportunity_id, a);
  }
  return by;
}

/** One line of text out of a field that may hold several, trimmed to length.
 *
 *  Specification is a free-text box and people paste duty sheets into it -
 *  "Liquid ... \n Capacity 3.5 m3/hr \n Pressure 5.5 to 6 kg/cm2 ..." is a
 *  real and ordinary value. Left alone it turns the one-cell summary into a
 *  six-line paragraph per quoted line. */
const oneLine = (v: string, max: number): string => {
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}\u2026`;
};

export const SUMMARY_SPEC_CHARS = 48;

/**
 * The lines of one opportunity as a single cell.
 *
 * For the main sheet, so a pivot or a Ctrl-F over one sheet still finds a
 * model. Two things are deliberately not in it. Geared motor, because it is a
 * sentence and sometimes three. And the whole of a specification, because it
 * is often a pasted duty sheet - it is collapsed to one line and cut at
 * SUMMARY_SPEC_CHARS. Both are on the Quoted Items sheet in full, and the
 * column header on the main sheet says to look there.
 */
export function summariseItems(lines: QuotedItemRow[] | undefined): string {
  if (!lines?.length) return '';
  return lines.map((it, i) => {
    const bits: string[] = [];
    if (it.pump_model)              bits.push(oneLine(it.pump_model, 40));
    if (it.detailed_specifications) bits.push(`(${oneLine(it.detailed_specifications, SUMMARY_SPEC_CHARS)})`);
    if (it.pump_qty != null)        bits.push(`x${it.pump_qty}`);
    if (it.pump_speed)              bits.push(`@ ${oneLine(it.pump_speed, 16)}`);
    if (it.offer_value_inr != null) bits.push(`= ${Math.round(it.offer_value_inr).toLocaleString('en-IN')}`);
    return `${i + 1}. ${bits.join(' ') || '(blank line)'}`;
  }).join(' | ');
}

/** What the detail sheet shows about the opportunity a line belongs to. */
export interface QuotedItemOwner {
  clientName: string | null;
  quoteRef:   string | null;
  stage:      string | null;
}

const HEAD_FILL = 'FF0A3D8F';

/**
 * The "Quoted Items" sheet: one row per line, with enough of its opportunity
 * beside it to be read on its own.
 *
 * Shared by the full export and the stage export so the two cannot drift into
 * showing different columns for the same table. Both put it after their own
 * first sheet; neither writes validation on it, because this sheet is a read
 * and not a re-ingest template - the quotation form owns these rows.
 */
export function addQuotedItemsSheet(
  wb: ExcelJS.Workbook,
  items: QuotedItemRow[],
  owners: Map<number, QuotedItemOwner>,
): void {
  const ws = wb.addWorksheet('Quoted Items', { views: [{ state: 'frozen', ySplit: 3 }] });

  type C = { h: string; w: number; f: (it: QuotedItemRow, n: number) => string | number; fmt?: string };
  const own = (it: QuotedItemRow) => owners.get(it.opportunity_id);
  const COLS: C[] = [
    { h: 'Opp ID',        w: 8,  f: it => it.opportunity_id },
    { h: 'Client Name',   w: 30, f: it => own(it)?.clientName ?? '' },
    { h: 'Quote No.',     w: 16, f: it => own(it)?.quoteRef ?? '' },
    { h: 'Stage',         w: 13, f: it => own(it)?.stage ?? '' },
    { h: 'Line',          w: 6,  f: (_it, n) => n },
    { h: 'Specification', w: 38, f: it => it.detailed_specifications ?? '' },
    { h: 'Model',         w: 22, f: it => it.pump_model ?? '' },
    { h: 'Qty',           w: 7,  f: it => (it.pump_qty ?? ''), fmt: '#,##0' },
    { h: 'Speed',         w: 12, f: it => it.pump_speed ?? '' },
    { h: 'Geared Motor',  w: 52, f: it => it.geared_motor_detail ?? '' },
    { h: 'Motor (₹)',        w: 14, f: it => (it.motor_price         != null ? Math.round(it.motor_price)         : ''), fmt: '#,##0' },
    { h: 'Gearbox / V-belt (₹)', w: 18, f: it => (it.gearbox_vbelt_price != null ? Math.round(it.gearbox_vbelt_price) : ''), fmt: '#,##0' },
    { h: 'Offer (₹)',        w: 14, f: it => (it.offer_value_inr     != null ? Math.round(it.offer_value_inr)     : ''), fmt: '#,##0' },
  ];
  COLS.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; });

  ws.getRow(1).height = 20;
  const title = ws.getCell('A1');
  title.value = 'Quoted line items';
  title.font = { size: 13, bold: true, color: { argb: HEAD_FILL } };
  const sub = ws.getCell('A2');
  sub.value = items.length
    ? `${items.length.toLocaleString('en-IN')} line${items.length === 1 ? '' : 's'} across `
      + `${new Set(items.map(i => i.opportunity_id)).size.toLocaleString('en-IN')} opportunit`
      + `${new Set(items.map(i => i.opportunity_id)).size === 1 ? 'y' : 'ies'}`
      + ' · one row per line, in the order they were typed'
    : 'None of the opportunities in this export carry quoted line items.';
  sub.font = { size: 10, color: { argb: 'FF64748B' } };

  const header = ws.getRow(3);
  COLS.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
    cell.alignment = { vertical: 'middle' };
  });
  header.height = 18;
  if (items.length) {
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: COLS.length } };
  }

  // Line numbers restart per opportunity, so a row reads "line 2 of this
  // quote" rather than "row 4,117 of the sheet". sort_order is not used for
  // this: it is 0-based, and null on the rows written before it existed.
  let lastOpp: number | null = null;
  let n = 0;
  items.forEach((it, ri) => {
    if (it.opportunity_id !== lastOpp) { lastOpp = it.opportunity_id; n = 0; }
    n += 1;
    const row = ws.getRow(4 + ri);
    COLS.forEach((c, ci) => {
      const cell = row.getCell(ci + 1);
      cell.value = c.f(it, n);
      if (c.fmt) cell.numFmt = c.fmt;
    });
    // Specification and geared motor both carry hard newlines - people paste
    // duty sheets into the first and drive details into the second. Without
    // wrapText Excel shows line one and hides the rest of the cell.
    row.getCell(6).alignment  = { wrapText: true, vertical: 'top' };
    row.getCell(10).alignment = { wrapText: true, vertical: 'top' };
  });
}

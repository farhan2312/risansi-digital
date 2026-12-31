#!/usr/bin/env node
/**
 * Split a client's legal name into the three levels a pivot wants:
 *
 *     ACME CHINI MILLS LTD.  >  NORTHTOWN  >  Sugar
 *     parent_name                    unit_location  industry
 *
 * The third level is the `industry` column the client master already carries;
 * only the first two are new. This script never writes — it reads the master,
 * proposes a split for every live client, and prints or exports the proposal
 * so a person can correct it before any of it is stored.
 *
 *   node --env-file=.env.local scripts/client-unit-split.mjs            # summary
 *   node --env-file=.env.local scripts/client-unit-split.mjs --xlsx out.xlsx
 *   node --env-file=.env.local scripts/client-unit-split.mjs --json
 *
 * Why a parser at all, rather than typing 2,566 rows: 2,322 of them stand
 * alone, and for those the answer is mechanical (parent is the name itself,
 * unit is the city). The work is the 244 that sit in a multi-unit family, and
 * even there the tail after the company name is usually the unit outright —
 * (NORTHTOWN), (EASTGARH), SOUTHPUR, (UNIT WESTVILLE). What it is not is
 * reliable, so every row carries a confidence and the evidence behind it.
 */

import pg from 'pg';
import ExcelJS from 'exceljs';

// ── Vocabulary ─────────────────────────────────────────────────────────────

/** Corporate suffixes, longest first so 'PVT LTD' wins over 'LTD'. */
const SUFFIXES = [
  'PRIVATE LIMITED', 'PVT. LTD.', 'PVT LTD.', 'PVT. LTD', 'PVT LTD', 'PRIVATE LTD',
  'LIMITED', 'LTD.', 'LTD', 'LLP', 'INC.', 'INC',
  'CO-OPERATIVE', 'COOPERATIVE', 'CORPORATION', 'CORP.', 'CORP',
];

/** Words that name a kind of plant rather than a place. */
const INDUSTRY_WORDS = {
  DISTILLERY: 'Distillery', DISTILLARY: 'Distillery', ETHANOL: 'Distillery',
  SUGAR: 'Sugar', CHINI: 'Sugar',
  CHEMICAL: 'Chemicals', CHEMICALS: 'Chemicals',
  PAPER: 'Paper', PULP: 'Paper',
  CEMENT: 'Cement', DAIRY: 'Dairy', TEXTILE: 'Textile',
  CBG: 'CBG', BIOGAS: 'Biogas', POWER: 'Power', 'CO-GEN': 'Power', COGEN: 'Power',
};

/**
 * Words that mark a run as somebody's company name rather than a place.
 * A name of the shape 'SOME TRADING LLP (ANOTHER AGRO & ALLIED INDUSTRIES)'
 * is a trader and the mill it supplies, not a site named after that mill —
 * and no parser can tell that from the string, so these are demoted to low
 * and say so in the remark.
 */
const COMPANY_WORDS = /\b(LTD|LIMITED|LLP|PVT|PRIVATE|INC|INDUSTRIES?|INDUSTRIE|KARKHANA|SAHAKARI|SAKHAR|LABORATORIES|LABORATORY|ENTERPRISES?|CORPORATION|COMPANY|FACTORY|FACTORIES|MILLS|SUGARS|AGRO)\b/i;

/** Tails that say nothing about where a unit is. */
const NOISE = /^(FORMERLY\b.*|UNIT|DIV\.?|DIVISION|PLANT|WORKS|THE)$/i;

// ── The split ──────────────────────────────────────────────────────────────

const squeeze = s => s.replace(/\s+/g, ' ').trim();

/** '©' is a mangled '(C)' — a unit code letter, in 2 names. */
const demangle = s => s.replace(/©/g, '(C)').replace(/_/g, ' ');

/**
 * Where the company's own name ends. Returns the index just past the suffix,
 * or -1 when the name carries none ('ACME CHINI MILLS', say).
 */
function suffixEnd(name) {
  const up = name.toUpperCase();
  let best = -1;
  for (const suf of SUFFIXES) {
    // \b at the start so 'CORP' does not match inside 'CORPORATION'.
    const re = new RegExp(`\\b${suf.replace(/[.]/g, '\\.?').replace(/\s+/g, '\\s+')}`, 'g');
    let m;
    while ((m = re.exec(up)) !== null) {
      const end = m.index + m[0].length;
      if (end > best) best = end;
    }
  }
  return best;
}

/** A bracketed run that is a code, not a place: (C), (E), (V-004), (8S2), (I). */
const isCode = t => /^[A-Z0-9][A-Z0-9-]{0,4}$/.test(t) && !/^[A-Z]{3,}$/.test(t);

/**
 * The unit, from whatever follows the company name.
 *
 * Returns { location, industryHint, note }. The tail is read left to right:
 * bracketed runs and comma-separated runs are each candidates, the first that
 * is neither a code nor pure noise becomes the location, and an industry word
 * anywhere in the tail becomes the hint.
 */
function readTail(tail) {
  const t = squeeze(demangle(tail).replace(/^[\s.,;:/\\-]+/, ''));
  if (!t) return { location: '', industryHint: null, note: 'no tail' };

  // Every bracketed run, plus whatever sits outside the brackets.
  const brackets = [...t.matchAll(/\(([^)]*)\)/g)].map(m => squeeze(m[1]));
  const outside  = squeeze(t.replace(/\([^)]*\)/g, ' ').replace(/^[\s.,;:/\\-]+|[\s.,;:/\\-]+$/g, ''));

  // An industry word anywhere in the tail.
  let industryHint = null;
  for (const [word, industry] of Object.entries(INDUSTRY_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(t)) { industryHint = industry; break; }
  }

  // Text OUTSIDE the brackets comes first, because the shape these names take
  // is COMPANY (what kind of plant) - PLACE: 'ACME LIMITED (ACME SUGAR) -
  // NORTHTOWN', '(SUGAR DIV.), EASTGARH', '(V-004), SOUTHPUR'. Reading the
  // bracket first gave three sites of one company the same label and a fourth
  // 'SUGAR UNIT', which is the division every one of them is in and tells none
  // of them apart. A bracket is still the answer when nothing sits outside it,
  // which is the '(UNIT WESTVILLE)' shape.
  // 'FORMERLY ...' is history and never a location.
  const candidates = [outside, ...brackets]
    .map(c => squeeze(c.replace(/\bFORMERLY\b.*/i, '')))
    .filter(Boolean)
    .filter(c => !isCode(c));

  for (const c of candidates) {
    // Strip a leading UNIT/DIV so '(UNIT WESTVILLE)' gives WESTVILLE.
    let v = squeeze(c.replace(/^(UNIT|DIV\.?|DIVISION|PLANT|WORKS)\s*[-:]?\s*/i, ''));
    if (NOISE.test(v)) continue;
    // Drop the words that name a kind of plant rather than a place. If that
    // empties the run, the run WAS the kind of plant — 'SUGAR UNIT', 'SUGAR
    // DIV.' — so move on rather than keep it as if it were a place.
    const place = squeeze(v.replace(/\b(SUGAR|CHINI|DISTILLERY|DISTILLARY|ETHANOL|CHEMICAL|CHEMICALS|PAPER|PULP|CBG|BIOGAS|POWER|COGEN|UNIT|DIV\.?|DIVISION|PLANT|WORKS|COMPLEX)\b/gi, ' ')
      .replace(/^[\s.,;:/\\-]+|[\s.,;:/\\-]+$/g, ''));
    if (!place) continue;
    // A bare number or roman numeral is a unit designation, not a place.
    if (/^(?:[IVX]+|\d+)$/i.test(place)) return { location: `UNIT-${place.toUpperCase()}`, industryHint, note: 'unit number, no place' };
    if (!NOISE.test(place)) return { location: place.toUpperCase(), industryHint, note: '' };
  }

  // Nothing but a unit designation — UNIT-II, UNIT-V. That IS what tells the
  // siblings apart, so keep it rather than fall through to the city.
  const desig = t.match(/\bUNIT[\s-]*([IVX]+|\d+)\b/i);
  if (desig) return { location: `UNIT-${desig[1].toUpperCase()}`, industryHint, note: 'unit number, no place' };

  return { location: '', industryHint, note: 'tail unreadable' };
}

/** The whole split for one client row. */
export function splitClient(row) {
  const name = squeeze(demangle(row.legal_name ?? ''));
  const end = suffixEnd(name);

  let parent, tail;
  if (end > 0) {
    parent = squeeze(name.slice(0, end));
    tail   = name.slice(end);
  } else {
    // No corporate suffix. A bracket is still a good boundary.
    const b = name.indexOf('(');
    parent = squeeze(b > 0 ? name.slice(0, b) : name);
    tail   = b > 0 ? name.slice(b) : '';
  }

  const { location, industryHint, note } = readTail(tail);
  const city = squeeze(row.city ?? '').toUpperCase();

  // Fall back to the city, which for a single-site client is the right answer
  // and for a multi-unit one is at least the district.
  const unit = location || city;
  const source = location ? 'name' : city ? 'city' : 'none';

  // Confidence is about the unit, which is the only part a person must check.
  //   high   — the name named it
  //   medium — the city stood in, and this client has no siblings
  //   low    — the city stood in but siblings exist, so the city may not
  //            tell two units of the same company apart
  const looksLikeCompany = source === 'name' && COMPANY_WORDS.test(unit);
  const confidence = looksLikeCompany ? 'low'
    : source === 'name' ? 'high' : source === 'city' ? 'medium' : 'low';

  return {
    id: row.id, code: row.code, legal_name: row.legal_name,
    parent_name: parent, unit_location: unit, unit_source: source,
    industry: row.industry ?? null, industry_hint: industryHint,
    industry_conflict: !!(industryHint && row.industry && industryHint !== row.industry),
    city: row.city ?? null, group_name: row.group_name ?? null,
    confidence, note, looks_like_company: looksLikeCompany,
  };
}

/** Companies are the same when their names match once the suffix is normalised. */
export const parentKey = p => p.toUpperCase()
  .replace(/\bPRIVATE\b/g, 'PVT').replace(/\bLIMITED\b/g, 'LTD')
  .replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();

// ── Running it ─────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const xlsxAt = args.includes('--xlsx') ? args[args.indexOf('--xlsx') + 1] : null;

  const pool = new pg.Pool({
    host: process.env.DB_HOST, port: process.env.DB_PORT, database: process.env.RISANSI_DB_NAME,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    ssl: { rejectUnauthorized: process.env.DB_SSL_INSECURE !== '1' },
  });

  const { rows } = await pool.query(
    `SELECT id, code, legal_name, city, state, industry, group_name
       FROM clients WHERE deleted_at IS NULL ORDER BY legal_name`);
  await pool.end();

  const split = rows.map(splitClient);

  // How many companies have more than one unit, once the suffixes agree.
  const families = new Map();
  for (const s of split) {
    const k = parentKey(s.parent_name);
    if (!families.has(k)) families.set(k, []);
    families.get(k).push(s);
  }
  for (const s of split) s.siblings = families.get(parentKey(s.parent_name)).length;
  // A city-derived unit is only weak evidence when siblings could share a city.
  for (const s of split) {
    if (s.unit_source === 'city' && s.siblings > 1) s.confidence = 'low';
    if (s.unit_source === 'none') s.confidence = 'low';
  }

  const by = k => split.filter(s => s.confidence === k).length;
  const multi = [...families.values()].filter(v => v.length > 1);

  console.log(`clients read                 ${split.length}`);
  console.log(`companies after merging      ${families.size}`);
  console.log(`companies with >1 unit       ${multi.length}  (${multi.reduce((n, v) => n + v.length, 0)} clients)`);
  console.log(`unit read off the name       ${split.filter(s => s.unit_source === 'name').length}`);
  console.log(`unit fell back to the city   ${split.filter(s => s.unit_source === 'city').length}`);
  console.log(`no unit at all               ${split.filter(s => s.unit_source === 'none').length}`);
  console.log(`confidence  high ${by('high')}   medium ${by('medium')}   low ${by('low')}`);
  console.log(`industry disagrees with name ${split.filter(s => s.industry_conflict).length}`);
  console.log(`industry missing, name says  ${split.filter(s => !s.industry && s.industry_hint).length}`);

  // Units of one company that would end up with the same label — the rows
  // where the split has not actually told two sites apart.
  let clashes = 0;
  for (const v of multi) {
    const seen = new Map();
    for (const s of v) seen.set(s.unit_location, (seen.get(s.unit_location) ?? 0) + 1);
    for (const [, n] of seen) if (n > 1) clashes += n;
  }
  console.log(`same company, same unit label ${clashes}`);

  if (args.includes('--json')) console.log(JSON.stringify(split, null, 2));
  if (xlsxAt) { await writeXlsx(split, multi, xlsxAt); console.log(`\nwrote ${xlsxAt}`); }
}

// ── The review sheet ───────────────────────────────────────────────────────

const HEAD_FILL = 'FFBDD7EE';
const HEAD_FONT = { name: 'Aptos', size: 11, bold: true, color: { argb: 'FF002060' } };
const BODY_FONT = { name: 'Aptos', size: 11 };
const THICK = { style: 'medium', color: { argb: 'FF000000' } };

function sheet(wb, title, cols, data) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(c => ({ header: c.h, key: c.k, width: c.w }));
  const head = ws.getRow(1);
  head.height = 30;
  head.eachCell(c => {
    c.font = HEAD_FONT;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  for (const r of data) ws.addRow(r).eachCell(c => { c.font = BODY_FONT; });
  // Only the free-text columns wrap; a code or a date never should.
  for (const c of cols) if (c.wrap) ws.getColumn(c.k).alignment = { wrapText: true, vertical: 'top' };
  // One thick outline around header plus body.
  const last = ws.rowCount, wide = cols.length;
  for (let r = 1; r <= last; r++) {
    for (let col = 1; col <= wide; col++) {
      const cell = ws.getCell(r, col);
      cell.border = {
        top:    r === 1    ? THICK : cell.border?.top,
        bottom: r === last ? THICK : cell.border?.bottom,
        left:   col === 1    ? THICK : cell.border?.left,
        right:  col === wide ? THICK : cell.border?.right,
      };
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: wide } };
  return ws;
}

const COLS = [
  { h: 'Client ID', k: 'id', w: 10 },
  { h: 'Client code', k: 'code', w: 14 },
  { h: 'Name as recorded today', k: 'legal_name', w: 46, wrap: true },
  { h: 'Client Name (level 1 — the company)', k: 'parent_name', w: 36, wrap: true },
  { h: 'Unit Location (level 2 — the site)', k: 'unit_location', w: 24, wrap: true },
  { h: 'Unit Industry (level 3 — as recorded)', k: 'industry', w: 18 },
  { h: 'Taken from (name = the unit was in the name, city = the city stood in)', k: 'unit_source', w: 14 },
  { h: 'Confidence (high = checked against the name; low = please verify)', k: 'confidence', w: 14 },
  { h: 'Units this company has', k: 'siblings', w: 11 },
  { h: 'Industry the name suggests (blank = the name says nothing)', k: 'industry_hint', w: 18 },
  { h: 'City on the record', k: 'city', w: 20 },
  { h: 'Group (already recorded)', k: 'group_name', w: 20 },
  { h: 'Remarks', k: 'remarks', w: 52, wrap: true },
];

function remark(s) {
  const out = [];
  if (s.looks_like_company) out.push(`"${s.unit_location}" reads as a company name, not a place — this may be the site this client supplies rather than its own unit.`);
  if (s.industry_conflict) out.push(`Industry says ${s.industry} but the name says ${s.industry_hint} — please confirm.`);
  if (!s.industry && s.industry_hint) out.push(`No industry recorded; the name suggests ${s.industry_hint}.`);
  if (s.unit_source === 'city' && s.siblings > 1) out.push('The name did not say which unit, so the city stood in — it may not tell this company\'s units apart.');
  if (s.unit_source === 'none') out.push('Neither the name nor the city gives a unit.');
  if (s.note) out.push(s.note === 'no tail' ? 'The name is the company alone.' : s.note);
  return out.join(' ');
}

async function writeXlsx(split, multi, path) {
  const wb = new ExcelJS.Workbook();
  const withRemarks = split.map(s => ({ ...s, remarks: remark(s) }));

  // The 244 that matter first, grouped so a company's units read together.
  const inFamily = new Set(multi.flat().map(s => s.id));
  const family = withRemarks.filter(s => inFamily.has(s.id))
    .sort((a, b) => parentKey(a.parent_name).localeCompare(parentKey(b.parent_name))
      || a.unit_location.localeCompare(b.unit_location));
  sheet(wb, 'Multi-unit companies', COLS, family);

  // Two rows of one company landing on one unit label are either a site this
  // split failed to tell apart, or — far more often — the same site recorded
  // twice. Either way it is a short list worth a person's eye, and it is not
  // something the client master surfaces anywhere today.
  const dupes = [];
  for (const v of multi) {
    const byLabel = new Map();
    for (const s of v) {
      const k = s.unit_location || '(none)';
      if (!byLabel.has(k)) byLabel.set(k, []);
      byLabel.get(k).push(s);
    }
    for (const [, group] of byLabel) {
      if (group.length < 2) continue;
      for (const s of group) dupes.push(withRemarks.find(w => w.id === s.id));
    }
  }
  dupes.sort((a, b) => parentKey(a.parent_name).localeCompare(parentKey(b.parent_name))
    || a.unit_location.localeCompare(b.unit_location));
  sheet(wb, 'Same company same unit', COLS, dupes);
  sheet(wb, 'Needs a look', COLS, withRemarks.filter(s => s.confidence !== 'high' || s.industry_conflict));
  sheet(wb, 'All clients', COLS, withRemarks);
  await wb.xlsx.writeFile(path);
}

main().catch(e => { console.error(e); process.exit(1); });

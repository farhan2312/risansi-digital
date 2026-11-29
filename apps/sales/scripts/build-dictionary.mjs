#!/usr/bin/env node
// Fill data_dictionary_tables / data_dictionary_columns for the chatbot.
//
//   node scripts/build-dictionary.mjs            → refresh the dictionary
//   node scripts/build-dictionary.mjs --dry-run  → report, write nothing
//   node scripts/build-dictionary.mjs --schema schema.tmp.json
//                                                → reuse an existing dump
//
// Structure comes from the live schema, via scripts/schema-dump.mjs: types,
// nullability, defaults, keys, references, indexes, CHECK value lists, row
// counts and per-column fill rates. Meaning comes from scripts/dictionary-prose.mjs.
// This script is only the join between the two, plus the upsert.
//
// Re-run it after any migration. It is idempotent: a column that still exists
// is updated in place, one that has been dropped is deleted, and a table that
// has appeared since the last run turns up in the report as undocumented so
// somebody goes and writes its prose.

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import {
  EXCLUDE, CONVENTIONS, CONVENTION_SENSITIVITY, PATTERNS, DOMAINS, TABLES,
} from './dictionary-prose.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const schemaArg = argv.indexOf('--schema');

const env = {};
for (const line of readFileSync(path.join(ROOT, '.env.local'), 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

// ── The live schema ──────────────────────────────────────────────────────
const S = schemaArg !== -1
  ? JSON.parse(readFileSync(path.resolve(argv[schemaArg + 1]), 'utf8'))
  : JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'schema-dump.mjs')], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    }));

// The dictionary's own tables are not in the dictionary. Describing the
// description would be circular and tells the bot nothing it can use.
const SELF = ['data_dictionary_tables', 'data_dictionary_columns'];
const skip = new Set([...EXCLUDE, ...SELF]);
const inScope = S.tables.map(t => t.table_name).filter(n => !skip.has(n));

// ── Index the constraint catalogue ───────────────────────────────────────
const pkCols = new Map();      // table -> [col]
const uniqueCols = new Map();  // table -> Set(col)
const fkByCol = new Map();     // table.col -> { refTable, refCol, onDelete }
const checkDefs = new Map();   // table.col -> [definition]
const ON_DELETE = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };

for (const c of S.constraints) {
  if (c.contype === 'p') pkCols.set(c.table_name, c.columns);
  if (c.contype === 'u') {
    if (!uniqueCols.has(c.table_name)) uniqueCols.set(c.table_name, new Set());
    for (const col of c.columns) uniqueCols.get(c.table_name).add(col);
  }
  if (c.contype === 'f') {
    c.columns.forEach((col, i) => fkByCol.set(`${c.table_name}.${col}`, {
      refTable: c.ref_table,
      refCol: c.ref_columns[i] ?? c.ref_columns[0],
      onDelete: ON_DELETE[c.confdeltype] ?? c.confdeltype,
    }));
  }
  if (c.contype === 'c') {
    for (const col of c.columns) {
      const k = `${c.table_name}.${col}`;
      if (!checkDefs.has(k)) checkDefs.set(k, []);
      checkDefs.get(k).push(c.definition);
    }
  }
}

// Who points at whom, for the parent/child lists on a table row.
const parents = new Map();
const children = new Map();
for (const c of S.constraints.filter(x => x.contype === 'f')) {
  if (!c.ref_table || c.ref_table === c.table_name) continue;
  if (!parents.has(c.table_name)) parents.set(c.table_name, new Set());
  if (!children.has(c.ref_table)) children.set(c.ref_table, new Set());
  parents.get(c.table_name).add(c.ref_table);
  children.get(c.ref_table).add(c.table_name);
}

const indexedCols = new Map();
for (const ix of S.indexes) {
  const m = ix.indexdef.match(/\(([^)]+)\)/);
  if (!m) continue;
  if (!indexedCols.has(ix.table_name)) indexedCols.set(ix.table_name, new Set());
  for (const c of m[1].split(',')) {
    indexedCols.get(ix.table_name).add(c.trim().replace(/"/g, '').split(' ')[0]);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────

/** The type as a reader needs it, not as information_schema spells it. */
function typeOf(c) {
  if (c.data_type === 'character varying') {
    return c.character_maximum_length ? `varchar(${c.character_maximum_length})` : 'varchar';
  }
  if (c.data_type === 'numeric' && c.numeric_precision) return `numeric(${c.numeric_precision},${c.numeric_scale})`;
  if (c.data_type === 'timestamp with time zone') return 'timestamptz';
  if (c.data_type === 'timestamp without time zone') return 'timestamp';
  if (c.data_type === 'ARRAY') return `${c.udt_name.replace(/^_/, '')}[]`;
  if (c.data_type === 'USER-DEFINED') return c.udt_name;
  return c.data_type;
}

/**
 * The value list out of a CHECK constraint, where it is an IN-list.
 *
 * This beats the observed distinct values for two reasons: it covers a table
 * with no rows yet, and it is what the database will actually accept — so the
 * bot filtering on a value from here cannot be filtering on nothing.
 */
function checkValues(key) {
  for (const def of checkDefs.get(key) ?? []) {
    const m = def.match(/=\s*ANY\s*\(\s*\(?ARRAY\[(.+?)\]/s);
    if (!m) continue;
    const vals = [...m[1].matchAll(/'((?:[^']|'')*)'/g)].map(x => x[1].replace(/''/g, "'"));
    if (vals.length) return vals;
  }
  return null;
}

/** The first column-family rule that claims this column, or null. */
function patternSpec(table, column) {
  for (const p of PATTERNS) {
    if (p.tables && !p.tables.includes(table)) continue;
    const m = column.match(p.match);
    if (!m) continue;
    const spec = p.spec(m, table, column);
    if (spec) return spec;
  }
  return null;
}

function conventionSensitivity(column) {
  for (const [re, level, note] of CONVENTION_SENSITIVITY) {
    if (re.test(column)) return { level, note };
  }
  return null;
}

const domainOf = (() => {
  const m = new Map();
  for (const [domain, tables] of Object.entries(DOMAINS)) for (const t of tables) m.set(t, domain);
  return t => m.get(t) ?? null;
})();

// ── Build the rows ───────────────────────────────────────────────────────
const tableRows = [];
const columnRows = [];
const warnings = [];

for (const table of inScope) {
  const prose = TABLES[table] ?? null;
  const domain = domainOf(table);
  if (!domain) warnings.push(`${table}: in no domain — add it to DOMAINS in dictionary-prose.mjs`);
  if (!prose) warnings.push(`${table}: no prose — the bot will have structure and no meaning`);

  const cols = S.columns.filter(c => c.table_name === table);
  const stats = S.stats[table] ?? { rows: 0, fill: {} };
  const pk = pkCols.get(table) ?? [];

  tableRows.push({
    table_name: table,
    domain: domain ?? 'Undomained',
    relevance: prose?.relevance ?? 'supporting',
    purpose: prose?.purpose ?? null,
    grain: prose?.grain ?? null,
    join_hints: prose?.joinHints ?? null,
    gotchas: prose?.gotchas ?? null,
    typical_questions: prose?.questions ?? null,
    row_count: stats.rows,
    column_count: cols.length,
    primary_key: pk.length ? pk : null,
    parent_tables: [...(parents.get(table) ?? [])].sort(),
    child_tables: [...(children.get(table) ?? [])].sort(),
    documented: Boolean(prose?.purpose),
  });

  for (const c of cols) {
    const key = `${table}.${c.column_name}`;
    const spec = prose?.columns?.[c.column_name];
    const explicit = typeof spec === 'string' ? { description: spec } : (spec ?? null);
    // A column-family rule fills in behind the explicit prose, so a hand-written
    // entry for one member of a family still wins.
    const pattern = explicit?.description ? null : patternSpec(table, c.column_name);
    const authored = explicit || pattern ? { ...pattern, ...explicit } : null;

    // Description: hand-written, else a family rule, else the naming
    // convention, else an older COMMENT ON somebody left in the database.
    let description = authored?.description ?? null;
    let source = description ? (explicit?.description ? 'authored' : 'pattern') : null;
    if (!description && CONVENTIONS[c.column_name]) {
      description = CONVENTIONS[c.column_name].replace(/\{table\}/g, table);
      source = 'convention';
    }
    if (!description && c.column_comment) {
      description = c.column_comment;
      source = 'pg_comment';
    }

    const fk = fkByCol.get(key) ?? null;

    // Allowed values, best source first.
    const fromCheck = checkValues(key);
    const observed = S.vocab[key] ?? null;
    let allowed = authored?.allowedValues ?? fromCheck ?? observed ?? null;
    let valuesSource = authored?.allowedValues ? 'check'
      : fromCheck ? 'check'
      : observed ? 'observed'
      : null;
    // A reference to a lookup table beats any list of values we could print.
    if (!allowed && fk && ['industries', 'competitors', 'complaint_lookups'].includes(fk.refTable)) {
      valuesSource = 'reference';
    }

    const cs = conventionSensitivity(c.column_name);
    const sensitivity = authored?.sensitivity ?? cs?.level ?? 'none';
    let notes = authored?.notes ?? (authored?.sensitivity ? null : cs?.note) ?? null;

    // A foreign key into a table the dictionary deliberately leaves out. Say
    // so on the column, or the bot reads a reference it cannot look up and
    // either guesses at the other table or tries to join something that is
    // not documented.
    if (fk && skip.has(fk.refTable)) {
      const why = `Points at ${fk.refTable}, which the dictionary does not cover — see the excluded list. Treat it as an opaque batch handle, not a join.`;
      notes = notes ? `${notes} ${why}` : why;
    }

    const filled = stats.fill?.[c.column_name] ?? null;
    const fillPct = stats.rows > 0 && filled != null
      ? Math.round((filled / stats.rows) * 10000) / 100
      : null;

    columnRows.push({
      table_name: table,
      column_name: c.column_name,
      ordinal: c.ordinal_position,
      data_type: typeOf(c),
      is_nullable: c.is_nullable === 'YES',
      column_default: c.column_default ?? null,
      description,
      description_source: source,
      unit: authored?.unit ?? null,
      scale_warning: authored?.scaleWarning ?? null,
      allowed_values: allowed,
      values_source: valuesSource,
      is_primary_key: pk.includes(c.column_name),
      is_unique: uniqueCols.get(table)?.has(c.column_name) ?? false,
      is_indexed: indexedCols.get(table)?.has(c.column_name) ?? false,
      references_table: fk?.refTable ?? null,
      references_column: fk?.refCol ?? null,
      on_delete: fk?.onDelete ?? null,
      sensitivity,
      filled_rows: filled,
      fill_pct: fillPct,
      notes,
      documented: Boolean(description),
    });
  }
}

// Prose for a table that no longer exists is prose that will never be read.
for (const t of Object.keys(TABLES)) {
  if (!inScope.includes(t)) warnings.push(`${t}: has prose but is not a live in-scope table`);
}
for (const [t, p] of Object.entries(TABLES)) {
  for (const col of Object.keys(p.columns ?? {})) {
    if (!S.columns.some(c => c.table_name === t && c.column_name === col)) {
      warnings.push(`${t}.${col}: has prose but no such column`);
    }
  }
}

// ── Report ───────────────────────────────────────────────────────────────
const authoredCols = columnRows.filter(c => c.description_source === 'authored').length;
const patternCols = columnRows.filter(c => c.description_source === 'pattern').length;
const conventionCols = columnRows.filter(c => c.description_source === 'convention').length;
const commentCols = columnRows.filter(c => c.description_source === 'pg_comment').length;
const blankCols = columnRows.filter(c => !c.description).length;

console.log(`schema dumped ${S.generated_at} from ${S.database}`);
console.log(`in scope      ${inScope.length} tables, ${columnRows.length} columns`);
console.log(`excluded      ${skip.size} (${EXCLUDE.length} by policy, ${SELF.length} the dictionary itself)`);
console.log(`tables        ${tableRows.filter(t => t.documented).length} documented, ${tableRows.filter(t => !t.documented).length} not`);
console.log(`columns       ${authoredCols} authored, ${patternCols} by family rule,`
  + ` ${conventionCols} by convention, ${commentCols} from COMMENT ON, ${blankCols} blank`);
console.log(`sensitive     ${columnRows.filter(c => c.sensitivity !== 'none').length} columns flagged`
  + ` (${columnRows.filter(c => c.sensitivity === 'secret').length} secret,`
  + ` ${columnRows.filter(c => c.sensitivity === 'pii').length} pii,`
  + ` ${columnRows.filter(c => c.sensitivity === 'internal').length} internal)`);
console.log(`units         ${columnRows.filter(c => c.unit).length} columns carry one,`
  + ` ${columnRows.filter(c => c.scale_warning).length} carry a scale warning`);
console.log(`values        ${columnRows.filter(c => c.values_source === 'check').length} enforced by CHECK,`
  + ` ${columnRows.filter(c => c.values_source === 'observed').length} observed`);

if (warnings.length) {
  console.log(`\n${warnings.length} thing${warnings.length === 1 ? '' : 's'} to look at:`);
  for (const w of warnings) console.log(`  · ${w}`);
}

const byDomain = new Map();
for (const t of tableRows) {
  if (!byDomain.has(t.domain)) byDomain.set(t.domain, []);
  byDomain.get(t.domain).push(t);
}
console.log('');
for (const [d, ts] of [...byDomain].sort()) {
  const un = ts.filter(t => !t.documented).map(t => t.table_name);
  console.log(`  ${d.padEnd(28)} ${String(ts.length).padStart(2)} tables`
    + (un.length ? `   undocumented: ${un.join(', ')}` : ''));
}

if (DRY) {
  console.log('\n--dry-run: nothing written.');
  process.exit(0);
}

// ── Write ────────────────────────────────────────────────────────────────
const client = new pg.Client({
  host: env.DB_HOST, port: Number(env.DB_PORT) || 5432, database: env.RISANSI_DB_NAME,
  user: env.DB_USER, password: env.DB_PASSWORD, ssl: { rejectUnauthorized: false },
});
await client.connect();

const TCOLS = [
  'table_name', 'domain', 'relevance', 'purpose', 'grain', 'join_hints', 'gotchas',
  'typical_questions', 'row_count', 'column_count', 'primary_key', 'parent_tables',
  'child_tables', 'documented',
];
const CCOLS = [
  'table_name', 'column_name', 'ordinal', 'data_type', 'is_nullable', 'column_default',
  'description', 'description_source', 'unit', 'scale_warning', 'allowed_values',
  'values_source', 'is_primary_key', 'is_unique', 'is_indexed', 'references_table',
  'references_column', 'on_delete', 'sensitivity', 'filled_rows', 'fill_pct', 'notes',
  'documented',
];

const upsert = (table, cols, keys) => {
  const ph = cols.map((_, i) => `$${i + 1}`).join(', ');
  const set = cols.filter(c => !keys.includes(c)).map(c => `${c} = EXCLUDED.${c}`).concat('refreshed_at = now()').join(', ');
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph})
          ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${set}`;
};

try {
  await client.query('BEGIN');

  for (const r of tableRows) {
    await client.query(upsert('data_dictionary_tables', TCOLS, ['table_name']), TCOLS.map(c => r[c]));
  }
  // Tables first, then their columns: the FK needs the parent row to exist.
  for (const r of columnRows) {
    await client.query(upsert('data_dictionary_columns', CCOLS, ['table_name', 'column_name']), CCOLS.map(c => r[c]));
  }

  // Anything the live schema no longer has. The columns delete first so the
  // cascade is never the thing doing the work — a cascade that fires
  // unexpectedly is how a whole table's prose goes missing without a word.
  const { rowCount: colsGone } = await client.query(
    `DELETE FROM data_dictionary_columns c
      WHERE NOT EXISTS (
        SELECT 1 FROM unnest($1::text[], $2::text[]) AS k(t, col)
         WHERE k.t = c.table_name AND k.col = c.column_name)`,
    [columnRows.map(r => r.table_name), columnRows.map(r => r.column_name)]);
  const { rowCount: tablesGone } = await client.query(
    'DELETE FROM data_dictionary_tables WHERE table_name <> ALL($1::text[])',
    [tableRows.map(r => r.table_name)]);

  await client.query('COMMIT');
  console.log(`\nwritten: ${tableRows.length} tables, ${columnRows.length} columns`
    + `${tablesGone || colsGone ? `; removed ${tablesGone} stale tables, ${colsGone} stale columns` : ''}`);
} catch (e) {
  await client.query('ROLLBACK');
  console.error('\nrolled back:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}

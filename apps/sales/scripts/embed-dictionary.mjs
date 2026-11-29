#!/usr/bin/env node
// Embed the data dictionary so the chatbot can find an entry by meaning
// rather than by name.
//
//   node scripts/embed-dictionary.mjs              → embed what has changed
//   node scripts/embed-dictionary.mjs --dry-run    → show what would be sent
//   node scripts/embed-dictionary.mjs --force      → re-embed everything
//   node scripts/embed-dictionary.mjs --provider openai --model text-embedding-3-small
//   node scripts/embed-dictionary.mjs --rpm 3 --batch-tokens 3000
//                                                  → crawl, for an account on
//                                                    free-tier rate limits
//
// Rate limits are handled rather than avoided. A 429 is retried with backoff,
// honouring Retry-After where the provider sends one, and --rpm/--batch-tokens
// pace the run so it does not hit the limit in the first place. Voyage's
// free tier is 3 requests and 10,000 tokens a minute until a payment method is
// added, which is enough to embed this dictionary in a few minutes.
//
// Run it after scripts/build-dictionary.mjs. It is incremental: the text to be
// embedded is rebuilt for every row, compared with the embed_text already
// stored, and only the rows that actually changed are sent to the API. A
// refresh after a migration that touched three columns costs three embeddings,
// not eleven hundred.
//
// Needs one key in .env.local:
//   VOYAGE_API_KEY=...   (default; voyage-3.5 returns 1024 dimensions natively)
//   OPENAI_API_KEY=...   (text-embedding-3-small, asked for 1024 dimensions)
//
// The column is vector(1024). Whatever model you point this at, the width of
// what comes back is checked before anything is written — a model that returns
// 1536 is a clear error here rather than a silent failure later.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i === -1 ? null : argv[i + 1]; };
const DRY = flag('dry-run');
const FORCE = flag('force');

const DIMENSIONS = 1024;   // must match the column width in migration 0135

// Pacing. 0 means "no deliberate throttle" — go at full speed and let the
// retry logic deal with a limit if one is hit.
const RPM = Number(opt('rpm') ?? 0);
const BATCH_TOKENS = Number(opt('batch-tokens') ?? 0);
const MAX_RETRIES = 6;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** Tokens are billed, not characters; ~4 chars per token is close enough to pace by. */
const tokensOf = (text) => Math.ceil(text.length / 4);

const env = {};
for (const line of readFileSync(path.join(ROOT, '.env.local'), 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

// ── Which provider ───────────────────────────────────────────────────────
const provider = opt('provider')
  ?? (env.VOYAGE_API_KEY ? 'voyage' : env.OPENAI_API_KEY ? 'openai' : null);

if (!provider) {
  console.error(
    'No embedding key found. Put one of these in apps/sales/.env.local:\n'
    + '  VOYAGE_API_KEY=...   from https://dash.voyageai.com\n'
    + '  OPENAI_API_KEY=...   from https://platform.openai.com/api-keys');
  process.exit(1);
}

/** An API failure that carries enough to decide whether to wait and retry. */
function httpError(name, response, body) {
  const e = new Error(`${name} ${response.status}: ${body.slice(0, 300)}`);
  e.status = response.status;
  const ra = Number(response.headers.get('retry-after'));
  if (Number.isFinite(ra) && ra > 0) e.retryAfterMs = ra * 1000;
  return e;
}

const PROVIDERS = {
  voyage: {
    defaultModel: 'voyage-3.5',
    key: () => env.VOYAGE_API_KEY,
    batch: 128,
    async embed(texts, model) {
      const r = await fetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.VOYAGE_API_KEY}` },
        // input_type 'document' is the right half of the pair: the dictionary
        // entries are the documents, and the chatbot must embed the user's
        // question with input_type 'query'. Mixing them up costs recall.
        body: JSON.stringify({ model, input: texts, input_type: 'document', output_dimension: DIMENSIONS }),
      });
      if (!r.ok) throw httpError('voyage', r, await r.text());
      const j = await r.json();
      return j.data.sort((a, b) => a.index - b.index).map(d => d.embedding);
    },
  },
  openai: {
    defaultModel: 'text-embedding-3-small',
    key: () => env.OPENAI_API_KEY,
    batch: 256,
    async embed(texts, model) {
      const r = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model, input: texts, dimensions: DIMENSIONS }),
      });
      if (!r.ok) throw httpError('openai', r, await r.text());
      const j = await r.json();
      return j.data.sort((a, b) => a.index - b.index).map(d => d.embedding);
    },
  },
};

const P = PROVIDERS[provider];
if (!P) { console.error(`Unknown provider "${provider}". Use voyage or openai.`); process.exit(1); }
if (!DRY && !P.key()) { console.error(`${provider} selected but its key is not in .env.local.`); process.exit(1); }
const model = opt('model') ?? env.DICTIONARY_EMBED_MODEL ?? P.defaultModel;

// ── What to embed ────────────────────────────────────────────────────────
//
// One passage per entry, written so that the words a person would use are in
// it. A question about "money owed" has to be able to reach
// clients.total_outstanding, and it only can if that row's text contains the
// description, not just the column name.
//
// The table name is repeated in the column passage on purpose: "stage" on its
// own is ambiguous across three tables, and the embedding has no other way to
// tell them apart.

const join = (...parts) => parts.filter(Boolean).join('\n');

function tableText(t) {
  return join(
    `Table ${t.table_name} (${t.domain}, ${t.relevance}).`,
    t.purpose,
    // Most grain sentences already begin "One row per ...", so prefixing them
    // produces "One row: One row per setting."
    t.grain && (/^one row/i.test(t.grain) ? t.grain : `One row: ${t.grain}`),
    t.join_hints && `Joins: ${t.join_hints}`,
    t.gotchas && `Watch out: ${t.gotchas}`,
    t.typical_questions?.length && `Answers questions like: ${t.typical_questions.join(' ')}`,
    `${t.row_count} rows, ${t.column_count} columns.`,
  );
}

function columnText(c) {
  return join(
    `Column ${c.table_name}.${c.column_name} (${c.data_type}) in table ${c.table_name}.`,
    c.description,
    c.unit && `Unit: ${c.unit}.`,
    c.scale_warning,
    c.allowed_values?.length && `Allowed values: ${c.allowed_values.join(', ')}.`,
    c.references_table && `References ${c.references_table}.${c.references_column}.`,
    c.notes,
    c.sensitivity !== 'none' && `Sensitivity: ${c.sensitivity}.`,
    c.fill_pct != null && `Populated on ${c.fill_pct}% of rows.`,
  );
}

// ── Go ───────────────────────────────────────────────────────────────────
const client = new pg.Client({
  host: env.DB_HOST, port: Number(env.DB_PORT) || 5432, database: env.RISANSI_DB_NAME,
  user: env.DB_USER, password: env.DB_PASSWORD, ssl: { rejectUnauthorized: false },
});
await client.connect();

// Migration 0135 adds the embedding columns, and it cannot run until pgvector
// is allow-listed. A --dry-run before either of those is still useful — it is
// how you read the passages and sanity-check the cost before enabling
// anything — so in that case the missing columns are selected as nulls and
// every row simply counts as needing work.
const ready = (await client.query(`
  SELECT count(*)::int AS n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'data_dictionary_tables'
     AND column_name = 'embed_text'`)).rows[0].n > 0;

if (!ready) {
  const hint =
    'The embedding columns do not exist yet. Two steps, in order:\n'
    + '  1. Allow-list pgvector: Azure portal → the flexible server → Settings →\n'
    + '     Server parameters → azure.extensions → tick "vector" → Save. No restart.\n'
    + '  2. Apply migration 0135_dictionary_embeddings.sql.';
  if (!DRY) { console.error(hint); await client.end(); process.exit(1); }
  console.log(`${hint}\nCarrying on anyway because this is a --dry-run.\n`);
}

const embedCols = ready
  ? 'embed_text, embedding_model, (embedding IS NOT NULL) AS has_embedding'
  : 'NULL::text AS embed_text, NULL::text AS embedding_model, false AS has_embedding';

const { rows: tables } = await client.query(`
  SELECT table_name, domain, relevance, purpose, grain, join_hints, gotchas,
         typical_questions, row_count, column_count, ${embedCols}
    FROM data_dictionary_tables ORDER BY table_name`);
const { rows: columns } = await client.query(`
  SELECT table_name, column_name, data_type, description, unit, scale_warning,
         allowed_values, references_table, references_column, notes, sensitivity,
         fill_pct, ${embedCols}
    FROM data_dictionary_columns ORDER BY table_name, ordinal`);

/** Rows whose text has changed, or which have no vector for this model yet. */
const pick = (rows, build) => rows
  .map(r => ({ row: r, text: build(r) }))
  .filter(({ row, text }) => FORCE
    || !row.has_embedding
    || row.embed_text !== text
    || row.embedding_model !== model);

const todoTables = pick(tables, tableText);
const todoColumns = pick(columns, columnText);
const total = todoTables.length + todoColumns.length;

// Rough, and labelled as rough. Both providers bill per token; ~4 characters
// per token is the usual approximation and is close enough to tell the
// difference between a few cents and a few dollars.
const chars = [...todoTables, ...todoColumns].reduce((n, x) => n + x.text.length, 0);
console.log(`provider  ${provider} / ${model}, ${DIMENSIONS} dimensions`);
console.log(`dictionary ${tables.length} tables, ${columns.length} columns`);
console.log(`to embed  ${todoTables.length} tables, ${todoColumns.length} columns`
  + `${FORCE ? ' (--force)' : ''}`);
console.log(`          ~${Math.round(chars / 4).toLocaleString()} tokens, ${(chars / 1024).toFixed(0)} KB of text`);
if (RPM > 0 || BATCH_TOKENS > 0) {
  const nb = batches([...todoTables, ...todoColumns]).length;
  console.log(`pacing    ${nb} request${nb === 1 ? '' : 's'}`
    + `${BATCH_TOKENS > 0 ? ` of up to ${BATCH_TOKENS} tokens` : ''}`
    + `${RPM > 0 ? ` at ${RPM}/min — about ${Math.ceil(nb / RPM)} min` : ''}`);
}

if (!total) { console.log('\nNothing has changed. Everything is already embedded with this model.'); await client.end(); process.exit(0); }

if (DRY) {
  console.log('\n--- what one table entry looks like ---');
  console.log((todoTables[0] ?? todoColumns[0]).text);
  console.log('\n--- what one column entry looks like ---');
  console.log((todoColumns[0] ?? todoTables[0]).text);
  console.log('\n--dry-run: nothing sent, nothing written.');
  await client.end();
  process.exit(0);
}

/** Send one batch, and refuse anything that is not the width of the column. */
async function embedOnce(texts) {
  const vecs = await P.embed(texts, model);
  if (vecs.length !== texts.length) throw new Error(`asked for ${texts.length} embeddings, got ${vecs.length}`);
  for (const v of vecs) {
    if (v.length !== DIMENSIONS) {
      throw new Error(
        `${model} returned ${v.length} dimensions, but the column is vector(${DIMENSIONS}). `
        + 'Either pick a model that can emit 1024, or change the column width in a new '
        + 'migration and re-embed everything.');
    }
  }
  return vecs;
}

let lastRequestAt = 0;

/**
 * Send one batch, waiting out a rate limit rather than giving up on it.
 *
 * Two mechanisms, because they solve different halves of the problem. --rpm
 * spaces requests so the limit is not reached; the retry recovers when it is
 * reached anyway, which happens whenever the token budget binds before the
 * request budget. Only 429 and 5xx are retried — a 401 or a 400 will not fix
 * itself, and sleeping on one just wastes the operator's time.
 */
async function embedBatch(texts) {
  for (let attempt = 1; ; attempt++) {
    if (RPM > 0) {
      const gap = 60_000 / RPM;
      const wait = Math.max(0, lastRequestAt + gap - Date.now());
      if (wait > 0) await sleep(wait);
    }
    lastRequestAt = Date.now();
    try {
      return await embedOnce(texts);
    } catch (e) {
      const retryable = e.status === 429 || (e.status >= 500 && e.status < 600);
      if (!retryable || attempt > MAX_RETRIES) throw e;
      // A token-per-minute limit clears on a rolling minute, so the first wait
      // is deliberately most of one.
      const wait = e.retryAfterMs ?? Math.min(90_000, 20_000 * attempt);
      console.log(`    ${e.status} — waiting ${Math.round(wait / 1000)}s (attempt ${attempt}/${MAX_RETRIES})`);
      await sleep(wait);
    }
  }
}

/**
 * Split work into requests that respect both the provider's item limit and, if
 * one was given, a token ceiling per request. The ceiling is what keeps a run
 * inside a tokens-per-minute budget: with --rpm 3 --batch-tokens 3000 no minute
 * can carry more than 9,000 tokens.
 */
function batches(todo) {
  const out = [];
  let cur = [];
  let curTokens = 0;
  for (const item of todo) {
    const t = tokensOf(item.text);
    const fullByCount = cur.length >= P.batch;
    const fullByTokens = BATCH_TOKENS > 0 && cur.length > 0 && curTokens + t > BATCH_TOKENS;
    if (fullByCount || fullByTokens) { out.push(cur); cur = []; curTokens = 0; }
    cur.push(item);
    curTokens += t;
  }
  if (cur.length) out.push(cur);
  return out;
}

let done = 0;
try {
  for (const [kind, todo, sql] of [
    ['tables', todoTables,
      `UPDATE data_dictionary_tables
          SET embed_text = $2, embedding = $3::vector, embedding_model = $4, embedded_at = now()
        WHERE table_name = $1`],
    ['columns', todoColumns,
      `UPDATE data_dictionary_columns
          SET embed_text = $2, embedding = $3::vector, embedding_model = $5, embedded_at = now()
        WHERE table_name = $1 AND column_name = $4`],
  ]) {
    for (const slice of batches(todo)) {
      const vecs = await embedBatch(slice.map(s => s.text));

      // One transaction per batch: a key that expires or a rate limit halfway
      // through leaves the rows already embedded committed, and the next run
      // picks up exactly where this one stopped.
      await client.query('BEGIN');
      for (let k = 0; k < slice.length; k++) {
        const { row, text } = slice[k];
        const vec = JSON.stringify(vecs[k]);
        await client.query(sql, kind === 'tables'
          ? [row.table_name, text, vec, model]
          : [row.table_name, text, vec, row.column_name, model]);
      }
      await client.query('COMMIT');

      done += slice.length;
      console.log(`  ${kind}: ${done}/${total}`);
    }
  }
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`\nstopped after ${done} of ${total}: ${e.message}`);
  console.error('Already-embedded rows are committed; run again to carry on.');
  process.exitCode = 1;
}

const { rows: [cov] } = await client.query(`
  SELECT count(*) FILTER (WHERE embedding IS NOT NULL)::int AS done,
         count(*)::int AS all_rows
    FROM data_dictionary_search`);
console.log(`\nembedded ${cov.done} of ${cov.all_rows} dictionary entries`);
if (cov.done === cov.all_rows) {
  console.log('\nThe chatbot can now search by meaning. Embed the user\'s question with');
  console.log(`input_type "query" on the same model (${model}), then:`);
  console.log('  SELECT kind, table_name, column_name, content');
  console.log('    FROM data_dictionary_search');
  console.log('   WHERE embedding IS NOT NULL');
  console.log('   ORDER BY embedding <=> $1');
  console.log('   LIMIT 10;');
}
await client.end();

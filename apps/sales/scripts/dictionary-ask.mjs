#!/usr/bin/env node
// Ask the data dictionary a question in English and see what the chatbot would
// retrieve for it.
//
//   node scripts/dictionary-ask.mjs "what do we call money owed to us"
//   node scripts/dictionary-ask.mjs --limit 5 "which table holds visit reports"
//   node scripts/dictionary-ask.mjs --full "how is pipeline value calculated"
//   node scripts/dictionary-ask.mjs --as-chatbot "..."
//
// --as-chatbot connects as the read-only chatbot_ro role instead of the
// application's own login, reading .env.chatbot.local. Use it to prove the bot
// can actually do retrieval with the privileges it has been given — a grant
// missing from that role is a failure the bot's author would otherwise meet
// first, in production. The password is read from the file, never passed on a
// command line, and never printed.
//
// This is the debugging tool for the retrieval half of the chatbot. When the
// bot answers a question with the wrong column, the question to ask first is
// whether it was given the wrong column — and this shows exactly that, without
// the bot in the way.
//
// The model is read from the database rather than configured here. The query
// and the documents must be embedded by the same model or the distances are
// meaningless, so the rows themselves are the authority on which model to use.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i === -1 ? null : argv[i + 1]; };
const FULL = argv.includes('--full');
const LIMIT = Number(opt('limit') ?? 8);
const question = argv.filter((a, i) =>
  !a.startsWith('--') && argv[i - 1] !== '--limit').join(' ').trim();

if (!question) {
  console.error('Usage: node scripts/dictionary-ask.mjs [--limit N] [--full] "your question"');
  process.exit(1);
}

const env = {};
for (const line of readFileSync(path.join(ROOT, '.env.local'), 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

// Which login to use. The API key still comes from .env.local — the read-only
// role is about database privilege, and has nothing to do with embedding.
const AS_CHATBOT = argv.includes('--as-chatbot');
let conn = {
  host: env.DB_HOST, port: Number(env.DB_PORT) || 5432, database: env.RISANSI_DB_NAME,
  user: env.DB_USER, password: env.DB_PASSWORD,
};
if (AS_CHATBOT) {
  const file = path.join(ROOT, '.env.chatbot.local');
  let bot;
  try {
    bot = {};
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m) bot[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    console.error(`--as-chatbot needs ${file}, which is missing.`);
    console.error('Create the role first: node --env-file=.env.local scripts/create-chatbot-role.cjs');
    process.exit(1);
  }
  conn = {
    host: bot.CHATBOT_DB_HOST, port: Number(bot.CHATBOT_DB_PORT) || 5432,
    database: bot.CHATBOT_DB_NAME, user: bot.CHATBOT_DB_USER,
    password: bot.CHATBOT_DB_PASSWORD,
  };
}

const client = new pg.Client({ ...conn, ssl: { rejectUnauthorized: false } });
await client.connect();

// Which model embedded these rows, and how much of the dictionary is covered.
// A search over a half-embedded dictionary silently cannot return the rows that
// were never embedded, so it says so rather than looking complete.
const { rows: models } = await client.query(`
  SELECT embedding_model, count(*)::int AS n
    FROM data_dictionary_search WHERE embedding IS NOT NULL
   GROUP BY 1 ORDER BY 2 DESC`);
const { rows: [cov] } = await client.query(`
  SELECT count(*)::int AS all_rows,
         count(*) FILTER (WHERE embedding IS NOT NULL)::int AS embedded
    FROM data_dictionary_search`);

if (!models.length) {
  console.error('Nothing is embedded yet. Run: node scripts/embed-dictionary.mjs');
  await client.end();
  process.exit(1);
}
if (models.length > 1) {
  console.error('Rows are embedded by more than one model, so distances are not comparable:');
  for (const m of models) console.error(`  ${m.embedding_model}: ${m.n}`);
  console.error('Re-embed everything with one model: node scripts/embed-dictionary.mjs --force');
  await client.end();
  process.exit(1);
}
const model = models[0].embedding_model;

// Embed the question. input_type 'query' is the other half of the 'document'
// the entries were embedded as — Voyage treats the pair asymmetrically and
// mixing them up costs real recall.
const isOpenAI = /^text-embedding/.test(model);
const call = () => (isOpenAI
  ? fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model, input: [question], dimensions: 1024 }),
    })
  : fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.VOYAGE_API_KEY}` },
      body: JSON.stringify({ model, input: [question], input_type: 'query', output_dimension: 1024 }),
    }));

// Asking two questions in a row trips Voyage's free tier, which allows three
// requests a minute. Waiting is the right answer for an interactive tool: the
// alternative is a person retyping their question at a stopwatch.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let res;
for (let attempt = 1; ; attempt++) {
  res = await call();
  if (res.ok) break;
  const retryable = res.status === 429 || (res.status >= 500 && res.status < 600);
  const body = await res.text();
  if (!retryable || attempt > 4) {
    console.error(`embedding the question failed: ${res.status} ${body.slice(0, 300)}`);
    await client.end();
    process.exit(1);
  }
  const ra = Number(res.headers.get('retry-after'));
  const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(45_000, 15_000 * attempt);
  console.error(`  rate limited, waiting ${Math.round(wait / 1000)}s (attempt ${attempt}/4)`);
  await sleep(wait);
}
const vector = JSON.stringify((await res.json()).data[0].embedding);

const { rows } = await client.query(`
  SELECT kind, table_name, column_name, domain, relevance, sensitivity, content,
         (embedding <=> $1::vector)::float8 AS distance
    FROM data_dictionary_search
   WHERE embedding IS NOT NULL
   ORDER BY embedding <=> $1::vector
   LIMIT $2`, [vector, LIMIT]);

const who = await client.query(
  `SELECT current_user AS u, current_setting('default_transaction_read_only') AS ro`);

console.log(`"${question}"`);
console.log(`as ${who.rows[0].u}${who.rows[0].ro === 'on' ? ' (read-only)' : ''}`
  + ` · ${model}, searching ${cov.embedded} of ${cov.all_rows} entries`
  + `${cov.embedded < cov.all_rows ? '  ← INCOMPLETE, some entries cannot be found' : ''}\n`);

for (const [i, r] of rows.entries()) {
  const name = r.kind === 'column' ? `${r.table_name}.${r.column_name}` : r.table_name;
  const tags = [r.domain, r.relevance, r.sensitivity !== 'none' && r.sensitivity]
    .filter(Boolean).join(' / ');
  // Cosine distance: 0 is identical, 1 is unrelated. Shown as a similarity
  // because "84%" is easier to judge at a glance than "0.16".
  console.log(`${String(i + 1).padStart(2)}. ${((1 - r.distance) * 100).toFixed(0).padStart(3)}%  ${r.kind === 'column' ? '' : '[table] '}${name}`);
  console.log(`      ${tags}`);
  const body = (r.content ?? '').split('\n').slice(1);          // line 1 is the name again
  const shown = FULL ? body : body.slice(0, 2);
  for (const l of shown) console.log(`      ${l}`);
  if (!FULL && body.length > 2) console.log(`      … ${body.length - 2} more line(s); --full to see them`);
  console.log('');
}

await client.end();

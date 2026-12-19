#!/usr/bin/env node
// Render every opportunity form once, for every stage, and make sure none throws.
//
//   node scripts/opp-forms-render-check.mjs
//
// A form that throws on its first render is the worst kind of bug: the page
// goes to "Something went wrong" with nothing in the console the user can see,
// and nothing on the server. The move form did exactly that for a day — its
// state initializer read the state it was creating — and no build step caught
// it, because it type-checks. This does what tsc cannot: it mounts the forms.
//
// Effects do not run under renderToStaticMarkup, so fetches, timers and server
// actions are never reached; they are stubbed only so the modules import.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const tmp = fs.mkdtempSync(path.join(ROOT, 'node_modules', '.ofr-'));

// Stubs for what the components import but never call at render time.
const stubs = {
  'next/navigation': `export const useRouter = () => ({ refresh() {}, push() {} }); export const usePathname = () => '/';`,
  'next/link': `import React from 'react'; export default ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children);`,
  'actions/risansi': `export const updateOpportunity = async () => ({ ok: true }); export const createPipelineOpportunity = async () => ({ ok: true, id: '1' }); export const deleteOpportunity = async () => ({ ok: true, data: null }); export const addSalesOrder = async () => ({ ok: true, data: null }); export const deleteSalesOrder = async () => ({ ok: true, data: null }); export const addPurchaseOrder = async () => ({ ok: true, data: null }); export const deletePurchaseOrder = async () => ({ ok: true, data: null }); export const listSalesOrders = async () => []; export const listPurchaseOrders = async () => []; export const saveQuotedDetails = async () => ({ ok: true, data: null }); export const updateWonFinalValue = async () => ({ ok: true, data: null }); export const quoteDefaults = async () => ({ market: null }); export const loadPurchaseOrders = async () => ({ rows: [], onOpportunity: null });`,
  'actions/risansi-opportunity-remarks': `export const addOpportunityRemark = async () => ({ ok: true }); export const listOpportunityRemarks = async () => [];`,
  'actions/risansi-portal-quotations': `export const listPortalQuotations = async () => ({ ready: [], blocked: [], error: null }); export const portalQuotationDetail = async () => ({ ok: false, error: 'stub' });`,
  'actions/risansi-opportunity-duplicate': `export const duplicateOpportunity = async () => ({ ok: true, data: { id: 1, stage: 'Prospect', quoteRef: null } });`,
};

const seen = new Map();
function compile(rel) {
  if (seen.has(rel)) return seen.get(rel);
  const out = path.join(tmp, rel.replace(/[\\/]/g, '__').replace(/\.tsx?$/, '') + '.mjs');
  seen.set(rel, out);
  let src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  // Rewrite imports to compiled siblings or stubs.
  src = src.replace(/from '([^']+)'/g, (m, spec) => {
    for (const [k, body] of Object.entries(stubs)) {
      if (spec === k || spec.endsWith('/' + k) || spec === '@/app/' + k) {
        const f = path.join(tmp, 'stub__' + k.replace(/[\\/]/g, '__') + '.mjs');
        if (!fs.existsSync(f)) fs.writeFileSync(f, body);
        return `from './${path.basename(f)}'`;
      }
    }
    let target = null;
    if (spec.startsWith('@/')) target = spec.slice(2);
    else if (spec.startsWith('./')) target = path.posix.join(path.posix.dirname(rel.replace(/\\/g, '/')), spec.slice(2));
    if (!target) return m;                                   // react, etc.
    for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) {
      if (fs.existsSync(path.join(ROOT, target + ext))) return `from './${path.basename(compile(target + ext))}'`;
    }
    return m;
  });
  fs.writeFileSync(out, ts.transpileModule(src, {
    fileName: rel,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, jsxImportSource: 'react' },
  }).outputText);
  return out;
}
const load = async (rel) => import('file:///' + compile(rel).split(path.sep).join('/'));

const { OppStageMoveModal } = await load('components/risansi/OppStageMoveModal.tsx');
const { OppReopenModal } = await load('components/risansi/OppReopenModal.tsx');
const { ALL_STAGES } = await load('lib/risansi-opportunity-fields.ts');

const opp = {
  id: 1, stage: 'Prospect', client_name: 'TEST CLIENT', client_code: 'TEST01',
  value_cr: 0.12, final_value_cr: null, offer_value_inr: 1200000, quote_ref: null,
  product: 'Pump', product_type: 'PCP', opportunity_category: 'New Requirement',
};

let bad = 0;
// 'Lost' is in the list because leaving Lost renders this same form with a
// justification banner on it — a path no other `from` exercises.
for (const from of ['Prospect', 'Suspect', 'Quoted', 'Lost']) {
  for (const target of ALL_STAGES) {
    if (target === from) continue;
    try {
      const html = renderToStaticMarkup(React.createElement(OppStageMoveModal, {
        opp: { ...opp, stage: from, quote_ref: from === 'Lost' ? 'RIL/QT/TEST/001' : opp.quote_ref },
        target, usdRate: 86,
        reopenReason: from === 'Lost' ? 'The customer came back and asked us to re-quote.' : undefined,
        onCancel() {}, onDone() {},
      }));
      const ok = html.includes(`${from} → ${target}`);
      if (!ok) bad++;
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} move form ${from} → ${target} (${html.length} chars)`);
    } catch (e) {
      bad++;
      console.log(`  FAIL move form ${from} → ${target}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
// The way out of Lost — step one, which collects the justification. Its own
// form rather than a stage of the move form, so it needs its own first render.
try {
  const html = renderToStaticMarkup(React.createElement(OppReopenModal, {
    opp: { ...opp, stage: 'Lost', quote_ref: 'RIL/QT/TEST/001', lost_to_competitor: 'Netzsch', lost_reason: 'Price — Too expensive' },
    onCancel() {}, onConfirm() {},
  }));
  // Every stage but Lost must be offered as a destination, and the loss being
  // cleared has to be on screen before anyone agrees to clear it.
  const missing = ALL_STAGES.filter(s => s !== 'Lost' && !html.includes(`>${s}<`));
  const showsLoss = html.includes('Netzsch');
  const offersLost = html.includes('>Lost<');
  if (missing.length) { bad++; console.log(`  FAIL reopen form offers no ${missing.join(', ')}`); }
  if (offersLost)     { bad++; console.log('  FAIL reopen form offers Lost as a destination'); }
  if (!showsLoss)     { bad++; console.log('  FAIL reopen form does not show the loss it is about to clear'); }
  if (!missing.length && !offersLost && showsLoss) {
    console.log(`  ok   reopen form (${html.length} chars) — ${ALL_STAGES.length - 1} destinations, loss shown`);
  }
} catch (e) {
  bad++;
  console.log(`  FAIL reopen form: ${e instanceof Error ? e.message : e}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

// Every field the forms ask for must be one updateOpportunity reads. From 26 Aug
// to 13 Sep the move to Quoted sent Market and Total Offer to an action that
// never looked at them, so both "saved" and were gone on reopening. A field
// that is rendered but not read is that bug again.
const { OPP_FIELDS } = await load('lib/risansi-opportunity-fields.ts');
const actions = fs.readFileSync(path.join(ROOT, 'app/actions/risansi.ts'), 'utf8');
const body = actions.slice(actions.indexOf('export async function updateOpportunity('));
const unread = OPP_FIELDS.map(f => f.name).filter(n => !body.includes(`formData.get('${n}')`));
for (const n of unread) { bad++; console.log(`  FAIL updateOpportunity never reads '${n}', which a form sends`); }
if (!unread.length) console.log('  ok   updateOpportunity reads every catalogue field');

// Every date the forms carry must reach the browser as text. A `date` column
// shipped raw serialises to "Wed Jul 15 2026 00:00:00 GMT+0400", which the
// form hands straight back on the next save: Postgres refuses it and the
// whole edit is lost. po_date was uncast for as long as Won existed (24 Sep).
//
// A date may be cast in the page itself, or by an optional-column helper the
// page interpolates — a column that only exists after its migration has run
// cannot be named outright, or the whole SELECT fails and the board renders
// empty (20 Nov 2026). Either place counts; being absent from both does not.
const board  = fs.readFileSync(path.join(ROOT, 'app/risansi/pipeline/page.tsx'), 'utf8');
const helper = fs.readFileSync(path.join(ROOT, 'lib/risansi-opp-columns.ts'), 'utf8');
// The helper only earns the exemption while it actually casts.
const helperCasts = helper.includes('::text AS');
const castAnywhere = (n) =>
  board.includes(`o.${n}::text`)
  || (helperCasts && board.includes(`optionalDateSel('${n}')`));
const uncast = OPP_FIELDS.filter(f => f.kind === 'date' && !castAnywhere(f.name));
for (const f of uncast) { bad++; console.log(`  FAIL the board ships ${f.name} without ::text — the form will send a JS Date back`); }
if (!uncast.length) console.log('  ok   every date field the board carries is cast to text');

console.log(bad ? `\n${bad} problem(s)` : '\nevery move form renders, every field is read, every date is text');
process.exit(bad ? 1 : 0);

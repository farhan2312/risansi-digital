#!/usr/bin/env node
// The complaint workflow's rules, exercised.
//
//   node scripts/complaint-flow-check.mjs      (runs as part of `npm run build`)
//
// severityOf against the sheet's truth table and the cases it does not cover;
// the gates that hold a complaint back and the ones that let it through; who
// holds it in each status; who may edit which page; the lifecycle arithmetic.
// Pure functions, so no database — a rule that changes here changes in the
// pages and the actions too, because they import the same module.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const tmp = fs.mkdtempSync(path.join(ROOT, 'node_modules', '.cf-'));
const src = fs.readFileSync(path.join(ROOT, 'lib', 'risansi-complaint-flow.ts'), 'utf8').replace(/^import type .*$/gm, '');
fs.writeFileSync(path.join(tmp, 'flow.mjs'), ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText);
const F = await import('file:///' + path.join(tmp, 'flow.mjs').split(path.sep).join('/'));
fs.rmSync(tmp, { recursive: true, force: true });

let bad = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(66)} ${JSON.stringify(got)}${ok ? '' : `  (want ${JSON.stringify(want)})`}`);
};

console.log('Criticality - four questions, two answers:');
const no = { risk_safety: false, risk_shutdown: false, risk_penalty: false, risk_repeat_failure: false };
check('nothing answered yet: no criticality',   F.severityOf({}), null);
check('all four No: Low',                       F.severityOf(no), 'Low');
check('safety risk: High',                      F.severityOf({ ...no, risk_safety: true }), 'High');
check('customer shutdown: High',                F.severityOf({ ...no, risk_shutdown: true }), 'High');
check('contractual penalty: High',              F.severityOf({ ...no, risk_penalty: true }), 'High');
check('repeat: High',                           F.severityOf({ ...no, risk_repeat_failure: true }), 'High');
check('partly answered, none Yes: Low',         F.severityOf({ risk_safety: false }), 'Low');
// The seven retired questions keep their columns so an old grade is still
// legible, but they must no longer move the answer.
check('a retired question cannot raise it',     F.severityOf({ ...no, risk_major_perf: true, risk_qty_over_5: true }), 'Low');
check('only four questions are asked',          F.RISK_FIELDS.length, 4);
check('all four are required',                  F.RISK_FIELDS.every(f => f.required), true);
// High and immediate response are the same statement now, deliberately.
check('High and immediate response agree',      F.isImmediateResponse({ ...no, risk_shutdown: true }), true);
check('Low is not an immediate response',       F.isImmediateResponse(no), false);

console.log('\nGates:');
const full = {
  complaint_date: '2026-09-13', channel: 'Email', complaint_category: 'Performance',
  // complaint_type and defect_category are no longer asked for, but a complaint
  // filed before the category existed still carries them, and routingOwner has
  // to keep working for those. Left in the fixture on purpose.
  complaint_type: 'Technical', defect_category: 'Leakage', defect_reason: 'Leakage from gland',
  responsible_department: 'QC & Production', details: 'x', contact_person: 'y',
  so_no: 'SO1', ec_no: 'EC1', pump_serial_no: 'SN1', pump_model: 'M1',
  ...no, risk_safety: false, risk_shutdown: false, risk_pump_failure: false, risk_major_perf: false, risk_repeat_failure: false,
};
check('Open → Under Investigation with pages 1–3 complete: no gate', F.gateFor('Open', 'Under Investigation', { values: full, severity: 'Low' }), []);
// The serial is not always on the pump or the paperwork (decided 18 Sep), so
// its absence holds nothing back; a missing pump model still does.
check('Open → Under Investigation with no pump serial: not held',
  F.gateFor('Open', 'Under Investigation', { values: { ...full, pump_serial_no: '' }, severity: 'Low' }), []);
check('Open → Under Investigation with no pump model: named',
  F.gateFor('Open', 'Under Investigation', { values: { ...full, pump_model: '' }, severity: 'Low' }), ['Order & Pump: Model as per name plate']);
check('Open → Under Investigation with risk unanswered: asks for the risk page',
  F.gateFor('Open', 'Under Investigation', { values: full, severity: null }),
  ['Risk & Criticality: answer the risk questions so the severity is known']);
check('High criticality may not skip the investigation',
  F.gateFor('Open', 'Action Pending', { values: full, severity: 'High' }).some(m => /investigated before anything else/.test(m)), true);
// The evidence gate that used to guard Resolved - a root cause from a High, an
// action or remarks from a Low - went with the status on 16 Dec 2026. It had
// been unreachable since Resolved stopped being a destination on 5 Dec, and it
// was NOT moved onto Closed: attaching an old gate to a new transition would
// start refusing closures nobody was warned about. Pinned as an absence so
// that reinstating it is a decision rather than an accident.
check('Low may close straight from Open with only remarks',
  F.gateFor('Open', 'Closed', { values: { ...full, status_remarks: 'sorted on the phone', closure_summary: 's', customer_satisfied: true }, severity: 'Low' }), []);
check('Resolved is not a destination any more',
  Object.values(F.NEXT).some(outs => outs.includes('Resolved')), false);
check('and it is off the strip entirely',
  F.STATUSES.includes('Resolved'), false);
const resolved = { ...full, root_cause: 'r', root_cause_category: 'Material', action_against: 'a', customer_confirmed: true,
  closure_summary: 's', customer_satisfied: true };
// The CAPA document stopped being a closure gate on 5 Dec 2026. A CAPA often
// arrives one or two months after the complaint is finished, and a vendor's
// arrives when the vendor sends it, so the gate held the record open rather
// than the work. Inverted rather than deleted, so anyone reinstating it is
// told it went on purpose: both slots stay attachable after closure instead.
check('High Customer Confirmation → Closed no longer waits on a CAPA document',
  F.gateFor('Customer Confirmation Pending', 'Closed', { values: resolved, severity: 'High' }), []);
check('Low Customer Confirmation → Closed needs no CAPA document',
  F.gateFor('Customer Confirmation Pending', 'Closed', { values: resolved, severity: 'Low' }), []);
const capaStaff = { id: 9, role: 'staff', departments: ['Purchase'] };
check('A CAPA may be filed on a closed complaint',
  F.canAttachCapa(capaStaff, { status: 'Closed', schema_version: 2, complaint_type: 'Technical' }), true);
check('A closed legacy complaint stays shut to CAPA files',
  F.canAttachCapa(capaStaff, { status: 'Closed', schema_version: 1, complaint_type: 'Technical' }), false);
check('Closure still locks page 5 itself for ordinary edits',
  F.canEditPage(capaStaff, { status: 'Closed', schema_version: 2, complaint_type: 'Technical' }, F.pageById(5)), false);
check('Closed blocked while a returnable is In Transit',
  F.gateFor('Customer Confirmation Pending', 'Closed', { values: { ...resolved, material_returnable: true, returnable_status: 'In Transit' }, severity: 'Low' }),
  ['Returnable material is still In Transit']);
// The customer's yes is no longer a gate - the Complaint Team closes manually.
// Inverted rather than deleted, so anyone reinstating the gate is told it went
// on purpose and not by accident.
check('Customer Confirmation Pending to Closed no longer waits on the customer',
  F.gateFor('Customer Confirmation Pending', 'Closed', { values: { ...resolved, customer_confirmed: null }, severity: 'Low' }),
  []);
check('Replacement Pending needs a replacement action category',
  F.gateFor('Customer Confirmation Pending', 'Replacement Pending', { values: { ...resolved, action_categories: ['Repair'], action_category: 'Repair', action_assigned_to: 5, target_completion_date: '2026-10-01' }, severity: 'Low' }),
  ['Corrective Action: the action category must be a replacement']);
check('Reopen: Closed → Under Investigation is a legal move', F.NEXT.Closed.includes('Under Investigation'), true);
check('every status has somewhere to go', F.STATUSES.every(s => F.NEXT[s].length > 0), true);


// ── The order of the workflow, 16 Dec 2026 ────────────────────────────────
// Asked for in these words: Action pending, Customer confirmation, Replacement
// pending, Closed, Customer feedback. The index in STATUSES IS the step on the
// strip, so this is the strip.
console.log('\nOrder:');
check('the workflow in order',
  [...F.STATUSES],
  ['Open', 'Under Investigation', 'Action Pending', 'Customer Confirmation Pending', 'Replacement Pending', 'Closed', 'Feedback']);
check('customer confirmation comes before any replacement',
  F.statusStep('Customer Confirmation Pending') < F.statusStep('Replacement Pending'), true);
check('closed comes before customer feedback',
  F.statusStep('Closed') < F.statusStep('Feedback'), true);
check('Resolved draws on the Closed step rather than falling to the start',
  F.statusStep('Resolved'), F.statusStep('Closed'));
check('the legacy two still land on their equivalents',
  [F.statusStep('In Progress'), F.statusStep('Awaiting Client')],
  [F.statusStep('Under Investigation'), F.statusStep('Customer Confirmation Pending')]);

// What the customer says decides whether anything is replaced, so the
// confirmation is the fork and the replacement is one of its two ways out.
check('a complaint may close straight from the customer confirmation',
  F.NEXT['Customer Confirmation Pending'].includes('Closed'), true);
check('or go to a replacement from it',
  F.NEXT['Customer Confirmation Pending'].includes('Replacement Pending'), true);
check('no status leaves a replacement as the only way forward',
  Object.values(F.NEXT).every(outs => !(outs.length === 1 && outs[0] === 'Replacement Pending')), true);
check('Action Pending no longer offers a replacement before the customer is asked',
  F.NEXT['Action Pending'].includes('Replacement Pending'), false);
check('feedback is asked for after closure',
  F.NEXT.Closed.includes('Feedback'), true);
check('both replacement and feedback are optional',
  [...F.OPTIONAL_STATUSES].sort(), ['Feedback', 'Replacement Pending']);

console.log('\nWhat it is called:');
check('Feedback reads as Customer Feedback', F.statusLabel('Feedback'), 'Customer Feedback');
check('the stored value is untouched', F.STATUSES.includes('Feedback'), true);
check('a status with no special name reads as itself', F.statusLabel('Action Pending'), 'Action Pending');

console.log('\nHolders:');
check('Under Investigation, technical → QC', F.holderFor('Under Investigation', { complaint_type: 'Technical', investigation_assigned_to: 7 }), { department: 'QC', userId: 7 });
check('Under Investigation, non-technical → Complaint Team', F.holderFor('Under Investigation', { complaint_type: 'Non-technical' }), { department: 'Complaint Team', userId: null });
check('Action Pending, free replacement → Quotation Team', F.holderFor('Action Pending', { action_category: 'Free Replacement', action_assigned_to: 3 }), { department: 'Quotation Team', userId: 3 });
check('Action Pending, repair → Billing Team', F.holderFor('Action Pending', { action_category: 'Repair' }).department, 'Billing Team');
check('Customer Confirmation Pending → the customer', F.holderFor('Customer Confirmation Pending', {}).department, 'Customer');
check('Open → Complaint Team', F.holderFor('Open', {}).department, 'Complaint Team');

console.log('\nWho may edit:');
const p = (id) => F.pageById(id);
const live = { status: 'Open', schema_version: 2, complaint_type: 'Technical' };
const team  = { id: 1, role: 'staff', departments: ['Complaint Team'] };
const qc    = { id: 2, role: 'staff', departments: ['QC'] };
const quote = { id: 3, role: 'staff', departments: ['Quotation Team'] };
const rep   = { id: 4, role: 'rep', departments: [] };
const admin = { id: 5, role: 'admin', departments: [] };
const nobody = { id: 6, role: 'staff', departments: [] };
check('Complaint Team edits registration', F.canEditPage(team, live, p(1)), true);
check('a rep edits registration on a client they work', F.canEditPage(rep, { ...live, worksClient: true }, p(1)), true);
check('a rep does not edit registration on a stranger\'s client', F.canEditPage(rep, { ...live, worksClient: false }, p(1)), false);
check('QC edits investigation on a technical complaint', F.canEditPage(qc, live, p(4)), true);
check('Complaint Team does not edit investigation on a technical complaint', F.canEditPage(team, live, p(4)), false);
check('Complaint Team edits investigation on a non-technical one', F.canEditPage(team, { ...live, complaint_type: 'Non-technical' }, p(4)), true);
check('Quotation Team does not edit investigation…', F.canEditPage(quote, live, p(4)), false);
check('…but does when named as the action assignee, on page 5', F.canEditPage(quote, { ...live, action_assigned_to: 3 }, p(5)), true);
check('staff with no department edits nothing', F.PAGES.every(pg => !F.canEditPage(nobody, live, pg)), true);
check('admin edits everything', F.PAGES.every(pg => F.canEditPage(admin, live, pg)), true);
check('a legacy record is read-only for the team', F.canEditPage(team, { ...live, schema_version: 1 }, p(1)), false);
// p(7), not p(8). There is no page 8 — pageById returns null for it, and
// canEditPage refuses a Closed complaint on line one, before it ever touches
// the page argument. So this read as passing while testing nothing: it would
// have passed with any page, present or absent.
check('a closed record is read-only for the team', F.canEditPage(team, { ...live, status: 'Closed' }, p(7)), false);
check('Purchase edits CAPA & documents', F.canEditPage({ id: 9, role: 'staff', departments: ['Purchase'] }, live, p(5)), true);
check('Billing edits returnable', F.canEditPage({ id: 9, role: 'staff', departments: ['Billing Team'] }, live, p(6)), true);

console.log('\nLifecycle:');
const log = [
  { to_status: 'Open', holder_department: 'Complaint Team', holder_user_id: null, created_at: '2026-09-01T00:00:00Z' },
  { to_status: 'Under Investigation', holder_department: 'QC', holder_user_id: 2, holder_name: 'RK', created_at: '2026-09-03T00:00:00Z' },
  { to_status: 'Customer Confirmation Pending', holder_department: 'Customer', holder_user_id: null, created_at: '2026-09-10T00:00:00Z' },
  { to_status: 'Closed', holder_department: 'Complaint Team', holder_user_id: null, created_at: '2026-09-12T00:00:00Z' },
];
const d = F.dwells(log, '2026-09-13T00:00:00Z');
check('four stretches', d.length, 4);
check('days per stretch', d.map(x => Math.round(x.days)), [2, 7, 2, 1]);
check('only an open final stretch is "current"', d.map(x => x.current), [false, false, false, false]);
const by = F.dwellByHolder(d);
check('QC · RK held it longest, and time after closure counts for nobody', by.map(x => `${x.key}:${Math.round(x.days)}`), ['QC · RK:7', 'Complaint Team:2', 'Customer:2']);
const open = F.dwells(log.slice(0, 2), '2026-09-13T00:00:00Z');
check('an open complaint\'s last stretch is current, 10 days and counting', [open[1].current, Math.round(open[1].days)], [true, 10]);


// ── The rules the October rebuild added ────────────────────────────────────
// Each replaced something the dashboard review found wrong, so they are pinned
// here rather than left to be rediscovered the same way.

console.log('\nHeadline status (four names over the seven sub-stages):');
check('Under Investigation reads as Open',         F.headlineStatus('Under Investigation'), 'Open');
check('Replacement Pending reads as Action Taken', F.headlineStatus('Replacement Pending'), 'Action Taken');
check('Feedback is its own headline',              F.headlineStatus('Feedback'), 'Feedback');
check('and Resolved rolls up to Closed',            F.headlineStatus('Resolved'), 'Closed');
check('the headlines end Closed, then Feedback',    [...F.HEADLINE_STATUSES], ['Open', 'Action Taken', 'Closed', 'Feedback']);
check('a legacy status still lands somewhere',     F.headlineStatus('Awaiting Client'), 'Action Taken');
check('an unknown status is not dropped',          F.headlineStatus('Nonsense'), 'Open');
// Four, not three: the legacy 'Awaiting Client' lands here too, which is what
// lets an old complaint and a new one appear under the same tile.
check('Action Taken covers its sub-stages and the legacy one',
  F.statusesUnderHeadline('Action Taken').sort(),
  ['Action Pending', 'Awaiting Client', 'Customer Confirmation Pending', 'Replacement Pending']);
check('Feedback is NOT open - the fix has landed', F.isOpenStatus('Feedback'), false);
check('Action Pending is still open',              F.isOpenStatus('Action Pending'), true);

console.log('\nImmediate response (a flag, not a severity grade):');
const noRisk = { risk_safety: false, risk_shutdown: false, risk_penalty: false, risk_repeat_failure: false };
check('all four no',                   F.isImmediateResponse(noRisk), false);
check('any one yes is immediate',      F.isImmediateResponse({ ...noRisk, risk_shutdown: true }), true);
check('a grading answer alone is not', F.isImmediateResponse({ ...noRisk, risk_qty_over_5: true }), false);
check('a retired question cannot grade it', F.severityOf({ ...noRisk, risk_qty_over_5: true }), 'Low');

console.log('\nOverdue (days since raised, per severity - not the target date):');
const SLA = { High: 2, Low: 7 };
const od = (status, severity, raised) => F.overdueFor({ status, severity, complaint_date: raised }, SLA, '2026-10-07');
check('High open 3 days: overdue',     od('Open', 'High', '2026-10-04').overdue, true);
check('High open 1 day: not yet',      od('Open', 'High', '2026-10-06').overdue, false);
check('Low open 3 days: well inside',  od('Open', 'Low', '2026-10-04').overdue, false);
check('overdue at Open is no-action',  od('Open', 'High', '2026-09-01').kind, 'no-action');
check('overdue after action is acted', od('Action Pending', 'High', '2026-09-01').kind, 'acted');
check('a closed complaint is never overdue', od('Closed', 'High', '2020-01-01').overdue, false);
check('Feedback is never overdue either',    od('Feedback', 'High', '2020-01-01').overdue, false);
// The 34-open-but-1-overdue bug: the old rule could only fire once a target
// date had been typed on page 5, so everything earlier than that was invisible.
check('an ungraded complaint is held to Low, not ignored', od('Open', null, '2020-01-01').overdue, true);

console.log('\nCost impact (the commercial flag, not the risk question):');
check('free replacement forces it', F.costImpactForced({ action_category: 'Free Replacement' }), true);
check('replace material forces it', F.costImpactForced({ action_category: 'Replace Material' }), true);
check('a visit does not',           F.costImpactForced({ action_category: 'Visit Planned' }), false);
check('an FR value forces it',      F.costImpactForced({ fr_material_value: 1200 }), true);
check('risk_cost_impact is a different question', F.costImpactForced({ risk_cost_impact: true }), false);

console.log('\nRouting (category decides; Type still answers for older rows):');
check('Performance goes to QC',        F.routingOwner({ complaint_category: 'Performance' }), 'QC');
check('Damage goes to QC',             F.routingOwner({ complaint_category: 'Damage' }), 'QC');
check('Supply Related stays in-house', F.routingOwner({ complaint_category: 'Supply Related' }), 'Complaint Team');
check('a pre-category row routes on its Type', F.routingOwner({ complaint_type: 'Technical' }), 'QC');
check('nothing known: Complaint Team', F.routingOwner({}), 'Complaint Team');

console.log('\nResponsible department, derived from the root cause:');
check('Wrong EC is the Quotation Team', F.responsibleDepartmentFor('Human Error', 'Wrong EC'), 'Quotation Team');
check('Design is the Drawing Team',     F.responsibleDepartmentFor('Design', null), 'Drawing Team');
// Null, not a guess: the Design and Process sub-lists are still pending, and a
// default here would read as a finding rather than as an absence.
check('an unknown sub stays unanswered', F.responsibleDepartmentFor('Human Error', 'Something else'), null);

console.log('\nCascading options:');
const casc = { complaint_subcategory: { 'Supply Related': ['Excess', 'Short'], 'Damage': ['Joint'] } };
const subField = { name: 'complaint_subcategory', label: 'Sub-category', type: 'select', lookup: 'complaint_subcategory', parentField: 'complaint_category' };
check('options follow the parent',            F.optionsFor(subField, { complaint_category: 'Supply Related' }, {}, casc), ['Excess', 'Short']);
check('a different parent, a different list', F.optionsFor(subField, { complaint_category: 'Damage' }, {}, casc), ['Joint']);
check('no parent answered yet: nothing',      F.optionsFor(subField, {}, {}, casc), []);
// Client Related has no sub-list seeded yet, so this must be empty rather than
// falling back to every sub-category there is.
check('a parent with nothing under it',       F.optionsFor(subField, { complaint_category: 'Client Related' }, {}, casc), []);

console.log('\nSaving page 2 moves an open complaint on:');
check('page 2 on an Open complaint',          F.statusAfterSavingPage(2, 'Open'), 'Under Investigation');
check('page 2 later in the flow does nothing', F.statusAfterSavingPage(2, 'Action Pending'), null);
check('another page does nothing',            F.statusAfterSavingPage(1, 'Open'), null);

// Conditional fields, every one of them, generically.
//
// A field that only appears once its gate is answered is invisible when the
// rule is wrong, and nobody notices until someone goes looking for a box that
// is not there. That is how a too-eager asList hid fifteen fields at once —
// the CAPA departments, the vendor details, the FR charge values and the
// whole Returnable Material page — by sending booleans down the list branch,
// where `true` was compared against the string 'true'.
//
// Driven off PAGES rather than a hand-written list, so a new gated field is
// covered the moment it is added.
console.log('\nConditional fields appear when their gate is answered:');
const gated = PAGES_GATED(F);
for (const { field, page } of gated) {
  const g = field.showWhen;
  for (const want of g.equals) {
    const shown = F.isFieldShown(field, { [g.field]: want });
    check(`${field.name} shown when ${g.field} = ${JSON.stringify(want)}`, shown, true);
  }
  // And stays away when the gate says no. A bool gate answered false, or a
  // value that is on nobody's list.
  const off = typeof g.equals[0] === 'boolean' ? !g.equals[0] : '__nothing__';
  check(`${field.name} hidden when ${g.field} = ${JSON.stringify(off)}`,
    F.isFieldShown(field, { [g.field]: off }), false);
}
check('every gated field was exercised', gated.length > 0, true);

// A multi gate still matches on membership, which is what asList is for.
const frField = gated.find(x => x.field.name === 'fr_ec_no')?.field;
if (frField) {
  check('FR field shown for a list holding the answer',
    F.isFieldShown(frField, { action_categories: ['Free Replacement', 'Visit'] }), true);
  check('FR field shown for a pg text[] literal',
    F.isFieldShown(frField, { action_categories: '{Free Replacement,Visit}' }), true);
  check('FR field shown for a single string answer',
    F.isFieldShown(frField, { action_categories: 'Free Replacement' }), true);
  check('FR field hidden for a list without it',
    F.isFieldShown(frField, { action_categories: ['Visit'] }), false);
}

// The company-wide edit override (app_settings.complaint_edit_override).
//
// It exists to lift exactly three refusals — a legacy row, a closed row, and
// a department list almost nobody is on — so each is asserted directly. The
// last two cases are the ones that matter when it is switched back off: it
// must not widen anything else, and with the flag absent the rules must be
// precisely what they were.
console.log('\nComplaint edit override:');
const staff = { id: 99, role: 'rep', departments: [] };
const closed = { status: 'Closed', schema_version: 2 };
const legacy = { status: 'Open', schema_version: 1 };
const openRow = { status: 'Open', schema_version: 2 };
const p6 = F.pageById(6);
check('closed row, no override: refused',   F.canEditPage(staff, closed, p6), false);
check('closed row, override: allowed',      F.canEditPage({ ...staff, override: true }, closed, p6), true);
check('legacy row, no override: refused',   F.canEditPage(staff, legacy, p6), false);
check('legacy row, override: allowed',      F.canEditPage({ ...staff, override: true }, legacy, p6), true);
check('no department, no override: refused', F.canEditPage(staff, openRow, p6), false);
check('no department, override: allowed',   F.canEditPage({ ...staff, override: true }, openRow, p6), true);
// Off is the default: a missing flag must behave exactly as before it existed.
check('override absent behaves as off',     F.canEditPage(staff, closed, p6), false);
check('override false behaves as off',      F.canEditPage({ ...staff, override: false }, closed, p6), false);
// It relaxes editing only. Moving a complaint between statuses is a separate
// rule and the override must not touch it, or a closed complaint could be
// reopened by anyone while the switch is on.
check('override does not grant status moves', F.canMove({ ...staff, override: true }, closed), false);

console.log('\nPage list:');
// Reordering the tabs broke three checks above and the page list itself was
// asserted nowhere, so a wrong order could only ever surface as somebody else's
// test failing for a reason that looked unrelated. It is asserted outright now.
// Ids run 1..7 in display order; a tab that moves has to be moved here too.
const EXPECTED_PAGES = [
  [1, 'registration',  'Registration'],
  [2, 'order',         'Order & Pump'],
  [3, 'risk',          'Risk & Criticality'],
  [4, 'investigation', 'Containment Action / Action Register'],
  [5, 'action',        'Corrective Action / CAPA'],
  [6, 'returnable',    'Returnable Material & Follow-up'],
  [7, 'closure',       'Closure & Management Review'],
];
check('seven pages', F.PAGES.length, EXPECTED_PAGES.length);
EXPECTED_PAGES.forEach((want, i) => {
  const pg = F.PAGES[i];
  check('position ' + (i + 1) + ' is ' + want[1],
    pg ? pg.id + '|' + pg.slug + '|' + pg.title : '(missing)',
    want[0] + '|' + want[1] + '|' + want[2]);
  check('position ' + (i + 1) + ' id equals its step', pg ? F.pageStep(pg) : -1, i + 1);
});

console.log(bad ? `\n${bad} FAILURE(S)` : '\nevery rule behaves');
process.exit(bad ? 1 : 0);

function PAGES_GATED(F) {
  return F.PAGES.flatMap(p => p.fields.filter(f => f.showWhen).map(f => ({ field: f, page: p.title })));
}

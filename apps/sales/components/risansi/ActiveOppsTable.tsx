'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { stageTone } from '@/lib/risansi-stage-tone';
import { useRouter } from 'next/navigation';
import { EditOppDrawer, type EditableOpp } from './EditOppDrawer';
import { DuplicateOppModal } from './DuplicateOppModal';
import { fmtUsdFromCr } from '@/lib/risansi-utils';
import { ALL_STAGES } from '@/lib/risansi-opportunity-fields';
import { pctForProbabilityCode, probabilityCodeDisplay } from '@/lib/risansi-probability-codes';
import { useTableSort, SortTH } from './SortTH';
import { MobileSort } from './MobileSort';
import type { SortableColumn } from '@/lib/risansi-table-sort';

const PAGE_SIZE = 50;

const BAR: CSSProperties = {
  display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
  margin: '0 0 8px', padding: '8px 12px', borderRadius: 8,
  border: '1px solid var(--accent-line)', background: 'var(--accent-soft)',
};
const BAR_BTN: CSSProperties = {
  padding: '6px 12px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
  border: '1px solid var(--line-strong)', borderRadius: 6,
  background: 'var(--bg-paper)', color: 'var(--fg-2)', cursor: 'pointer',
};

// A Prospect or a Suspect has no quote date, and the column read "—" for every
// one of them. It carries the enquiry date instead, marked as such, so the
// first column always says when the deal entered the book. Sorting follows.
const dateOf = (o: EditableOpp) => o.quote_date || o.enquiry_date || '';

// Stage sorts down the pipeline, not down the alphabet, and ALL_STAGES is the
// list the rest of the module already works from.
// The labels are for the phone sort menu, where this table is cards and has no
// header row to tap.
const COLS: SortableColumn<EditableOpp>[] = [
  { key: 'date',    kind: 'date',   label: 'Quote / enquiry date', value: dateOf },
  { key: 'client',  kind: 'text',   label: 'Client',               value: o => o.client_name },
  { key: 'stage',   kind: 'status', label: 'Stage', order: ALL_STAGES, value: o => o.stage },
  { key: 'value',   kind: 'number', label: 'Value',                value: o => o.value_cr },
  // Sorted on the odds the code stands for, not on the code itself: the codes
  // run 1 = 90% down to 4 = 10%, so sorting the label would put the least
  // likely deals at the top and call it ascending.
  { key: 'prob',    kind: 'number', label: 'Probability',
    value: o => pctForProbabilityCode(o.probability_code) ?? -1 },
  // Project and type are two different things; joining them with a dot made
  // one column that reads "PCP · PCP" wherever the old product column holds a
  // copy of the type.
  { key: 'product', kind: 'text',   label: 'Project',
    value: o => (o.product && o.product !== o.product_type ? o.product : '') },
  { key: 'eta',     kind: 'text',   label: 'Expected close',       value: o => o.eta_text },
];

export function ActiveOppsTable({ opps, usdRate }: { opps: EditableOpp[]; usdRate?: number }) {
  const router = useRouter();
  const [selectedOpp, setSelectedOpp] = useState<EditableOpp | null>(null);
  const [page, setPage] = useState(0);
  // Ticked rows, by id. Kept across paging and sorting on purpose: a rep
  // picking three plants out of 400 rows should not lose two of them to a
  // column click.
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [duplicating, setDuplicating] = useState(false);
  // Every opportunity is already here; the pages below are slices of this
  // array, not of a query, so the sort belongs in memory and covers all of them.
  const { rows: sorted, sort, sortBy, mobile } = useTableSort(opps, COLS);

  // A new sort re-decides which rows are first, so staying on page 7 would hide
  // exactly the rows the click was asking for.
  useEffect(() => { setPage(0); }, [sort.key, sort.dir]);

  if (opps.length === 0) {
    return (
      <div style={{ padding: 32, textAlign: 'center', color: 'var(--fg-3)', fontSize: 13 }}>
        No open opportunities
      </div>
    );
  }

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage  = Math.min(page, pageCount - 1);
  const start     = safePage * PAGE_SIZE;
  const rows      = sorted.slice(start, start + PAGE_SIZE);

  const toggle = (id: string) => setTicked(s => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // The header box acts on THIS page, not on all 400 rows — a select-all that
  // silently ticks nine pages is how somebody duplicates the whole pipeline.
  const allOnPageTicked = rows.length > 0 && rows.every(o => ticked.has(String(o.id)));
  const togglePage = () => setTicked(s => {
    const next = new Set(s);
    if (allOnPageTicked) for (const o of rows) next.delete(String(o.id));
    else for (const o of rows) next.add(String(o.id));
    return next;
  });
  const chosen = opps.filter(o => ticked.has(String(o.id)));

  return (
    <>
      {/* Only shows on a phone, where the header row below is hidden. */}
      <div className="r-mobile-only" style={{ margin: '4px 0 8px' }}>
        <MobileSort {...mobile} />
      </div>

      {chosen.length > 0 && (
        <div style={BAR}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>
            {chosen.length} selected
          </span>
          <button type="button" style={BAR_BTN} onClick={() => setDuplicating(true)}>
            Duplicate
          </button>
          <button type="button" style={{ ...BAR_BTN, border: 'none', background: 'none', color: 'var(--brand-blue)', textDecoration: 'underline' }}
                  onClick={() => setTicked(new Set())}>
            Clear
          </button>
        </div>
      )}
      <div style={{ overflowX: 'auto', marginTop: 4 }}>
        <table className="r-cards" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ background: 'var(--bg-elev)' }}>
              {/* Not sortable: it is a control, not a value. */}
              <th style={{ ...TH, width: 30, paddingRight: 0 }} className="r-no-card">
                <input
                  type="checkbox"
                  aria-label={allOnPageTicked ? 'Clear this page' : 'Tick every row on this page'}
                  checked={allOnPageTicked}
                  onChange={() => togglePage()}
                  onClick={e => e.stopPropagation()}
                  style={{ cursor: 'pointer' }}
                />
              </th>
              <SortTH {...sortBy('date')}    style={TH}>Quote / Enquiry Date</SortTH>
              <SortTH {...sortBy('client')}  style={TH}>Client</SortTH>
              <SortTH {...sortBy('stage')}   style={TH}>Stage</SortTH>
              <SortTH {...sortBy('value')}   style={TH} align="right">Value</SortTH>
              <SortTH {...sortBy('prob')}    style={TH} align="right">Prob.</SortTH>
              <SortTH {...sortBy('product')} style={TH}>Project &amp; Notes</SortTH>
              <SortTH {...sortBy('eta')}     style={TH}>Expected Close</SortTH>
            </tr>
          </thead>
          <tbody>
            {rows.map(opp => {
              const stageColor = stageTone(opp.stage);
              return (
                <tr
                  key={opp.id}
                  onClick={() => setSelectedOpp(opp)}
                  style={{ borderBottom: '1px solid var(--line)', cursor: 'pointer', transition: 'background 100ms' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg-elev)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  {/* Its own cell, and its own click: ticking a row must not
                      open the drawer behind the dialog. */}
                  <td style={{ ...TD, width: 30, paddingRight: 0 }} className="r-no-card" onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${opp.client_name ?? opp.id}`}
                      checked={ticked.has(String(opp.id))}
                      onChange={() => toggle(String(opp.id))}
                      style={{ cursor: 'pointer' }}
                    />
                  </td>
                  <td data-label="Quote / Enquiry Date" style={{ ...TD, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', whiteSpace: 'nowrap' }}>
                    {opp.quote_date ? opp.quote_date
                      : opp.enquiry_date ? (
                        <span title="No quotation yet — this is the enquiry date">
                          {opp.enquiry_date}
                          <span style={{ marginLeft: 5, fontSize: 9, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--fg-4)' }}>enq</span>
                        </span>
                      ) : '—'}
                  </td>
                  <td data-label="Client" style={TD}>
                    <div style={{ fontWeight: 600, color: 'var(--fg)', fontSize: 12 }}>{opp.client_name}</div>
                    <div style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--font-mono)', marginTop: 1 }}>{opp.client_code}</div>
                  </td>
                  <td data-label="Stage" style={TD}>
                    <span style={{
                      padding: '3px 8px', borderRadius: 12, fontSize: 11, fontWeight: 600,
                      background: `${stageColor}18`, color: stageColor, border: `1px solid ${stageColor}40`,
                    }}>
                      {opp.stage}
                    </span>
                  </td>
                  <td data-label="Value" style={{ ...TD, textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--title)', whiteSpace: 'nowrap' }}>
                    {opp.value_cr ? `₹${(opp.value_cr * 100).toFixed(1)}L` : '—'}
                    {opp.value_cr && usdRate ? (
                      <div style={{ fontSize: 10, fontWeight: 400, color: 'var(--fg-3)', marginTop: 1 }}>
                        ≈ {fmtUsdFromCr(opp.value_cr, usdRate)}
                      </div>
                    ) : null}
                  </td>
                  {/* The odds, the way the kanban card already shows them.
                      The code alone means nothing to anybody who has not
                      memorised the scale, so the percentage leads and the
                      code sits under it; the tooltip spells out both. */}
                  <td data-label="Prob." style={{ ...TD, textAlign: 'right', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}
                      title={probabilityCodeDisplay(opp.probability_code)}>
                    {pctForProbabilityCode(opp.probability_code) != null ? (
                      <>
                        <div style={{ fontWeight: 600, color: 'var(--fg-2)' }}>
                          {pctForProbabilityCode(opp.probability_code)}%
                        </div>
                        <div style={{ fontSize: 10, fontWeight: 400, color: 'var(--fg-3)', marginTop: 1 }}>
                          code {opp.probability_code}
                        </div>
                      </>
                    ) : (
                      <span style={{ color: 'var(--fg-3)' }}>&mdash;</span>
                    )}
                  </td>
                  <td data-label="Project & Notes" style={{ ...TD, maxWidth: 340 }}>
                    <div style={{ color: 'var(--fg)' }}>
                      {opp.product}{opp.product_type ? ` · ${opp.product_type}` : ''}
                      {opp.auto_created && (
                        <span style={{
                          fontSize: 9, fontWeight: 600, padding: '1px 5px', borderRadius: 4, marginLeft: 6,
                          background: 'var(--accent-soft)', color: 'var(--brand-blue)', textTransform: 'uppercase', letterSpacing: '0.05em',
                        }}>⚡ Auto</span>
                      )}
                    </div>
                    {opp.notes && (
                      <div style={{
                        fontSize: 10, color: 'var(--fg-3)', marginTop: 2, lineHeight: 1.4,
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                      }}>
                        {opp.notes}
                      </div>
                    )}
                  </td>
                  <td data-label="Expected Close" style={{ ...TD, color: 'var(--fg-3)', fontFamily: 'var(--font-mono)', fontSize: 11, whiteSpace: 'nowrap' }}>
                    {opp.eta_text || '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        padding: '10px 12px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--fg-3)',
      }}>
        <span>
          {start + 1}–{Math.min(start + PAGE_SIZE, sorted.length)} of {sorted.length}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <PageBtn label="‹ Prev" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} />
          <span style={{ fontFamily: 'var(--font-mono)', minWidth: 70, textAlign: 'center' }}>
            Page {safePage + 1} / {pageCount}
          </span>
          <PageBtn label="Next ›" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} />
        </div>
      </div>

      {duplicating && (
        <DuplicateOppModal
          opps={chosen.map(o => ({ id: o.id, stage: o.stage, client_id: o.client_id,
                                   client_name: o.client_name, quote_ref: o.quote_ref }))}
          onCancel={() => setDuplicating(false)}
          onDone={() => { setDuplicating(false); setTicked(new Set()); router.refresh(); }}
        />
      )}

      {selectedOpp && (
        <EditOppDrawer
          opp={selectedOpp}
          // The board passes this; this table did not, so the drawer fell back
          // to "editable" for everyone and offered actions the server then
          // refused — the way out of Lost among them.
          canEdit={selectedOpp.can_edit !== false}
          usdRate={usdRate}
          onClose={() => { setSelectedOpp(null); router.refresh(); }}
        />
      )}
    </>
  );
}

function PageBtn({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      style={{
        padding: '5px 10px', borderRadius: 6, fontSize: 12, fontFamily: 'inherit',
        border: '1px solid var(--line-strong)',
        background: disabled ? 'var(--bg-elev)' : 'var(--bg-paper)',
        color: disabled ? 'var(--fg-3)' : 'var(--fg-2)',
        cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1,
      }}
    >
      {label}
    </button>
  );
}

const TH: CSSProperties = {
  padding: '9px 12px', textAlign: 'left', fontSize: 11, fontWeight: 600,
  color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '0.06em',
  borderBottom: '2px solid var(--line)', whiteSpace: 'nowrap', background: 'var(--bg-elev)',
};

const TD: CSSProperties = { padding: '10px 12px', verticalAlign: 'middle' };

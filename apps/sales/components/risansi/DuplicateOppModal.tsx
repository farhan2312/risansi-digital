'use client';

import { useCallback, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { duplicateOpportunity } from '@/app/actions/risansi-opportunity-duplicate';
import { STAGE_RANK, stageHasQuote, type OppStage } from '@/lib/risansi-opportunity-fields';
import { PortalQuotationPicker } from './PortalQuotationPicker';
import type { PortalQuotationDetail } from '@/lib/risansi-portal-quotation';

// Confirming a duplicate, for one opportunity or for a table full of them.
//
// One component for both entry points, because the question is the same in each
// and the rules behind it are the fiddly part: a copy at a quote stage needs its
// OWN quotation, and a closed deal cannot be copied at all. Written twice, the
// two copies would answer that question differently within a month.

/** The minimum this needs to know about a row. The tables carry much more. */
export interface DuplicatableOpp {
  id: string | number;
  stage: string;
  client_id?: number | string | null;
  client_name?: string | null;
  quote_ref?: string | null;
}

/** What each selected row is waiting on, or what became of it. */
interface RowState {
  quotationId: string;
  quoteRef: string;
  version: number | null;
  madeId?: number;
  error?: string;
}

const closed = (stage: string) => (STAGE_RANK[stage as OppStage] ?? 0) >= 4;

/** A row that has been asked about but not answered. */
const BLANK: RowState = { quotationId: '', quoteRef: '', version: null };

export function DuplicateOppModal({ opps, onCancel, onDone }: {
  opps: DuplicatableOpp[];
  onCancel: () => void;
  /** Called once every copy that could be made has been made. */
  onDone: (madeIds: number[]) => void;
}) {
  const router = useRouter();
  const [state, setState] = useState<Record<string, RowState>>({});
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState('');
  const [done, setDone]   = useState<number[] | null>(null);

  // Split once, because every sentence below depends on it.
  const refused  = opps.filter(o => closed(o.stage));
  const copyable = opps.filter(o => !closed(o.stage));
  const needQuote = copyable.filter(o => stageHasQuote(o.stage as OppStage));
  const unanswered = needQuote.filter(o => !state[String(o.id)]?.quotationId);

  const setRow = useCallback((id: string, patch: Partial<RowState>) => {
    setState(s => ({ ...s, [id]: { ...BLANK, ...s[id], ...patch } }));
  }, []);

  const run = useCallback(async () => {
    setBusy(true);
    setError('');
    const made: number[] = [];
    const failures: Record<string, RowState> = {};
    for (const o of copyable) {
      const key = String(o.id);
      const r = await duplicateOpportunity(Number(o.id), { portalQuotationId: state[key]?.quotationId || null });
      if (r.ok) made.push(r.data.id);
      // Each row is its own call, so one refusal does not cost the rest. The
      // ones that failed keep their reason on screen beside the row.
      else failures[key] = { ...BLANK, ...state[key], error: r.error };
    }
    setState(s => ({ ...s, ...failures }));
    setBusy(false);
    setDone(made);
    if (made.length) router.refresh();
    if (!Object.keys(failures).length) onDone(made);
    else if (!made.length) setError('Nothing was copied.');
  }, [copyable, state, router, onDone]);

  const n = copyable.length;

  return (
    <div style={SCRIM} onClick={e => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div style={PANEL} role="dialog" aria-modal="true" aria-label="Duplicate opportunity">
        <h2 style={H2}>
          {n === 0 ? 'Nothing here can be copied'
            : n === 1 ? 'Duplicate this opportunity'
            : `Duplicate ${n} opportunities`}
        </h2>

        {done ? (
          <div style={{ fontSize: 12.5, lineHeight: 1.6, color: 'var(--fg-2)' }}>
            {done.length > 0 && (
              <p style={{ margin: '0 0 8px' }}>
                {done.length === 1 ? 'One copy was made' : `${done.length} copies were made`}
                {' '}— {done.map(i => `#${i}`).join(', ')}.
              </p>
            )}
            {copyable.filter(o => state[String(o.id)]?.error).map(o => (
              <p key={o.id} style={{ margin: '0 0 6px', color: 'var(--neg-strong)' }}>
                #{o.id} was not copied: {state[String(o.id)]?.error}
              </p>
            ))}
          </div>
        ) : (
          <>
            <p style={LEAD}>
              The copy keeps the stage, the client, the value and everything recorded
              about the enquiry. The purchase order and invoice are left off — a second
              row carrying the same PO would double-count it in Order in Hand.
            </p>

            {copyable.map(o => {
              const key = String(o.id);
              const row = state[key];
              const wants = stageHasQuote(o.stage as OppStage);
              return (
                <div key={key} style={ROW}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{o.client_name ?? `#${o.id}`}</span>
                    <span style={TAG}>{o.stage}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>#{o.id}</span>
                  </div>

                  {wants ? (
                    <>
                      <p style={{ ...NOTE, marginTop: 6 }}>
                        A copy at {o.stage} needs its own quotation. Its date, product type,
                        total and pump lines come from the one you pick
                        {o.quote_ref ? <> — not from {o.quote_ref}</> : null}. The original&apos;s
                        quotation documents are not copied, since they are a different offer.
                      </p>
                      <PortalQuotationPicker
                        clientId={o.client_id == null ? null : Number(o.client_id)}
                        oppId={Number(o.id)}
                        excludeOppId={Number(o.id)}
                        chosenNumber={row?.quoteRef}
                        chosenVersion={row?.version ?? null}
                        onPick={(d: PortalQuotationDetail) =>
                          setRow(key, { quotationId: d.id, quoteRef: d.number, version: d.version, error: undefined })}
                        onClear={() => setRow(key, { quotationId: '', quoteRef: '', version: null })}
                        disabled={busy}
                      />
                    </>
                  ) : (
                    <p style={NOTE}>
                      Line items and quotation documents are copied across.
                    </p>
                  )}

                  {row?.error && <div style={ERR}>{row.error}</div>}
                </div>
              );
            })}

            {refused.length > 0 && (
              <div style={WARN}>
                {refused.length === 1
                  ? <>#{refused[0].id} is {refused[0].stage} and cannot be copied.</>
                  : <>{refused.length} of the selected deals are Won, Lost or Dropped and cannot be copied.</>}
                {' '}A closed deal is defined by its purchase order or its outcome, and
                neither of those can belong to a copy. Raise a new opportunity instead.
              </div>
            )}

            {unanswered.length > 0 && (
              <div style={NOTE}>
                {unanswered.length === 1
                  ? 'Pick a quotation above to continue.'
                  : `${unanswered.length} of these still need a quotation.`}
              </div>
            )}

            {error && <div style={ERR}>{error}</div>}
          </>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" style={GHOST} disabled={busy} onClick={done ? () => onDone(done) : onCancel}>
            {done ? 'Close' : 'Cancel'}
          </button>
          {!done && n > 0 && (
            <button
              type="button"
              style={{ ...PRIMARY, opacity: busy || unanswered.length ? 0.5 : 1,
                       cursor: busy || unanswered.length ? 'not-allowed' : 'pointer' }}
              disabled={busy || unanswered.length > 0}
              onClick={run}
            >
              {busy ? 'Copying…' : n === 1 ? 'Duplicate' : `Duplicate ${n}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const SCRIM: CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000,
  display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 24, overflowY: 'auto',
};
const PANEL: CSSProperties = {
  width: '100%', maxWidth: 620, background: 'var(--bg-paper)', color: 'var(--fg)',
  border: '1px solid var(--line)', borderRadius: 10, padding: 20,
  boxShadow: '0 20px 50px rgba(0,0,0,0.3)',
};
const H2: CSSProperties = { margin: '0 0 10px', fontSize: 16, fontWeight: 700, color: 'var(--title)' };
const LEAD: CSSProperties = { margin: '0 0 14px', fontSize: 12.5, lineHeight: 1.6, color: 'var(--fg-2)' };
const ROW: CSSProperties = {
  padding: 12, borderRadius: 8, border: '1px solid var(--line)',
  background: 'var(--bg-elev)', marginBottom: 10,
};
const TAG: CSSProperties = {
  fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
  color: 'var(--fg-3)', background: 'var(--bg-sunk)', borderRadius: 4, padding: '1px 6px',
};
const NOTE: CSSProperties = { margin: '0 0 8px', fontSize: 11.5, lineHeight: 1.55, color: 'var(--fg-3)' };
const WARN: CSSProperties = {
  fontSize: 11.5, lineHeight: 1.55, margin: '0 0 10px', padding: '8px 10px', borderRadius: 6,
  color: 'var(--warn-strong)', background: 'var(--warn-soft)', border: '1px solid var(--warn)',
};
const ERR: CSSProperties = {
  fontSize: 11.5, lineHeight: 1.5, marginTop: 8, padding: '7px 10px', borderRadius: 6,
  color: 'var(--neg-strong)', background: 'var(--neg-soft)', border: '1px solid var(--neg)',
};
const GHOST: CSSProperties = {
  padding: '8px 14px', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
  border: '1px solid var(--line-strong)', borderRadius: 6,
  background: 'var(--bg-paper)', color: 'var(--fg-2)', cursor: 'pointer',
};
const PRIMARY: CSSProperties = {
  padding: '8px 14px', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
  border: '1px solid var(--accent-line)', borderRadius: 6,
  background: 'var(--accent-fill)', color: 'var(--on-accent)',
};

'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { listPortalQuotations, portalQuotationDetail } from '@/app/actions/risansi-portal-quotations';
import type { PortalQuotation, BlockedQuotation, PortalQuotationDetail } from '@/lib/risansi-portal-quotation';

// Picking the quotation instead of typing it.
//
// Everything this shows already exists in the selection portal. The rep used to
// read it off the document and type it back in — the number, the date, the
// product type, the total, and every pump line — which is both the slowest part
// of moving a deal to Quoted and the only part that can silently be wrong.
//
// WHY THE REFUSALS ARE LISTED RATHER THAN HIDDEN
//
// A quotation is pickable only once it has a frozen client version, its enquiry
// has been released to operation, and it carries an ERP serial. Hide the rest
// and a rep whose quotation is one step short sees an empty list, concludes the
// portal has lost it, and raises a second one. So the near-misses are shown,
// greyed, each with the step that is missing — the list doubles as the
// instruction for what to go and do.

/** The date a quotation carries, as a reader reads it. Hand-rolled: see below. */
function quoteDay(iso: string | null): string {
  if (!iso) return '—';
  // toLocaleDateString in a client component renders one string on the server
  // and another in the browser, and React calls that a hydration error. The
  // date arrives as a plain yyyy-mm-dd from a ::text cast, so there is no zone
  // to convert — it is split rather than parsed.
  const [y, m, d] = iso.slice(0, 10).split('-');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mi = Number(m) - 1;
  return mi >= 0 && mi < 12 ? `${Number(d)} ${MON[mi]} ${y}` : iso.slice(0, 10);
}

/** Rupees, grouped the Indian way, without a locale call. */
function inr(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const s = Math.round(n).toString();
  if (s.length <= 3) return `₹${s}`;
  const head = s.slice(0, -3), tail = s.slice(-3);
  return `₹${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

export function PortalQuotationPicker({
  clientId, oppId, chosenNumber, chosenVersion, onPick, onClear, disabled = false, excludeOppId,
}: {
  clientId?: number | null;
  oppId?: number | null;
  /** The number already on the form, picked or stored. */
  chosenNumber?: string;
  /** The client-track version that was pulled, when this came from the portal. */
  chosenVersion?: number | null;
  onPick: (detail: PortalQuotationDetail) => void;
  onClear: () => void;
  disabled?: boolean;
  /** The opportunity being edited, so it is not reported as "already using" its own quotation. */
  excludeOppId?: number | null;
}) {
  const [search, setSearch]   = useState('');
  const [ready, setReady]     = useState<PortalQuotation[]>([]);
  const [blocked, setBlocked] = useState<BlockedQuotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [pulling, setPulling] = useState<string | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [open, setOpen] = useState(!chosenNumber);

  // The query in flight. A slow answer for "RIL" must not land on top of the
  // answer for "RIL/QT/AS" that the rep is already looking at.
  const run = useRef(0);

  const load = useCallback((term: string) => {
    const mine = ++run.current;
    setLoading(true);
    listPortalQuotations({ clientId, oppId, search: term })
      .then(r => {
        if (run.current !== mine) return;
        setReady(r.ready);
        setBlocked(r.blocked);
        setError(r.error);
      })
      .catch(() => { if (run.current === mine) setError('The quotation list could not be loaded.'); })
      .finally(() => { if (run.current === mine) setLoading(false); });
  }, [clientId, oppId]);

  useEffect(() => {
    const t = setTimeout(() => load(search), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search, load]);

  const pick = useCallback((q: PortalQuotation) => {
    setPulling(q.id);
    setError(null);
    portalQuotationDetail({ quotationId: q.id, clientId, oppId })
      .then(r => {
        if (!r.ok) { setError(r.error); return; }
        onPick(r.data);
        setOpen(false);
      })
      .catch(() => setError('That quotation could not be read. Try again.'))
      .finally(() => setPulling(null));
  }, [clientId, oppId, onPick]);

  const others = (q: PortalQuotation) => q.usedBy.filter(id => id !== excludeOppId);

  return (
    <div style={{ marginBottom: 14 }}>
      <label style={LBL}>
        Quotation <span style={{ color: 'var(--neg)' }}>*</span>
      </label>

      {chosenNumber ? (
        <div style={CHOSEN}>
          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{chosenNumber}</span>
          {chosenVersion != null && <span style={PILL}>client V{chosenVersion}</span>}
          {!disabled && (
            <button type="button" style={LINK} onClick={() => { onClear(); setOpen(true); }}>
              Change
            </button>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginBottom: 6 }}>
          Pick the quotation from the selection portal. Its date, product type, total and
          pump lines are filled in from it.
        </div>
      )}

      {open && !disabled && (
        <div style={BOX}>
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by quote number, client name or code"
            style={INPUT}
            autoComplete="off"
          />

          {error && <div style={ERR}>{error}</div>}

          {loading ? (
            <div style={MUTED}>Reading the selection portal…</div>
          ) : ready.length === 0 ? (
            <div style={MUTED}>
              {blocked.length > 0
                ? 'Nothing here is ready to pick yet — see below.'
                : search
                  ? 'No quotation matches that.'
                  : 'This client has no quotation in the selection portal. Raise it there first.'}
            </div>
          ) : (
            <ul style={LIST}>
              {ready.map(q => {
                const used = others(q);
                return (
                  <li key={q.id}>
                    <button
                      type="button"
                      style={{ ...ROW, cursor: pulling ? 'wait' : 'pointer' }}
                      disabled={!!pulling}
                      onClick={() => pick(q)}
                    >
                      <span style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: 12.5 }}>{q.number}</span>
                        <span style={PILL}>client V{q.version}</span>
                        <span style={{ fontSize: 11.5, color: 'var(--fg-2)' }}>{inr(q.total)}</span>
                        {pulling === q.id && <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>reading…</span>}
                      </span>
                      <span style={META}>
                        {quoteDay(q.quoteDate)} · {q.productType}
                        {q.driveGroup ? ` · ${q.driveGroup}` : ''}
                        {q.tsmName ? ` · ${q.tsmName}` : ''}
                        {q.enquiryNo ? ` · ${q.enquiryNo}` : ''}
                      </span>
                      {q.clientName && <span style={META}>{q.clientName}</span>}
                      {used.length > 0 && (
                        <span style={{ ...META, color: 'var(--warn-strong)' }}>
                          Already on opportunit{used.length === 1 ? 'y' : 'ies'} {used.map(id => `#${id}`).join(', ')}
                          {' '}— pick it only if this is a second order against the same quote.
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {blocked.length > 0 && (
            <div style={{ marginTop: 8, borderTop: '1px solid var(--line-2)', paddingTop: 8 }}>
              <button type="button" style={LINK} onClick={() => setShowBlocked(v => !v)}>
                {showBlocked ? 'Hide' : `${blocked.length} not ready yet`}
              </button>
              {showBlocked && (
                <ul style={{ ...LIST, marginTop: 6 }}>
                  {blocked.map(b => (
                    <li key={b.id} style={BLOCKED}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{b.number}</span>
                      <span style={META}>
                        {quoteDay(b.quoteDate)}{b.enquiryNo ? ` · ${b.enquiryNo}` : ''}
                      </span>
                      <span style={{ ...META, color: 'var(--warn-strong)' }}>{b.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const LBL: CSSProperties = {
  display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--fg-2)', marginBottom: 5,
};
const BOX: CSSProperties = {
  border: '1px solid var(--line)', borderRadius: 8, padding: 10, background: 'var(--bg-elev)',
};
const INPUT: CSSProperties = {
  width: '100%', padding: '7px 9px', fontSize: 12.5, fontFamily: 'inherit',
  border: '1px solid var(--line-strong)', borderRadius: 6,
  background: 'var(--bg-paper)', color: 'var(--fg)',
};
const LIST: CSSProperties = {
  listStyle: 'none', margin: '8px 0 0', padding: 0, maxHeight: 260, overflowY: 'auto',
  display: 'flex', flexDirection: 'column', gap: 4,
};
const ROW: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 2, width: '100%', textAlign: 'left',
  padding: '7px 9px', borderRadius: 6, border: '1px solid var(--line-2)',
  background: 'var(--bg-paper)', color: 'var(--fg)', font: 'inherit',
};
const BLOCKED: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 2,
  padding: '6px 9px', borderRadius: 6, border: '1px dashed var(--line-2)',
  background: 'var(--bg-sunk)', opacity: 0.9,
};
const META: CSSProperties = { fontSize: 10.5, color: 'var(--fg-3)', lineHeight: 1.45 };
const MUTED: CSSProperties = { fontSize: 11.5, color: 'var(--fg-3)', padding: '8px 2px' };
const ERR: CSSProperties = {
  fontSize: 11.5, lineHeight: 1.5, margin: '8px 0 0', padding: '7px 10px', borderRadius: 6,
  color: 'var(--neg-strong)', background: 'var(--neg-soft)', border: '1px solid var(--neg)',
};
const CHOSEN: CSSProperties = {
  display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6,
  padding: '7px 10px', borderRadius: 6,
  border: '1px solid var(--accent-line)', background: 'var(--accent-soft)',
};
const PILL: CSSProperties = {
  fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
  color: 'var(--fg-3)', background: 'var(--bg-sunk)', borderRadius: 4, padding: '1px 6px',
};
const LINK: CSSProperties = {
  background: 'none', border: 'none', color: 'var(--brand-blue)', cursor: 'pointer',
  fontSize: 11, fontWeight: 600, fontFamily: 'inherit', textDecoration: 'underline', padding: 0,
};

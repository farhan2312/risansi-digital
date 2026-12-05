'use client';

import { useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { saveComplaintReplacements } from '@/app/actions/risansi-complaints-v2';
import type { CascadingLookups } from '@/lib/risansi-complaint-flow';
import type { ComplaintPartRow } from './ComplaintPartsEditor';

// What was sent back to the customer, one row per item, with quantities.
//
// Page 5 has always recorded that a replacement happened — the action
// category, the FR EC number, the challan, the dispatch date, two value
// figures. It has never recorded WHAT was sent. "Free Replacement" and a
// challan number cannot answer which part we end up replacing most, or how
// many of it we gave away last year, and those are the two questions the
// register is asked every month.
//
// Same two dropdowns as the part details on page 2, deliberately: the part
// that failed and the part we sent are drawn from one vocabulary, so the
// counts are comparable instead of being two spellings of the same thing.
//
// Not the same LIST, though, which is why this is its own editor and its own
// table. A stator that failed often goes back as a whole joint, a joint as
// three of its children, and plenty of complaints are answered with a visit
// and no replacement at all. "Copy from part details" is there because the
// lists usually START the same, not because they stay the same.

export interface ComplaintReplacementRow {
  id?: number;
  part_type: string | null;
  part_name: string | null;
  quantity: string | null;
  moc: string | null;
  remarks: string | null;
}

type ColKind = 'select' | 'qty' | 'text';
interface Col {
  key: keyof ComplaintReplacementRow;
  label: string;
  kind: ColKind;
  width: number;
  lookup?: string;
  parent?: keyof ComplaintReplacementRow;
  hint?: string;
}

const COLS: Col[] = [
  { key: 'part_type', label: 'Item type', kind: 'select', lookup: 'part_type', width: 150 },
  { key: 'part_name', label: 'Item sent',  kind: 'select', lookup: 'part_name', parent: 'part_type', width: 175 },
  { key: 'quantity',  label: 'Qty',        kind: 'qty',    width: 70, hint: 'How many were sent. Required once an item is named.' },
  { key: 'moc',       label: 'MOC',        kind: 'text',   width: 120, hint: 'Material of construction of the item SENT, which is often not the one that failed.' },
  { key: 'remarks',   label: 'Remarks',    kind: 'text',   width: 220, hint: 'A serial number, a part sent short, a substitution agreed with the customer.' },
];

const BLANK: ComplaintReplacementRow = {
  part_type: null, part_name: null, quantity: null, moc: null, remarks: null,
};

const isEmptyRow = (r: ComplaintReplacementRow) =>
  (Object.keys(BLANK) as (keyof ComplaintReplacementRow)[]).every(k => r[k] == null || r[k] === '');

export function ComplaintReplacementsEditor({
  complaintId, initial, parts = [], lookups, cascades, canEdit,
}: {
  complaintId: number;
  initial: ComplaintReplacementRow[];
  /** The complaint's part rows, for "copy from part details". */
  parts?: ComplaintPartRow[];
  lookups: Record<string, string[]>;
  cascades?: CascadingLookups;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<ComplaintReplacementRow[]>(
    () => (initial.length ? initial.map(r => ({ ...BLANK, ...r })) : [{ ...BLANK }]));
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);

  const edit = (i: number, key: keyof ComplaintReplacementRow, v: string) => {
    setRows(cur => cur.map((r, n) => {
      if (n !== i) return r;
      const next: ComplaintReplacementRow = { ...r, [key]: v === '' ? null : v };
      // Item Name follows Item Type. Change the type and the name it held
      // belongs to something else — Shaft under External is not the Shaft
      // inside a joint — so it is cleared rather than left to mislead.
      if (key === 'part_type') next.part_name = null;
      return next;
    }));
    setDirty(true); setMsg(null);
  };

  const addRow = () => { setRows(cur => [...cur, { ...BLANK }]); setDirty(true); setMsg(null); };
  const removeRow = (i: number) => {
    setRows(cur => { const next = cur.filter((_, n) => n !== i); return next.length ? next : [{ ...BLANK }]; });
    setDirty(true); setMsg(null);
  };

  /**
   * Start from what failed.
   *
   * The two lists usually begin the same and then diverge, so this lays the
   * part rows out as replacement rows and leaves them to be corrected. It
   * carries the quantity and the MOC across — the MOC especially is worth
   * seeing, because changing it is often the whole point of the replacement.
   *
   * Appends rather than overwrites, and skips an item already on the list, so
   * pressing it twice does not double the order.
   */
  const copyFromParts = () => {
    const named = parts.filter(p => p.part_name || p.part_type);
    if (!named.length) {
      setMsg({ ok: false, text: 'There are no part rows on page 2 to copy from.' });
      return;
    }
    const already = new Set(rows.filter(r => r.part_name).map(r => `${r.part_type ?? ''}|${r.part_name ?? ''}`));
    const fresh = named
      .filter(p => !already.has(`${p.part_type ?? ''}|${p.part_name ?? ''}`))
      .map(p => ({
        ...BLANK,
        part_type: p.part_type, part_name: p.part_name,
        quantity: p.quantity, moc: p.moc,
      }));
    if (!fresh.length) {
      setMsg({ ok: true, text: 'Every part from page 2 is already on this list.' });
      return;
    }
    setRows(cur => [...cur.filter(r => !isEmptyRow(r)), ...fresh, { ...BLANK }]);
    setDirty(true);
    setMsg({
      ok: true,
      text: `${fresh.length} item${fresh.length === 1 ? '' : 's'} copied from the part details. Correct what was actually sent — a failed stator often goes back as a whole joint.`,
    });
  };

  const save = () => {
    setMsg(null);
    start(async () => {
      const keep = rows.filter(r => !isEmptyRow(r));
      const res = await saveComplaintReplacements(complaintId, keep);
      if (!res.ok) { setMsg({ ok: false, text: res.error }); return; }
      setDirty(false);
      setMsg({ ok: true, text: keep.length ? `${keep.length} replacement item${keep.length === 1 ? '' : 's'} saved.` : 'Replacement items cleared.' });
      router.refresh();
    });
  };

  const filled = rows.filter(r => !isEmptyRow(r));
  // Shown because it is the figure the table exists for. NaN rather than 0
  // when something is unparseable, so a typo reads as a typo.
  const totalQty = filled.reduce((n, r) => n + (r.quantity ? Number(String(r.quantity).replace(/[,\s]/g, '')) : 0), 0);

  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 2 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Replacement items</span>
        <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>
          What was sent to the customer, and how many. One row per item.
        </span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>
          {filled.length ? `${filled.length} item${filled.length === 1 ? '' : 's'} · ${Number.isFinite(totalQty) ? totalQty : '?'} nos` : '—'}
        </span>
      </div>

      <div style={{ overflowX: 'auto', marginTop: 10 }}>
        <div style={{ minWidth: COLS.reduce((n, c) => n + c.width + 8, 70) }}>
          <div style={{ display: 'grid', gridTemplateColumns: `28px ${COLS.map(c => `${c.width}px`).join(' ')} 1fr`, gap: 6, alignItems: 'center' }}>
            <span />
            {COLS.map(c => <span key={String(c.key)} style={TH} title={c.hint}>{c.label}</span>)}
            <span />
            {rows.map((r, i) => (
              <Row key={i} index={i} row={r} lookups={lookups} cascades={cascades}
                disabled={!canEdit || pending} onEdit={edit} onRemove={removeRow} />
            ))}
          </div>
        </div>
      </div>

      {msg && (
        <div style={{ ...NOTE, marginTop: 12, background: msg.ok ? 'var(--pos-soft)' : 'var(--neg-soft)', border: `1px solid ${msg.ok ? 'var(--pos)' : 'var(--neg)'}`, color: msg.ok ? 'var(--pos-strong, var(--pos))' : 'var(--neg-strong, var(--neg))' }}>
          {msg.text}
        </div>
      )}

      {canEdit && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
          <button type="button" onClick={addRow} disabled={pending} style={GHOST}>+ Add an item</button>
          {parts.length > 0 && (
            <button type="button" onClick={copyFromParts} disabled={pending} style={{ ...GHOST, color: 'var(--fg-2)' }}
              title="Lay the parts from page 2 out as replacement rows, then correct what was actually sent">
              Copy from part details
            </button>
          )}
          <button type="button" onClick={save} disabled={pending || !dirty} style={{ ...GHOST, fontWeight: 700, opacity: pending || !dirty ? 0.55 : 1 }}>
            {pending ? 'Saving…' : 'Save replacement items'}
          </button>
          <span style={{ fontSize: 11, color: dirty ? 'var(--warn-strong, var(--warn))' : 'var(--fg-3)' }}>
            {dirty ? 'Not saved yet — the item rows save on their own button.' : 'Saved separately from the fields above.'}
          </span>
        </div>
      )}
    </div>
  );
}

function Row({ index, row, lookups, cascades, disabled, onEdit, onRemove }: {
  index: number; row: ComplaintReplacementRow;
  lookups: Record<string, string[]>; cascades?: CascadingLookups;
  disabled: boolean;
  onEdit: (i: number, key: keyof ComplaintReplacementRow, v: string) => void;
  onRemove: (i: number) => void;
}) {
  // An item named with no quantity is the one mistake this editor exists to
  // stop, so it is marked on the row rather than only refused on save.
  const needsQty = !!row.part_name && (row.quantity == null || row.quantity === '');
  return (
    <>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--fg-3)', textAlign: 'right' }}>{index + 1}</span>
      {COLS.map(c => (
        <Cell key={String(c.key)} col={c} row={row} lookups={lookups} cascades={cascades}
          disabled={disabled} warn={c.key === 'quantity' && needsQty}
          onChange={v => onEdit(index, c.key, v)} />
      ))}
      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {needsQty && <span style={{ fontSize: 10.5, color: 'var(--warn-strong, var(--warn))', whiteSpace: 'nowrap' }}>how many?</span>}
        {!disabled && <button type="button" onClick={() => onRemove(index)} title="Remove this row" style={X}>&times;</button>}
      </span>
    </>
  );
}

function Cell({ col, row, lookups, cascades, disabled, warn, onChange }: {
  col: Col; row: ComplaintReplacementRow;
  lookups: Record<string, string[]>; cascades?: CascadingLookups;
  disabled: boolean; warn?: boolean; onChange: (v: string) => void;
}) {
  const v = row[col.key] == null ? '' : String(row[col.key]);
  const style = warn ? { ...CELL, borderColor: 'var(--warn)' } : CELL;

  if (col.kind === 'select') {
    const parentValue = col.parent ? (row[col.parent] == null ? '' : String(row[col.parent])) : null;
    const opts = col.parent
      ? (parentValue ? cascades?.[col.lookup ?? '']?.[parentValue] ?? [] : [])
      : lookups[col.lookup ?? ''] ?? [];
    // Parent unanswered: nothing to show, so the control says so and stays
    // shut. Parent answered with nothing seeded under it: the list is pending
    // from the Complaint Team, so what is typed is kept.
    if (col.parent && !parentValue) {
      return <select value="" disabled style={{ ...CELL, opacity: 0.6 }}><option value="">Item type first</option></select>;
    }
    if (col.parent && !opts.length) {
      return <input value={v} disabled={disabled} onChange={e => onChange(e.target.value)} placeholder="Nothing listed — type it" style={CELL} />;
    }
    const known = !v || opts.includes(v);
    return (
      <select value={v} disabled={disabled} onChange={e => onChange(e.target.value)} style={CELL}>
        <option value="">&mdash;</option>
        {!known && <option value={v}>{v} (not on the list)</option>}
        {opts.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (col.kind === 'qty') {
    return <input inputMode="decimal" value={v} disabled={disabled} onChange={e => onChange(e.target.value)}
      style={{ ...style, textAlign: 'right' }} />;
  }
  return <input value={v} disabled={disabled} onChange={e => onChange(e.target.value)} style={CELL} />;
}

const TH: CSSProperties = { fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fg-3)' };
const CELL: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '5px 7px', fontSize: 12, fontFamily: 'inherit',
  background: 'var(--bg-sunk)', border: '1px solid var(--line-strong)', borderRadius: 5, color: 'var(--fg)', outline: 'none', height: 30,
};
const NOTE: CSSProperties = { padding: '9px 12px', borderRadius: 6, fontSize: 12, lineHeight: 1.5 };
const GHOST: CSSProperties = {
  border: '1px solid var(--line-strong)', background: 'var(--bg-paper)', color: 'var(--fg)',
  borderRadius: 6, fontSize: 12, fontWeight: 600, padding: '7px 12px', cursor: 'pointer', fontFamily: 'inherit',
};
const X: CSSProperties = { border: 'none', background: 'transparent', color: 'var(--fg-3)', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 3px' };

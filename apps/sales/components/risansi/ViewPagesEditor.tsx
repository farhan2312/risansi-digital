'use client';

/**
 * Sysadmin: the pages each 360° View account sees, ticked.
 *
 * Everybody holding the role is listed, whether it came from their grant at
 * Risansi Digital or from this portal's own `users.role`. Nothing here grants
 * the role or takes it away — that is the hub's — and nothing here is a write
 * to anything but the tick list.
 */

import { useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { saveViewPages } from '@/app/actions/view-360';
import { VIEW_PAGES } from '@/lib/risansi-view-pages';

export interface ViewPagesPersonRow {
  id: number;
  name: string;
  email: string;
  role: string;
  viaHub: boolean;
  pages: string[];
}

const CARD: CSSProperties = {
  border: '1px solid var(--line)', borderRadius: 'var(--radius)',
  background: 'var(--bg-paper)', overflow: 'hidden',
};
const TH: CSSProperties = {
  textAlign: 'left', padding: '8px 12px', fontSize: 10, fontWeight: 600,
  textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--fg-3)',
  background: 'var(--bg-sunk)', borderBottom: '1px solid var(--line)',
};
const TD: CSSProperties = {
  padding: '10px 12px', verticalAlign: 'top', borderBottom: '1px solid var(--line)',
};
const CHIP: CSSProperties = {
  display: 'inline-block', padding: '2px 7px', borderRadius: 999, fontSize: 11,
  fontWeight: 500, background: 'var(--accent-fill)', color: 'var(--brand-blue)',
};
const BTN: CSSProperties = {
  padding: '5px 11px', borderRadius: 7, fontSize: 12, fontWeight: 500,
  border: '1px solid var(--line-strong)', background: 'var(--bg-elev)',
  color: 'var(--fg)', cursor: 'pointer',
};
const BTN_PRIMARY: CSSProperties = {
  ...BTN, border: '1px solid transparent',
  background: 'var(--brand-blue)', color: 'var(--on-accent)', fontWeight: 600,
};

export function ViewPagesEditor({ people }: { people: ViewPagesPersonRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(p: ViewPagesPersonRow) {
    setEditing(p.id);
    setPicked(p.pages);
    setError(null);
  }

  async function save(p: ViewPagesPersonRow) {
    setSaving(true);
    setError(null);
    const res = await saveViewPages(p.id, picked);
    setSaving(false);
    if (!res.ok) { setError(res.error); return; }
    setEditing(null);
    router.refresh();
  }

  if (people.length === 0) {
    return (
      <p style={{
        border: '1px dashed var(--line-strong)', borderRadius: 'var(--radius)',
        padding: '20px 16px', textAlign: 'center', color: 'var(--fg-3)',
        fontSize: 13, lineHeight: 1.6, margin: 0,
      }}>
        Nobody holds 360° View yet. Grant it at Risansi Digital, and the account
        will appear here for its pages to be picked.
      </p>
    );
  }

  const allPicked = picked.length === VIEW_PAGES.length;

  return (
    <div style={CARD}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr>
            <th style={TH}>Person</th>
            <th style={TH}>Pages they see</th>
            <th style={{ ...TH, textAlign: 'right' }} />
          </tr>
        </thead>
        <tbody>
          {people.map(p => (
            <tr key={p.id}>
              <td style={TD}>
                <span style={{ display: 'block', fontWeight: 500, color: 'var(--title)' }}>{p.name}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-3)' }}>{p.email}</span>
                {p.viaHub && (
                  <span style={{ display: 'block', marginTop: 2, fontSize: 11, color: 'var(--fg-3)' }}>
                    From their Risansi Digital grant
                  </span>
                )}
              </td>
              <td style={TD}>
                {editing === p.id ? (
                  <div>
                    <div style={{
                      display: 'grid', gap: '6px 18px',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(165px, 1fr))',
                    }}>
                      {VIEW_PAGES.map(page => (
                        <label key={page.href} style={{
                          display: 'flex', alignItems: 'center', gap: 7,
                          color: 'var(--fg)', cursor: 'pointer',
                        }}>
                          <input
                            type="checkbox"
                            checked={picked.includes(page.href)}
                            onChange={e => setPicked(xs => (
                              e.target.checked ? [...xs, page.href] : xs.filter(x => x !== page.href)
                            ))}
                          />
                          {page.label}
                        </label>
                      ))}
                    </div>
                    <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button" style={BTN} disabled={saving}
                        onClick={() => setPicked(allPicked ? [] : VIEW_PAGES.map(x => x.href))}
                      >
                        {allPicked ? 'Clear all' : 'Select all'}
                      </button>
                      <button type="button" style={BTN_PRIMARY} disabled={saving} onClick={() => save(p)}>
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                      <button type="button" style={BTN} disabled={saving} onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      {error && <span style={{ fontSize: 12, color: 'var(--neg-strong)' }}>{error}</span>}
                    </div>
                  </div>
                ) : p.pages.length ? (
                  <span style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {VIEW_PAGES.filter(x => p.pages.includes(x.href)).map(x => (
                      <span key={x.href} style={CHIP}>{x.label}</span>
                    ))}
                  </span>
                ) : (
                  <span style={{ color: 'var(--warn-strong)' }}>None yet — they see nothing</span>
                )}
              </td>
              <td style={{ ...TD, textAlign: 'right', whiteSpace: 'nowrap' }}>
                {editing !== p.id && (
                  <button type="button" style={BTN} onClick={() => open(p)}>Edit</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

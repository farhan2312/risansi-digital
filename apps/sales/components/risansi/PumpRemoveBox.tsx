'use client';

import { useState, type CSSProperties } from 'react';

/**
 * Taking a pump off a client is two different things, and the portal used to
 * offer one button for both.
 *
 * A pump that WAS at the plant and is not any more is a removal: it happened,
 * it has a date, and the client's record should say so. A row that describes a
 * pump which was never there — a typo, a duplicate, a line entered against the
 * wrong client — is a deletion: it should leave no history, because there is
 * no history to leave.
 *
 * One Delete button could not tell them apart, so every removal was silently a
 * deletion and the install base just got smaller. This box asks which one it
 * is, in those words, before anything is written.
 */
export function PumpRemoveBox({
  label, busy, onRemove, onDelete, onCancel,
}: {
  /** The pump being taken off, as the row shows it. */
  label: string;
  busy: boolean;
  onRemove: (reason: string) => void | Promise<void>;
  onDelete: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind]     = useState<'site' | 'error' | null>(null);
  const [reason, setReason] = useState('');

  return (
    <div style={BOX}>
      <div style={{ fontSize: 12, color: 'var(--fg)', fontWeight: 600 }}>
        Take {label} off this client
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
        <Choice
          on={kind === 'site'} onPick={() => setKind('site')}
          title="No longer at the plant"
          sub="It was there and it is not now. Kept on file as removed, dated, and shown on the activity log."
        />
        <Choice
          on={kind === 'error'} onPick={() => setKind('error')}
          title="Entered in error"
          sub="This pump was never at this client — a typo, a duplicate, the wrong client. The row goes."
        />
      </div>

      {kind === 'site' && (
        <div style={{ marginTop: 9 }}>
          <label style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--fg-3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            What happened to it <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>(optional)</span>
          </label>
          <input
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="e.g. replaced with a competitor pump, moved to their other unit, scrapped"
            style={INP}
            disabled={busy}
          />
        </div>
      )}

      <div style={{ display: 'flex', gap: 7, marginTop: 11, flexWrap: 'wrap' }}>
        <button type="button" onClick={onCancel} disabled={busy} style={BTN}>Cancel</button>
        {kind === 'site' && (
          <button type="button" onClick={() => onRemove(reason)} disabled={busy} style={BTN_GO}>
            {busy ? 'Recording…' : 'Record as removed'}
          </button>
        )}
        {kind === 'error' && (
          <button type="button" onClick={() => onDelete()} disabled={busy} style={BTN_DEL}>
            {busy ? 'Deleting…' : 'Delete the row'}
          </button>
        )}
      </div>
    </div>
  );
}

function Choice({ on, onPick, title, sub }: { on: boolean; onPick: () => void; title: string; sub: string }) {
  return (
    <button
      type="button"
      onClick={onPick}
      style={{
        display: 'flex', gap: 8, alignItems: 'flex-start', textAlign: 'left',
        padding: '8px 10px', borderRadius: 7, cursor: 'pointer', fontFamily: 'inherit',
        background: on ? 'var(--accent-soft)' : 'var(--bg-paper)',
        border: `1px solid ${on ? 'var(--accent-line)' : 'var(--line)'}`,
      }}
    >
      <span style={{
        flexShrink: 0, width: 13, height: 13, borderRadius: 999, marginTop: 2,
        border: `1px solid ${on ? 'var(--accent)' : 'var(--line-strong)'}`,
        background: on ? 'var(--accent)' : 'transparent',
        boxShadow: on ? 'inset 0 0 0 2.5px var(--bg-paper)' : 'none',
      }} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: on ? 'var(--title)' : 'var(--fg)' }}>{title}</span>
        <span style={{ display: 'block', fontSize: 11, color: 'var(--fg-3)', marginTop: 1, lineHeight: 1.35 }}>{sub}</span>
      </span>
    </button>
  );
}

const BOX: CSSProperties = { border: '1px solid var(--line-strong)', borderRadius: 8, padding: '11px 12px', background: 'var(--bg-sunk)' };
const INP: CSSProperties = { width: '100%', marginTop: 4, padding: '7px 9px', fontSize: 12, fontFamily: 'inherit', background: 'var(--bg-paper)', border: '1px solid var(--line-strong)', borderRadius: 6, color: 'var(--fg)', outline: 'none', boxSizing: 'border-box' };
const BTN: CSSProperties = { padding: '5px 11px', fontSize: 11.5, fontWeight: 500, background: 'var(--bg-paper)', border: '1px solid var(--line-strong)', color: 'var(--fg-2)', borderRadius: 6, cursor: 'pointer', fontFamily: 'inherit' };
const BTN_GO: CSSProperties = { ...BTN, fontWeight: 600, background: 'var(--accent-soft)', color: 'var(--title)', borderColor: 'var(--accent-line)' };
const BTN_DEL: CSSProperties = { ...BTN, fontWeight: 600, background: 'var(--neg-soft)', color: 'var(--neg-strong)', borderColor: 'rgba(220,38,38,0.4)' };

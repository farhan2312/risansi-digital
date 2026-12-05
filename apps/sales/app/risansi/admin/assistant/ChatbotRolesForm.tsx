'use client';

import { useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { setChatbotRoles } from '@/app/actions/risansi-assistant';

export interface RoleRow { role: string; label: string; users: number }

export function ChatbotRolesForm({ roles, current }: { roles: RoleRow[]; current: string[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>(current);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const dirty = picked.slice().sort().join(',') !== current.slice().sort().join(',');

  function toggle(role: string) {
    setMsg(null);
    setPicked(p => (p.includes(role) ? p.filter(r => r !== role) : [...p, role]));
  }

  function save() {
    setMsg(null);
    start(async () => {
      const fd = new FormData();
      for (const r of picked) fd.set(`role:${r}`, 'on');
      try {
        const res = await setChatbotRoles(fd);
        if (!res.ok) { setMsg({ ok: false, text: res.error }); return; }
        setMsg({
          ok: true,
          text: picked.length
            ? 'Saved. It takes effect on their next click, with no redeploy.'
            : 'Saved. Nobody can use the assistant now.',
        });
        router.refresh();
      } catch {
        setMsg({ ok: false, text: 'Could not reach the server. Check your connection and try again.' });
      }
    });
  }

  const reach = roles.filter(r => picked.includes(r.role)).reduce((n, r) => n + r.users, 0);

  return (
    <div>
      <div style={{ border: '1px solid var(--line)', borderRadius: 7, overflow: 'hidden' }}>
        {roles.map((r, i) => {
          const on = picked.includes(r.role);
          return (
            <label
              key={r.role}
              style={{
                display: 'flex', alignItems: 'center', gap: 11, padding: '11px 14px',
                borderTop: i === 0 ? 'none' : '1px solid var(--line)',
                background: on ? 'var(--bg-sunk)' : 'transparent',
                cursor: pending ? 'default' : 'pointer',
              }}
            >
              <input
                type="checkbox" checked={on} disabled={pending}
                onChange={() => toggle(r.role)}
                style={{ width: 15, height: 15, accentColor: 'var(--accent-fill)', cursor: 'inherit' }}
              />
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--fg)', flex: 1 }}>{r.label}</span>
              <span style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>
                {r.users} {r.users === 1 ? 'person' : 'people'}
              </span>
            </label>
          );
        })}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14 }}>
        <button
          type="button" onClick={save} disabled={pending || !dirty}
          style={{
            padding: '8px 18px', borderRadius: 6, border: 'none',
            background: dirty ? 'var(--accent-fill)' : 'var(--bg-sunk)',
            color: dirty ? 'var(--on-accent)' : 'var(--fg-3)',
            fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
            cursor: dirty && !pending ? 'pointer' : 'default', opacity: pending ? 0.6 : 1,
          }}
        >
          {pending ? 'Saving...' : 'Save'}
        </button>
        {dirty && (
          <button
            type="button" onClick={() => { setPicked(current); setMsg(null); }} disabled={pending}
            style={{
              padding: '8px 14px', borderRadius: 6, border: '1px solid var(--line-strong)',
              background: 'transparent', color: 'var(--fg-2)', fontSize: 13,
              fontFamily: 'inherit', cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        )}
        <span style={{ fontSize: 11.5, color: 'var(--fg-3)' }}>
          {picked.length === 0
            ? 'Nobody will be able to use it.'
            : `${reach} ${reach === 1 ? 'person' : 'people'} will be able to use it.`}
        </span>
      </div>

      {picked.length > current.length && (
        <div style={WARN}>
          <strong style={{ color: 'var(--warn-strong)' }}>Widening this is hard to take back.</strong>{' '}
          Every question costs money and reads every client, deal and balance in the company.
          Turning it off again does not unsee what has been seen.
        </div>
      )}

      {msg && (
        <div style={{ fontSize: 12, marginTop: 12, color: msg.ok ? 'var(--pos)' : 'var(--neg)' }}>
          {msg.ok ? '✓ ' : ''}{msg.text}
        </div>
      )}
    </div>
  );
}

const WARN: CSSProperties = {
  marginTop: 12, padding: '9px 12px', background: 'var(--warn-soft)',
  borderLeft: '3px solid var(--warn)', borderRadius: 5,
  fontSize: 11.5, lineHeight: 1.5, color: 'var(--fg-2)',
};

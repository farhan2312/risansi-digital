/**
 * /risansi/my-bugs — where the things I reported got to.
 *
 * Asked for on 5 Dec 2026: a person who reports a bug had no way to see it
 * again. The board that tracks them is /risansi/admin/bugs and it is
 * sysadmin-only, so from a reporter's side a report went into silence — which
 * is how the same bug gets reported three times, and how a fixed one is never
 * retested by the only person who could confirm it.
 *
 * Open to every role on purpose, narrow roles included. There is no scoping
 * question to get wrong: the query is `reporter_email = me`, so the page can
 * only ever show the reader their own reports. It carries no figures, nobody
 * else's rows, and nothing a reporter did not write themselves.
 *
 * Grouped by status rather than listed flat, because the question being asked
 * is "where does mine stand", and that is the grouping. Fixed sits last and
 * collapsed-feeling (dimmed heading) so the open ones are what you land on.
 */

import type { CSSProperties } from 'react';
import { Topbar, MultiSelectFilter } from '@/components/risansi';
import { TextSearchFilter } from '@/components/risansi/TextSearchFilter';
import risansiPool from '@/lib/db-risansi';
import { getCurrentUser } from '@/lib/risansi-auth';
import {
  BUG_STATUSES, BUG_STATUS_LABELS, BUG_STATUS_HINTS, BUG_STATUS_COLORS,
  BUG_TYPES, BUG_TYPE_LABELS, BUG_TYPE_COLORS,
  BUG_SEVERITIES, BUG_SEVERITY_LABELS, turnaround,
  type BugStatus,
} from '@/lib/risansi-bugs';

export const dynamic = 'force-dynamic';

interface Row {
  id: number; title: string; description: string | null; page_url: string | null;
  type: string; severity: string; status: string;
  resolution_notes: string | null;
  created_at: string; resolved_at: string | null; testing_at: string | null;
  shots: number;
}

const csv = (v: string | string[] | undefined) =>
  (typeof v === 'string' && v ? v.split(',').filter(Boolean) : []);

const fmt = (iso: string | null) => (iso
  ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—');

// Fixed last. The rest in the order a bug actually travels, so the column of
// headings reads as a journey rather than as an alphabet.
const ORDER: BugStatus[] = ['reported', 'recorded', 'in_progress', 'testing', 'fixed'];

const CARD: CSSProperties = {
  border: '1px solid var(--line)', borderRadius: 8, padding: '12px 14px',
  background: 'var(--bg-paper)', display: 'flex', flexDirection: 'column', gap: 6,
};
const PILL: CSSProperties = {
  display: 'inline-block', padding: '1px 8px', borderRadius: 999,
  fontSize: 11, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap',
};

export default async function MyBugsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getCurrentUser();
  const sp = await searchParams;

  const statusF = csv(sp.status).filter(s => (BUG_STATUSES as readonly string[]).includes(s));
  const typeF   = csv(sp.type).filter(s => (BUG_TYPES as readonly string[]).includes(s));
  const sevF    = csv(sp.severity).filter(s => (BUG_SEVERITIES as readonly string[]).includes(s));
  const q       = typeof sp.q === 'string' ? sp.q.trim() : '';

  // Mine, and only ever mine. Matched on email rather than on a user id
  // because that is what the reporter column stores, and case-insensitively
  // because a sign-in does not promise the casing the report was filed under.
  const conds = ['lower(b.reporter_email) = lower($1)'];
  const vals: (string | string[])[] = [me.email ?? ''];
  const add = (sql: string, v: string | string[]) => { vals.push(v); conds.push(sql.replace('$n', `$${vals.length}`)); };
  if (statusF.length) add('b.status = ANY($n)', statusF);
  if (typeF.length)   add('b.type = ANY($n)', typeF);
  if (sevF.length)    add('b.severity = ANY($n)', sevF);
  if (q)              add('(b.title ILIKE $n OR b.description ILIKE $n OR b.page_url ILIKE $n)', `%${q}%`);

  // Counts for the filter chips are deliberately unfiltered by status: a
  // dropdown that hides the option you would use to widen the view is a
  // dropdown you cannot get out of.
  const [rows, tally] = await Promise.all([
    risansiPool.query<Row>(`
      SELECT b.id, b.title, b.description, b.page_url, b.type, b.severity, b.status,
             b.resolution_notes,
             b.created_at::text AS created_at,
             b.resolved_at::text AS resolved_at,
             b.testing_at::text  AS testing_at,
             (SELECT count(*) FROM bug_screenshots s WHERE s.bug_id = b.id)::int AS shots
        FROM bugs b
       WHERE ${conds.join(' AND ')}
       ORDER BY b.created_at DESC`, vals)
      .then(r => r.rows).catch(() => [] as Row[]),
    risansiPool.query<{ status: string; n: string }>(
      `SELECT status, count(*)::text AS n FROM bugs
        WHERE lower(reporter_email) = lower($1) GROUP BY 1`, [me.email ?? ''])
      .then(r => r.rows).catch(() => [] as { status: string; n: string }[]),
  ]);

  const countOf = new Map(tally.map(t => [t.status, Number(t.n)]));
  const mine = tally.reduce((s, t) => s + Number(t.n), 0);
  const openCount = ORDER.filter(s => s !== 'fixed').reduce((s, k) => s + (countOf.get(k) ?? 0), 0);
  const filtering = Boolean(statusF.length || typeF.length || sevF.length || q);

  return (
    <>
      <Topbar crumbs={['My Bugs']} />
      <div style={{ padding: '18px 24px 48px', display: 'flex', flexDirection: 'column', gap: 16 }}>

        <div>
          <h1 style={{ fontSize: 19, fontWeight: 700, margin: 0 }}>My bugs</h1>
          <p style={{ fontSize: 13, color: 'var(--fg-3)', margin: '4px 0 0' }}>
            {mine === 0
              ? 'You have not reported anything yet. The Report a bug button is in the top bar on every page.'
              : `${mine} report${mine === 1 ? '' : 's'} from you · ${openCount} still open · ${countOf.get('fixed') ?? 0} fixed and closed.`}
          </p>
        </div>

        {mine > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <MultiSelectFilter param="status" label="Status" selected={statusF}
              options={ORDER.map(s => ({ value: s, label: BUG_STATUS_LABELS[s], count: countOf.get(s) ?? 0 }))} />
            <MultiSelectFilter param="type" label="Type" selected={typeF}
              options={BUG_TYPES.map(t => ({ value: t, label: BUG_TYPE_LABELS[t] }))} />
            <MultiSelectFilter param="severity" label="Severity" selected={sevF}
              options={BUG_SEVERITIES.map(s => ({ value: s, label: BUG_SEVERITY_LABELS[s] }))} />
            <TextSearchFilter param="q" placeholder="Search your reports…" width={220} />
            {filtering && (
              <a href="/risansi/my-bugs" style={{ fontSize: 12, color: 'var(--fg-3)', textDecoration: 'underline' }}>
                Clear
              </a>
            )}
          </div>
        )}

        {mine > 0 && rows.length === 0 && (
          <p style={{ fontSize: 13, color: 'var(--fg-3)' }}>
            Nothing of yours matches that. <a href="/risansi/my-bugs" style={{ textDecoration: 'underline' }}>Clear the filters</a>.
          </p>
        )}

        {ORDER.map(status => {
          const group = rows.filter(r => r.status === status);
          if (!group.length) return null;
          const done = status === 'fixed';
          return (
            <section key={status} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ ...PILL, background: BUG_STATUS_COLORS[status] }}>{BUG_STATUS_LABELS[status]}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: done ? 'var(--fg-3)' : 'var(--fg-1)' }}>
                  {group.length}
                </span>
                <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>{BUG_STATUS_HINTS[status]}</span>
              </div>

              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
                {group.map(b => (
                  <article key={b.id} style={{ ...CARD, opacity: done ? 0.85 : 1 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ ...PILL, background: BUG_TYPE_COLORS[b.type as 'bug' | 'feature'] ?? '#64748B' }}>
                        {BUG_TYPE_LABELS[b.type as 'bug' | 'feature'] ?? b.type}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>
                        #{b.id} · {BUG_SEVERITY_LABELS[b.severity as 'low' | 'medium' | 'high'] ?? b.severity} · raised {fmt(b.created_at)}
                      </span>
                    </div>

                    <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>{b.title}</div>

                    {b.description && (
                      <div style={{ fontSize: 12.5, color: 'var(--fg-2)', lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                        {b.description.length > 260 ? b.description.slice(0, 260) + '…' : b.description}
                      </div>
                    )}

                    {b.page_url && (
                      <div style={{ fontSize: 11.5, color: 'var(--fg-3)', wordBreak: 'break-all' }}>on {b.page_url}</div>
                    )}

                    {/* What the team wrote back. The reason a reporter opens this
                        page at all, so it is shown rather than hidden behind a click. */}
                    {b.resolution_notes && (
                      <div style={{
                        fontSize: 12.5, lineHeight: 1.45, borderLeft: '3px solid var(--line)',
                        paddingLeft: 9, color: 'var(--fg-2)', whiteSpace: 'pre-wrap',
                      }}>
                        {b.resolution_notes}
                      </div>
                    )}

                    <div style={{ fontSize: 11, color: 'var(--fg-3)' }}>
                      {done
                        ? `Fixed ${fmt(b.resolved_at)} · took ${turnaround(b.created_at, b.testing_at ?? b.resolved_at)}`
                        : `Open ${turnaround(b.created_at, new Date().toISOString())}`}
                      {b.shots > 0 && ` · ${b.shots} screenshot${b.shots === 1 ? '' : 's'}`}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ChartPanel, StageKpi, NoData } from '@/components/risansi/StageCharts';
import { StatusChart } from './StatusChart';
import { SEVERITY_TONE, capaFilter, CAPA_PROGRESS_LABEL, statusLabel, isOpenStatus, type Severity, type CapaProgress } from '@/lib/risansi-complaint-flow';
import { fmtInr, fmtInrFull } from '@/lib/risansi-exhibition-fields';
import type { ComplaintSummary, Bar, CategoryBar, DrillNode, ClientBar } from '@/lib/risansi-complaint-stats';

// The dashboard above the complaints list.
//
// Server-rendered from summariseComplaints. Every bar is a link into the
// list's own filters, so clicking "QC" under Who holds them narrows the table
// to what QC is sitting on, the way the stage dashboards work. The page owns
// the URL and passes hrefFor; a chosen bar stays lit and the rest step back.
//
// Every tile here says how it was worked out, because the review's finding was
// not that a number was missing but that two numbers could not both be true.
// "Overdue" in particular now explains its own rule in its subtitle: it is age
// since raised against the severity's threshold, and the old target-date rule
// that produced one overdue complaint out of thirty-four is gone.

const fmtDays = (d: number | null | undefined) => (d == null ? '—' : d < 1 ? '<1d' : `${d.toFixed(d >= 10 ? 0 : 1)}d`);
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);

export function ComplaintStats({ s, href, hrefPatch, sel }: {
  s: ComplaintSummary;
  /** Build the URL that toggles a filter key to a value. */
  href: (key: string, value: string) => string;
  /** Build the URL that sets several filter keys at once — CAPA takes two. */
  hrefPatch: (patch: Record<string, string | undefined>) => string;
  /** The current value of each filter, to light the chosen bar. */
  sel: Record<string, string | undefined>;
}) {
  if (!s.total) return null;
  const net = s.raised30 - s.closed30;
  return (
    <div style={{ marginBottom: 14 }}>
      {/* r-grid-4: two tiles per row on a phone rather than eight in a column. */}
      <div className="r-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 12 }}>
        <Tile label="Open" value={String(s.open)}
          sub={`of ${s.total} · ${s.trulyClosed} closed${s.awaitingFeedback ? ` · ${s.awaitingFeedback} out for customer feedback` : ''}`} />
        {/* Two tiles, not one, because they are chased by different people: the
            first is nobody's work yet, the second is late despite somebody's.
            Both use the SAME rule — days since the complaint was raised against
            the days its severity earns — and differ only in whether it has
            moved past Open. The thresholds are spelt out so the number can be
            checked rather than believed, and each tile names who is holding
            the complaints behind it. */}
        <Tile label="Overdue · no action" value={String(s.overdueNoAction)}
          sub={`still Open or Under Investigation, past ${slaText(s.slaDays)}`}
          foot={chaseText(s.overdueNoActionWith)}
          href={href('overdue', 'no-action')} on={sel.overdue === 'no-action'}
          color={s.overdueNoAction ? 'var(--neg)' : undefined} alert={s.overdueNoAction > 0} />
        <Tile label="Overdue · acted" value={String(s.overdueActed)}
          sub={`an action is recorded and it is late anyway, past ${slaText(s.slaDays)}`}
          foot={chaseText(s.overdueActedWith)}
          href={href('overdue', 'acted')} on={sel.overdue === 'acted'}
          color={s.overdueActed ? 'var(--warn)' : undefined} />
        {/* Was labelled "Severe" and linked to its own filter key. Same rows
            either way - High criticality is the same four answers - so it now
            speaks the one vocabulary the list and the filter bar use. */}
        <Tile label="High criticality" value={String(s.severeOpen)}
          sub={`open · ${s.severe} ever · safety, shutdown, penalty or repeat`}
          href={href('sev', 'High')} on={sel.sev === 'High'}
          color={s.severeOpen ? 'var(--neg)' : undefined} alert={s.severeOpen > 0} />
        <Tile label="Avg age of open" value={fmtDays(s.avgOpenAge)} sub={s.oldestOpen != null ? `oldest ${s.oldestOpen}d · days since raised` : 'days since raised'}
          color={s.avgOpenAge != null && s.avgOpenAge > 30 ? 'var(--warn)' : undefined} />
        <Tile label="Avg time to close" value={fmtDays(s.avgTimeToClose)}
          sub={s.closedCount
            ? `median ${fmtDays(s.medianTimeToClose)} over ${s.closedCount} closed · ${fmtDays(s.avgTimeToResolve)} to resolve`
            : 'nothing closed yet'} />
        <Tile label="Last 30 days" value={`${s.raised30} / ${s.closed30}`}
          sub={`raised / closed · ${net > 0 ? `the backlog grew by ${net}` : net < 0 ? `the backlog shrank by ${-net}` : 'the backlog held'} · ${s.open} open in all`}
          color={net > 0 ? 'var(--warn)' : net < 0 ? 'var(--pos)' : undefined} />
        {/* Red money: what free replacements have cost us. A tile rather than
            only a panel, because it is the one figure on this page measured in
            rupees and it was not on the page at all — the two columns were in
            the table and nowhere else, so nobody could say what a year of free
            replacements came to without exporting and summing by hand. */}
        <Tile label="Red money" value={fmtInr(s.redMoney.total)}
          sub={s.redMoney.complaints
            ? `on ${s.redMoney.complaints} complaint${s.redMoney.complaints === 1 ? '' : 's'} · transport ${fmtInr(s.redMoney.transport)} · material ${fmtInr(s.redMoney.material)}`
            : 'no free replacement has been costed yet'}
          foot={s.redMoney.complaints ? `exactly ${fmtInrFull(s.redMoney.total)}` : undefined}
          href={s.redMoney.complaints ? href('fr', 'any') : undefined} on={sel.fr === 'any'}
          color={s.redMoney.total > 0 ? 'var(--neg)' : undefined} />
        <Tile label="Returnable out" value={String(s.returnable.out)}
          sub={s.returnable.owed
            ? `of ${s.returnable.owed} owed back · ${s.returnable.back} received or closed${s.returnable.valueOut > 0 ? ` · ${fmtInr(s.returnable.valueOut)} out there` : ''}`
            : 'nothing owed back'}
          href={s.returnable.owed ? hrefPatch({ ret: 'yes', retstage: 'out' }) : undefined}
          on={sel.ret === 'yes' && sel.retstage === 'out'}
          color={s.returnable.out ? 'var(--warn)' : undefined} />
        <Tile label="Repeat · linked" value={String(s.linkedCount)}
          sub={s.repeatRate == null ? 'flagged at closure, or linked to an original' : `${pct(s.repeatRate)} of rated · ${s.reopened} reopened`}
          href={href('linked', '1')} on={sel.linked === '1'}
          color={s.repeatRate != null && s.repeatRate >= 0.2 ? 'var(--neg)' : undefined} />
      </div>

      <div className="stage-grid-4">
        <StatusChart
          anySelected={!!sel.headline || !!sel.status || !!sel.state}
          noteSummary="The four names the business uses, over the sub-stages beneath them. Red part is overdue. Click to filter."
          noteStages="Count in each sub-stage now, and the average days a complaint spends there. Click a stage to filter."
          summary={s.byHeadline.map(h => ({
            key: h.key, label: statusLabel(h.label), count: h.count, overdue: h.overdue,
            done: !isOpenStatus(h.key),
            href: href('headline', h.key), on: sel.headline === h.key,
            note: h.stages.length > 1 ? `${h.stages.length} stages` : (h.stages[0] ? statusLabel(h.stages[0]) : undefined),
          }))}
          stages={s.funnel.map(x => ({
            key: x.status, label: statusLabel(x.status), count: x.count,
            // Green is "finished", and isOpenStatus is the one place that
            // decides what finished means — Resolved, Customer Feedback and
            // Closed, which is now the back half of the strip.
            done: !isOpenStatus(x.status),
            href: href('status', x.status), on: sel.status === x.status,
            note: x.stretches ? fmtDays(x.avgDays) : undefined,
          }))}
        />
        <ChartPanel title="Open by severity" sub="and the days each gets" note="The S-grade from the risk page, which is also what sets the overdue threshold. Red part is overdue. Click to filter.">
          <Bars rows={s.bySeverity.filter(b => b.count || b.key !== 'none')} href={v => href('sev', v)} selected={sel.sev}
            tone={b => (b.key === 'none' ? 'var(--fg-3)' : SEVERITY_TONE[b.key as Severity])} empty="No open complaints on the workflow." />
        </ChartPanel>
      </div>

      <div className="stage-grid-4">
        <div className="stage-span-2">
          <ChartPanel title="Complaint category" sub="open, and how long closing takes"
            note="Open count and average days from raised to closed, per category. A category marked old is one the 2 Oct mapping could not read onto a new name without guessing. Click to filter.">
            <Categories rows={s.byCategory} href={v => href('cat', v)} selected={sel.cat} />
          </ChartPanel>
        </div>
        <ChartPanel title="Sub-category" note="Under the category above. Click to filter.">
          <Bars rows={s.bySubcategory.slice(0, 10)} href={v => href('subcat', v)} selected={sel.subcat} empty="No sub-category recorded yet." />
        </ChartPanel>
      </div>

      <div className="stage-grid-4">
        <ChartPanel title="Action taken" note="Page 5's Action Taken, which is also what decides who the task is assigned to. Click to filter.">
          <Bars rows={s.byAction} href={v => href('action', v)} selected={sel.action} empty="No action recorded yet." />
        </ChartPanel>
        <ChartPanel title="CAPA tracking" note="Raised, and whether the in-house CAPA document is in. Finished means that document is attached — not that the complaint was closed, and not the vendor's CAPA, which is counted on its own below. Click to filter.">
          <Capa s={s} href={href} hrefPatch={hrefPatch} sel={sel} />
        </ChartPanel>
        <ChartPanel title="Responsible department" sub="who caused it" note="Derived from the root cause at investigation. Click to filter.">
          <Bars rows={s.byResponsible} href={v => href('resp', v)} selected={sel.resp} empty="Not recorded yet." />
        </ChartPanel>
        <ChartPanel title="Raised vs closed" sub="last 12 months" note="Raised by complaint date, closed by the month it was resolved or closed.">
          <PairBars points={s.months} />
        </ChartPanel>
      </div>

      <div className="stage-grid-4">
        <ChartPanel title="Returnable tracking" sub="page 6's material"
          note="Complaints that owe material back, and whether it has arrived. Received and Closed count as back; Pending, In Transit and nothing-recorded are still out. Click to filter.">
          <Returnable s={s} hrefPatch={hrefPatch} sel={sel} />
        </ChartPanel>
        <div className="stage-span-2">
          <ChartPanel title="Red money" sub="what free replacements cost us"
            note="FR transport and FR material, added up over every complaint in view. The two are kept apart because they are different money — freight is not the part. Click a half to see only the complaints carrying it.">
            <RedMoneyPanel s={s} href={href} sel={sel} />
          </ChartPanel>
        </div>
      </div>

      <div className="stage-grid-4">
        <div className="stage-span-2">
          {/* Folded by default: four levels of category is most of a screen,
              and it sat between the reader and everything below it. */}
          <ChartPanel title="Drill down" sub="category → sub-category → part → MOC" collapsible defaultOpen={false}
            note="The path the review asked for: Damage → Joint → Bush → the MOC on it. Every level is a filter; click along the branch.">
            <Drill nodes={s.drill} href={href} sel={sel} />
          </ChartPanel>
        </div>
        <ChartPanel title="Clients complaining most" sub={`${s.clientCount} client${s.clientCount === 1 ? '' : 's'}`}
          note="Every complaint in view, counted by account. Red is overdue. Click a client to see only theirs.">
          <Clients rows={s.byClient.slice(0, 8)} href={v => href('client', v)} selected={sel.client} />
        </ChartPanel>
        <ChartPanel title="How concentrated" note="A handful of accounts usually carry most of the complaints. This says how far that goes.">
          <Concentration rows={s.byClient} total={s.total} />
        </ChartPanel>
      </div>

      {s.longestSitting.length > 0 && (
        <div style={{ ...PANEL, padding: '10px 14px', display: 'flex', gap: 14, alignItems: 'baseline', flexWrap: 'wrap', fontSize: 11.5 }}>
          <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>Sitting longest right now</span>
          {s.longestSitting.map(r => (
            <Link key={r.id} href={`/risansi/complaints/${r.id}`} style={{ color: 'inherit', textDecoration: 'none' }}
              title={`${r.client_name ?? ''} · ${r.status} · with ${r.holder_name ?? r.holder_department ?? 'Complaint Team'}`}>
              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-2)' }}>{r.complaint_no}</span>
              {r.severity === 'High' && <span style={{ color: 'var(--neg)', fontWeight: 700 }} title="High criticality"> ⚑</span>}
              <span style={{ color: 'var(--fg-3)' }}> · {r.holder_name ?? r.holder_department}</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: r.days_in_status > 7 ? 'var(--neg)' : 'var(--fg)', marginLeft: 4 }}>{fmtDays(r.days_in_status)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

// ── A KPI tile that can also be a filter ───────────────────────

/**
 * The thresholds in force, in the fewest words that are still exact.
 *
 * "past High 2d · Low 7d" rather than "past its severity's days", which told
 * nobody what the number was and sent anybody who wanted to know to a settings
 * page they may not be able to open.
 */
function slaText(sla: { severity: string; days: number }[]): string {
  if (!sla.length) return 'its severity\u2019s days';
  return sla.map(x => `${x.severity} ${x.days}d`).join(' \u00b7 ');
}

/** Who the late ones are with. Two names and a tail, so the tile stays a tile. */
function chaseText(withWhom: { label: string; n: number }[]): string | undefined {
  if (!withWhom.length) return undefined;
  const head = withWhom.slice(0, 2).map(w => `${w.label} ${w.n}`).join(' \u00b7 ');
  const rest = withWhom.slice(2).reduce((a, w) => a + w.n, 0);
  return `with ${head}${rest ? ` \u00b7 +${rest} more` : ''}`;
}

function Tile({ label, value, sub, foot, color, alert, href, on }: {
  label: string; value: string; sub?: string; color?: string; alert?: boolean; href?: string; on?: boolean;
  /** A second line under the sub — who the count is sitting with. */
  foot?: string;
}) {
  const inner = (
    <div style={{ position: 'relative' }}>
      <StageKpi label={label} value={value} sub={sub} color={color} alert={alert} />
      {foot && (
        <div style={{ padding: '0 14px 11px', marginTop: -6, fontSize: 10.5, color: 'var(--fg-2)' }}>
          {foot}
        </div>
      )}
    </div>
  );
  if (!href) return inner;
  return (
    <a href={href} style={{ textDecoration: 'none', color: 'inherit', borderRadius: 'var(--radius)', outline: on ? '2px solid var(--accent)' : 'none', outlineOffset: 2, display: 'block' }}
      title={on ? 'Showing only these — click to clear' : 'Show only these, and who they are with'}>{inner}</a>
  );
}

// ── Plain count bars with an overdue part ──────────────────────

function Bars({ rows, href, selected, tone, empty, compact }: {
  rows: Bar[]; href?: (v: string) => string; selected?: string; tone?: (b: Bar) => string; empty: string; compact?: boolean;
}) {
  if (!rows.length) return empty ? <NoData msg={empty} /> : null;
  const max = Math.max(...rows.map(r => r.count), 1);
  const any = !!selected;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 4 : 6 }}>
      {rows.map(r => {
        const on = selected === r.key;
        const hue = tone ? tone(r) : 'var(--accent)';
        const inner = (
          <>
            <span style={{ ...LBL, flex: compact ? '0 1 110px' : '0 1 130px', fontSize: compact ? 10.5 : 11 }}>{r.label}</span>
            <div style={{ flex: 1, minWidth: 40, height: compact ? 10 : 14, background: 'var(--bg-sunk)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
              {(r.overdue ?? 0) > 0 && <div style={{ width: `${((r.overdue ?? 0) / max) * 100}%`, background: 'var(--neg)' }} />}
              <div style={{ width: `${((r.count - (r.overdue ?? 0)) / max) * 100}%`, background: `color-mix(in oklab, ${hue} 60%, transparent)` }} />
            </div>
            <span style={NUM}>{r.count}</span>
            {!compact && <span style={{ ...NUM, width: 30, color: r.overdue ? 'var(--neg)' : 'var(--fg-4)', fontSize: 10.5 }}>{r.overdue || '·'}</span>}
          </>
        );
        const style: CSSProperties = { ...ROW, opacity: any && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' };
        return href ? <a key={r.key} href={href(r.key)} style={style} title={`${r.label}: ${r.count}${r.overdue ? ` · ${r.overdue} overdue` : ''}`}>{inner}</a>
          : <div key={r.key} style={style}>{inner}</div>;
      })}
    </div>
  );
}

// ── Category: open count and average time to close, side by side ──

function Categories({ rows, href, selected }: { rows: CategoryBar[]; href: (v: string) => string; selected?: string }) {
  if (!rows.length) return <NoData msg="No category recorded on any complaint in view." />;
  const maxCount = Math.max(...rows.map(r => r.count), 1);
  const maxClose = Math.max(...rows.map(r => r.avgClose ?? 0), 1);
  const any = !!selected;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {rows.map(r => {
        const on = selected === r.key;
        return (
          <a key={r.key} href={href(r.key)} style={{ ...ROW, alignItems: 'flex-start', opacity: any && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}
            title={`${r.label}: ${r.open} of ${r.count} still open${r.overdue ? `, ${r.overdue} overdue` : ''}${r.avgClose != null ? ` · ${r.closed} closed in ${fmtDays(r.avgClose)} on average` : ' · none closed yet'}`}>
            <span style={{ ...LBL, flex: '0 1 150px' }}>
              {r.label}
              {r.legacy && <span style={{ fontSize: 9, color: 'var(--fg-4)', fontWeight: 700, marginLeft: 4 }} title="The old Defect Category wording — the mapping could not read it onto a new name without guessing">OLD</span>}
            </span>
            <div style={{ flex: 1, minWidth: 40, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ height: 10, background: 'var(--bg-sunk)', borderRadius: 3, overflow: 'hidden', display: 'flex' }}>
                {r.overdue > 0 && <div style={{ width: `${(r.overdue / maxCount) * 100}%`, background: 'var(--neg)' }} />}
                {r.open - r.overdue > 0 && <div style={{ width: `${((r.open - r.overdue) / maxCount) * 100}%`, background: 'color-mix(in oklab, var(--warn) 60%, transparent)' }} />}
                <div style={{ width: `${((r.count - r.open) / maxCount) * 100}%`, background: 'color-mix(in oklab, var(--pos) 40%, transparent)' }} />
              </div>
              <div style={{ height: 5, background: 'var(--bg-sunk)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ width: `${((r.avgClose ?? 0) / maxClose) * 100}%`, height: '100%', background: 'color-mix(in oklab, var(--accent) 50%, transparent)' }} />
              </div>
            </div>
            <span style={{ ...NUM, width: 26, color: r.open ? 'var(--warn)' : 'var(--fg-4)' }}>{r.open || '·'}</span>
            <span style={{ ...NUM, width: 40, color: 'var(--fg-2)', fontWeight: 400 }}>{fmtDays(r.avgClose)}</span>
          </a>
        );
      })}
      <div style={{ display: 'flex', gap: 10, fontSize: 9.5, color: 'var(--fg-3)', marginTop: 2, flexWrap: 'wrap' }}>
        <span><Swatch c="var(--neg)" /> overdue</span>
        <span><Swatch c="var(--warn)" /> open</span>
        <span><Swatch c="var(--pos)" /> closed</span>
        <span><Swatch c="var(--accent)" /> avg days to close</span>
        <span style={{ marginLeft: 'auto' }}>open · to close</span>
      </div>
    </div>
  );
}

// ── Returnable material: owed, out, back ───────────────────────

function Returnable({ s, hrefPatch, sel }: {
  s: ComplaintSummary;
  hrefPatch: (patch: Record<string, string | undefined>) => string;
  sel: Record<string, string | undefined>;
}) {
  const r = s.returnable;
  if (!r.owed) return <NoData msg="No complaint in view owes material back." />;
  // Built like the CAPA panel beside it, and for the same reason: the top row
  // is the whole Yes pile and the two under it are slices of it, each one a
  // link that writes the same params the filter bar writes.
  const lines: [string, string | undefined, number, string, string][] = [
    ['Owed back',  undefined, r.owed, 'Page 6 says material is to be returned', 'var(--accent)'],
    ['Still out',  'out',     r.out,  'Owed, and not yet marked Received or Closed — nothing recorded counts as still out', 'var(--warn)'],
    ['Back',       'back',    r.back, 'Received, or the returnable was closed off', 'var(--pos)'],
  ];
  const max = Math.max(r.owed, 1);
  const chosen = sel.ret === 'yes';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {lines.map(([label, stage, n, why, hue]) => {
        const on = chosen && (sel.retstage ?? undefined) === stage;
        return (
          <a key={label} title={why}
            href={hrefPatch(on ? { ret: undefined, retstage: undefined } : { ret: 'yes', retstage: stage })}
            style={{ ...ROW, opacity: chosen && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}>
            <span style={{ ...LBL, flex: '0 1 120px' }}>{label}</span>
            <div style={{ flex: 1, minWidth: 40, height: 12, background: 'var(--bg-sunk)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${(n / max) * 100}%`, height: '100%', background: `color-mix(in oklab, ${hue} 60%, transparent)` }} />
            </div>
            <span style={NUM}>{n}</span>
          </a>
        );
      })}
      <div style={{ borderTop: '1px solid var(--line-2)', marginTop: 4, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {r.byStatus.map(b => (
          <div key={b.key} style={{ ...ROW, cursor: 'default', fontSize: 11 }}>
            <span style={{ ...LBL, flex: 1, color: b.key === 'none' ? 'var(--warn)' : 'var(--fg-3)' }}>{b.label}</span>
            <span style={{ ...NUM, color: b.key === 'none' ? 'var(--warn)' : 'var(--fg-3)' }}>{b.count}</span>
          </div>
        ))}
        {/* The number worth saying out loud. "Still out" reads like a logistics
            figure; most of it is simply a field nobody filled in. */}
        {r.noStatus > 0 && (
          <div style={{ fontSize: 10.5, color: 'var(--fg-3)', lineHeight: 1.45, marginTop: 2 }}>
            {r.noStatus} of the {r.owed} have no returnable status recorded, so they count as out until somebody says otherwise.
          </div>
        )}
        {r.valueOut > 0 && (
          <div style={{ fontSize: 10.5, color: 'var(--fg-3)', lineHeight: 1.45 }}>
            {fmtInrFull(r.valueOut)} of declared item value is still out, over the few complaints where a figure was entered.
          </div>
        )}
      </div>
    </div>
  );
}

// ── Red money: the two halves of a free replacement ────────────

function RedMoneyPanel({ s, href, sel }: {
  s: ComplaintSummary; href: (k: string, v: string) => string;
  sel: Record<string, string | undefined>;
}) {
  const m = s.redMoney;
  if (!m.total) return <NoData msg="No free replacement has been costed yet." />;
  // Bars scaled against the larger half, so the split is readable rather than
  // both halves pinned near the end of the track.
  const max = Math.max(m.transport, m.material, 1);
  const halves: [string, 'transport' | 'material', number, number][] = [
    ['FR transport', 'transport', m.transport, m.transportCount],
    ['FR material',  'material',  m.material,  m.materialCount],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <a href={href('fr', 'any')} title="Every complaint carrying either figure"
        style={{ ...ROW, opacity: sel.fr && sel.fr !== 'any' ? 0.4 : 1, outline: sel.fr === 'any' ? '2px solid var(--accent)' : 'none' }}>
        <span style={{ ...LBL, flex: 1, fontWeight: 700, color: 'var(--fg)' }}>Total</span>
        <span style={{ ...NUM, fontSize: 13, color: 'var(--neg)' }}>{fmtInrFull(m.total)}</span>
      </a>
      {halves.map(([label, key, value, count]) => {
        const on = sel.fr === key;
        return (
          <a key={key} href={href('fr', key)} title={`${count} complaint${count === 1 ? '' : 's'} carry an ${label} figure`}
            style={{ ...ROW, opacity: sel.fr && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}>
            <span style={{ ...LBL, flex: '0 1 110px' }}>{label}</span>
            <div style={{ flex: 1, minWidth: 40, height: 12, background: 'var(--bg-sunk)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${(value / max) * 100}%`, height: '100%', background: 'color-mix(in oklab, var(--neg) 55%, transparent)' }} />
            </div>
            <span style={{ ...NUM, width: 86 }}>{fmtInrFull(value)}</span>
            <span style={{ ...NUM, width: 26, color: 'var(--fg-4)', fontSize: 10.5 }}>{count}</span>
          </a>
        );
      })}
      <div style={{ borderTop: '1px solid var(--line-2)', marginTop: 4, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>
          Heaviest {m.top.length === 1 ? 'complaint' : `${m.top.length}`}
        </div>
        {m.top.map(t => (
          <Link key={t.id} href={`/risansi/complaints/${t.id}`} style={{ ...ROW, textDecoration: 'none', color: 'inherit' }}
            title={t.client ?? undefined}>
            <span style={{ ...LBL, flex: '0 0 auto', fontFamily: 'var(--font-mono)', color: 'var(--fg-2)' }}>{t.complaint_no}</span>
            <span style={{ ...LBL, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--fg-3)' }}>{t.client ?? '—'}</span>
            <span style={{ ...NUM, width: 86 }}>{fmtInrFull(t.amount)}</span>
          </Link>
        ))}
        <div style={{ fontSize: 10.5, color: 'var(--fg-3)', lineHeight: 1.45, marginTop: 2 }}>
          {m.complaints} of {s.total} complaints in view carry a figure. Transport and material are counted
          separately because most of these carry both.
        </div>
      </div>
    </div>
  );
}

// ── CAPA: raised, and where each one has got to ────────────────

function Capa({ s, href, hrefPatch, sel }: {
  s: ComplaintSummary; href: (k: string, v: string) => string;
  hrefPatch: (patch: Record<string, string | undefined>) => string;
  sel: Record<string, string | undefined>;
}) {
  // The internal corrective action of page 3 — the quality team's pile — not
  // the vendor CAPA of page 5, which this panel used to count and which is
  // true on two complaints. The top row is the whole Yes pile and the two
  // under it are slices of it. Each link writes the same two params the
  // filter bar writes, so a tile clicked here lights up in the bar.
  const lines: [string, CapaProgress | null, number, string][] = [
    ['Raised', null, s.capa.raised, 'A corrective action was raised on this complaint'],
    [CAPA_PROGRESS_LABEL.live, 'live', s.capa.live, 'Raised, and the complaint is still being worked'],
    [CAPA_PROGRESS_LABEL.done, 'done', s.capa.done, 'Raised, and the complaint has finished'],
  ];
  const cur = capaFilter(sel);
  const max = Math.max(s.capa.raised, 1);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {lines.map(([label, stage, n, why]) => {
        const on = cur.needed === true && cur.progress === stage;
        return (
          <a key={label} title={why}
            href={hrefPatch(on ? { capa: undefined, capastage: undefined } : { capa: 'yes', capastage: stage ?? undefined })}
            style={{ ...ROW, opacity: cur.needed != null && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}>
            <span style={{ ...LBL, flex: '0 1 120px' }}>{label}</span>
            <div style={{ flex: 1, minWidth: 40, height: 12, background: 'var(--bg-sunk)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${(n / max) * 100}%`, height: '100%', background: stage === 'live' ? 'var(--warn)' : 'color-mix(in oklab, var(--accent) 60%, transparent)' }} />
            </div>
            <span style={NUM}>{n}</span>
          </a>
        );
      })}
      {s.capa.vendor > 0 && (
        <div style={{ ...ROW, cursor: 'default', fontSize: 11, color: 'var(--fg-3)' }}
          title="Page 6 asks separately whether a CAPA is wanted from the vendor. Counted here so the figure is not lost, but it is not what the CAPA filter selects.">
          <span style={{ ...LBL, flex: 1, color: 'var(--fg-3)' }}>Asked of a vendor (page 5)</span>
          <span style={{ ...NUM, color: 'var(--fg-3)' }}>{s.capa.vendor}</span>
        </div>
      )}
      <div style={{ borderTop: '1px solid var(--line-2)', marginTop: 4, paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <a href={href('pa', 'pending')} title="Live complaints that owe a preventive action — a root cause recorded, a corrective action required, or a CAPA asked for — and have nothing written in either preventive-action field"
          style={{ ...ROW, opacity: sel.pa && sel.pa !== 'pending' ? 0.4 : 1, outline: sel.pa === 'pending' ? '2px solid var(--accent)' : 'none' }}>
          <span style={{ ...LBL, flex: 1 }}>Preventive action pending</span>
          <span style={{ ...NUM, color: s.preventivePending ? 'var(--warn)' : 'var(--fg-4)' }}>{s.preventivePending}</span>
        </a>
        <a href={href('visit', 'pending')} title="Action Taken is Visit Planned and the complaint has not closed out"
          style={{ ...ROW, opacity: sel.visit && sel.visit !== 'pending' ? 0.4 : 1, outline: sel.visit === 'pending' ? '2px solid var(--accent)' : 'none' }}>
          <span style={{ ...LBL, flex: 1 }}>Visit pending</span>
          <span style={{ ...NUM, color: s.visitPending ? 'var(--warn)' : 'var(--fg-4)' }}>{s.visitPending}</span>
        </a>
      </div>
    </div>
  );
}

// ── The drill-down, as an indented tree of links ───────────────

function Drill({ nodes, href, sel, depth = 0 }: {
  nodes: DrillNode[]; href: (k: string, v: string) => string; sel: Record<string, string | undefined>; depth?: number;
}) {
  if (!nodes.length) {
    return depth === 0
      ? <NoData msg="No category on any complaint in view. The part and MOC levels read complaint_parts, which page 2 fills in." />
      : null;
  }
  const max = Math.max(...nodes.map(n => n.count), 1);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {nodes.map(n => {
        const on = sel[n.filter] === n.value;
        return (
          <div key={`${n.filter}:${n.value}`}>
            <a href={href(n.filter, n.value)}
              title={`${n.label}: ${n.count} complaint${n.count === 1 ? '' : 's'}${n.open ? `, ${n.open} open` : ''}`}
              style={{ ...ROW, paddingLeft: depth * 14, opacity: sel[n.filter] && !on ? 0.45 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}>
              <span style={{ ...LBL, flex: '0 1 160px', fontWeight: depth === 0 ? 600 : 400, color: depth === 0 ? 'var(--fg)' : 'var(--fg-2)' }}>
                {depth > 0 && <span style={{ color: 'var(--fg-4)', marginRight: 4 }}>└</span>}{n.label}
              </span>
              <div style={{ flex: 1, minWidth: 30, height: depth === 0 ? 11 : 7, background: 'var(--bg-sunk)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ width: `${(n.count / max) * 100}%`, height: '100%', background: `color-mix(in oklab, var(--accent) ${60 - depth * 12}%, transparent)` }} />
              </div>
              <span style={{ ...NUM, width: 28, fontSize: depth === 0 ? 11 : 10.5 }}>{n.count}</span>
              <span style={{ ...NUM, width: 26, fontSize: 10.5, color: n.open ? 'var(--warn)' : 'var(--fg-4)' }}>{n.open || '·'}</span>
            </a>
            {n.children.length > 0 && <Drill nodes={n.children} href={href} sel={sel} depth={depth + 1} />}
          </div>
        );
      })}
      {depth === 0 && (
        <div style={{ display: 'flex', fontSize: 9.5, color: 'var(--fg-3)', marginTop: 2 }}>
          <span style={{ marginLeft: 'auto' }}>total · open</span>
        </div>
      )}
    </div>
  );
}

// ── Clients: how many complaints each account has raised ───────

function Clients({ rows, href, selected }: { rows: ClientBar[]; href: (v: string) => string; selected?: string }) {
  if (!rows.length) return <NoData msg="No complaints against a client yet." />;
  const max = Math.max(...rows.map(r => r.count), 1);
  const any = !!selected;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rows.map(r => {
        const on = selected === r.key;
        return (
          <a key={r.key} href={href(r.key)} style={{ ...ROW, opacity: any && !on ? 0.4 : 1, outline: on ? '2px solid var(--accent)' : 'none' }}
            title={`${r.label}${r.code ? ` (${r.code})` : ''}: ${r.count} complaint${r.count === 1 ? '' : 's'}${r.open ? ` · ${r.open} open` : ' · all closed'}${r.overdue ? ` · ${r.overdue} overdue` : ''}${r.repeats ? ` · ${r.repeats} flagged as a repeat` : ''} · last raised ${r.last || 'unknown'}`}>
            <span style={{ ...LBL, flex: '0 1 230px' }}>{r.label}</span>
            <div style={{ flex: 1, minWidth: 40, height: 14, background: 'var(--bg-sunk)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
              {r.overdue > 0 && <div style={{ width: `${(r.overdue / max) * 100}%`, background: 'var(--neg)' }} />}
              {r.open - r.overdue > 0 && <div style={{ width: `${((r.open - r.overdue) / max) * 100}%`, background: 'color-mix(in oklab, var(--warn) 60%, transparent)' }} />}
              <div style={{ width: `${((r.count - r.open) / max) * 100}%`, background: 'color-mix(in oklab, var(--pos) 40%, transparent)' }} />
            </div>
            {r.repeats > 0 && <span style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--neg)' }} title={`${r.repeats} flagged as a repeat of an earlier complaint`}>↻{r.repeats}</span>}
            <span style={NUM}>{r.count}</span>
            <span style={{ ...NUM, width: 30, fontSize: 10.5, color: r.open ? 'var(--warn)' : 'var(--fg-4)' }}>{r.open || '·'}</span>
          </a>
        );
      })}
      <div style={{ display: 'flex', gap: 12, fontSize: 9.5, color: 'var(--fg-3)', marginTop: 2 }}>
        <span><Swatch c="var(--neg)" /> overdue</span>
        <span><Swatch c="var(--warn)" /> open</span>
        <span><Swatch c="var(--pos)" /> closed</span>
        <span style={{ marginLeft: 'auto' }}>total · open</span>
      </div>
    </div>
  );
}

// How much of the total sits with the worst few accounts. One client with ten
// complaints is a different problem from ten clients with one each.
function Concentration({ rows, total }: { rows: ClientBar[]; total: number }) {
  if (!total || !rows.length) return <NoData msg="Nothing to count." />;
  const share = (n: number) => rows.slice(0, n).reduce((a, r) => a + r.count, 0);
  const repeatClients = rows.filter(r => r.count > 1).length;
  const lines: [string, string][] = [
    ['Top client', `${rows[0].count} of ${total} · ${Math.round((rows[0].count / total) * 100)}%`],
    ['Top 5', `${share(5)} of ${total} · ${Math.round((share(5) / total) * 100)}%`],
    ['Top 10', `${share(10)} of ${total} · ${Math.round((share(10) / total) * 100)}%`],
    ['More than one', `${repeatClients} client${repeatClients === 1 ? '' : 's'}`],
    ['Exactly one', `${rows.length - repeatClients} client${rows.length - repeatClients === 1 ? '' : 's'}`],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {lines.map(([l, v]) => (
        <div key={l} style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ ...LBL, flex: 1 }}>{l}</span>
          <span style={{ fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-mono)', color: 'var(--fg)' }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

// ── Two series per month ───────────────────────────────────────

function PairBars({ points, height = 100 }: { points: { key: string; label: string; raised: number; closed: number }[]; height?: number }) {
  const max = Math.max(...points.flatMap(p => [p.raised, p.closed]), 1);
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: height + 36 }}>
        {points.map(p => (
          <div key={p.key} title={`${p.label}: ${p.raised} raised · ${p.closed} closed`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 2, width: '100%', alignItems: 'flex-end', height }}>
              {[['raised', p.raised, 'var(--accent)'], ['closed', p.closed, 'var(--pos)']].map(([k, n, hue]) => (
                <div key={String(k)} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 2 }}>
                  <span style={{ fontSize: 9, fontFamily: 'var(--font-mono)', color: n ? 'var(--fg-2)' : 'var(--fg-4)' }}>{Number(n) || ''}</span>
                  <div style={{ width: '100%', height: Math.max((Number(n) / max) * (height - 14), n ? 3 : 0), background: `color-mix(in oklab, ${hue} 22%, transparent)`, borderTop: `3px solid ${hue}`, borderRadius: '3px 3px 0 0' }} />
                </div>
              ))}
            </div>
            <span style={{ fontSize: 9.5, color: 'var(--fg-3)' }}>{p.label}</span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 12, fontSize: 9.5, color: 'var(--fg-3)', marginTop: 4 }}>
        <span><Swatch c="var(--accent)" /> raised</span><span><Swatch c="var(--pos)" /> closed</span>
      </div>
    </div>
  );
}

const Swatch = ({ c }: { c: string }) => <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: c, marginRight: 3, verticalAlign: 'middle' }} />;

const PANEL: CSSProperties = { background: 'var(--bg-paper)', border: '1px solid var(--line)', borderRadius: 'var(--radius)' };
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 9, textDecoration: 'none', color: 'inherit', outlineOffset: 2, borderRadius: 4 };
const LBL: CSSProperties = { minWidth: 0, fontSize: 11, color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const NUM: CSSProperties = { width: 34, flexShrink: 0, textAlign: 'right', fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-mono)', color: 'var(--fg)' };

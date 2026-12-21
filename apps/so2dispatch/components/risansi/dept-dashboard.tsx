"use client";

// One department's page off the Orders board: an analysis of the SOs on its
// page in the Orders filter's view — its own summary cards as figures, what
// they add up to in words, and charts of where the SOs stand, how timely they
// are, where they come from and whom they are for, each with how to read it.
// The SOs themselves are listed on the department's own page.

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { INDIA_MAP, INDIA_ZONE_LABEL, INDIA_ZONE_PATHS, INDIA_ZONE_STATES } from "@/lib/india-zone-map";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Clock,
  ExternalLink,
  Gauge,
  Info,
  Layers,
  Lightbulb,
  MapPin,
  PauseCircle,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { BOARD_DEPTS, deptsFor, TONE_STYLE, type BoardDeptKey, type DeptSoRow } from "@/lib/dept-board-keys";
import type { KpiCard } from "@/lib/kpis";
import { ChartCard, Columns, Donut, HBars, StackBar, VizStyles, type Datum } from "./spare-dashboard/charts";
import { money } from "./spare-dashboard/shared";
import { cardHref, DEPT_ICON, splitCards } from "./dept-board";

const nf = new Intl.NumberFormat("en-IN");
/** Colours for a status chart: the palette in its fixed order, never cycled past eight. */
/** Order values on the page: hidden from those who may not see them (as client names). */
const ShowValue = createContext(true);
/** In the pop-up: what a link out of it does first (closes it). */
const OnLeave = createContext<(() => void) | undefined>(undefined);

const SERIES = ["var(--viz-blue)", "var(--viz-orange)", "var(--viz-aqua)", "var(--viz-yellow)", "var(--viz-violet)", "var(--viz-red)", "var(--viz-green)", "var(--viz-gray)"];
const fmtDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
const sumValue = (list: DeptSoRow[]) => list.reduce((a, r) => a + r.value, 0);
const strip = (l: string) => l.replace(/^(SO|EC|Curve|Part) /, "");

/** What each department does, and so what its page here is about. */
const ABOUT: Record<BoardDeptKey, string> = {
  drawing: "Prepares each pump EC's GAD & base plate drawing, performance curve and part drawings, and issues them to Planning once the client approves.",
  purchase: "Buys the bought-out items (motors, gear boxes, VFDs…) the pump ECs need, from order placed to received.",
  billing: "Raises the Proforma Invoices against each SO's payment terms.",
  accounts: "Clears each SO on payments, or holds it until they come in.",
  planning: "Plans each SO's ECs for production and marks them ready, lot by lot.",
  quality: "Prepares and submits the quality documents the SO asks for.",
  assembly: "Assembles the ready pump ECs, lot by lot, with their base plates.",
  packing: "Packs the ECs, lot by lot — wooden boxes and packing slips — for Dispatch.",
  dispatch: "Sends the packed SOs out: invoice, transport, docket and LR.",
};

/** The SO's status in the department's first group of cards. */
const lead = (r: DeptSoRow) => r.statuses[0];

export function DeptDashboard({
  dept,
  cards,
  rows,
  kind,
  today,
  scope,
  query,
  showClient = true,
  showValue = true,
  navDepts,
  back,
  modal,
}: {
  /**
   * Shown in a department page's pop-up rather than on its own page: a
   * close button, and the department and Spare / Pump switched in place.
   */
  modal?: { onClose: () => void; onDept: (k: BoardDeptKey) => void; onKind: (k: "spare" | "pump") => void };
  /** Client names and the Top clients chart: not for those who may not see clients. */
  showClient?: boolean;
  /** Order values (every rupee figure): not for those who may not see them. */
  showValue?: boolean;
  /** The departments to switch between (a department's own people: their own); every one by default. */
  navDepts?: BoardDeptKey[];
  /** Where the back link goes (a department's own page); the Orders page by default. */
  back?: { href: string; label: string };
  dept: BoardDeptKey;
  cards: KpiCard[];
  rows: DeptSoRow[];
  kind: "spare" | "pump";
  today: string;
  scope: string;
  query: string;
}) {
  const meta = BOARD_DEPTS.find((d) => d.key === dept)!;
  const Icon = DEPT_ICON[meta.icon];
  const { totals, overdue, holds, groups } = splitCards(cards);
  const all = totals.find((t) => t.key === "all");
  const withQuery = (path: string) => `${path}${query ? `?${query}` : ""}`;
  // The same view on the other side: Spare or Pump.
  const kindHref = (k: "spare" | "pump") => {
    const q = new URLSearchParams(query);
    q.set("type", k);
    return `/risansi/orders/board/${dept}?${q}`;
  };
  const bothKinds = !("pumpOnly" in meta && meta.pumpOnly);
  const total = rows.length;
  const totalValue = sumValue(rows);
  const mv = (v: number) => (showValue ? money(v) : null);

  // A card's SOs, and their order value (every SO for All SOs; none for a sum like ECs).
  const rowsOf = (c: KpiCard) =>
    c.key === "all" ? rows : rows.filter((r) => r.statuses.some((s) => s.key === c.key) || r.flags.some((f) => f.key === c.key));
  const valueOf = (c: KpiCard): number | null => (c.measure ? null : sumValue(rowsOf(c)));

  // The department's own statuses (its first group of cards): colours, and each SO's.
  const statusCards = groups[0]?.cards ?? [];
  const colorOf = (key: string | undefined) => {
    const i = statusCards.findIndex((c) => c.key === key);
    return i >= 0 ? SERIES[i % SERIES.length] : "var(--viz-gray)";
  };
  const partsOf = (list: DeptSoRow[]) =>
    statusCards.map((c) => ({ label: strip(c.label), count: list.filter((r) => lead(r)?.key === c.key).length, color: colorOf(c.key) }));
  const legend = (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-card-border pt-3 text-[11px] text-muted">
      {statusCards.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(c.key) }} />
          {strip(c.label)}
        </span>
      ))}
    </div>
  );

  // Timeliness: past the department's target, and the SOs' age by status.
  const lateRows = rows.filter((r) => r.late > 0);
  const lateDays = lateRows.map((r) => r.late);
  const lateBuckets = (
    [["1–7", 1, 7], ["8–15", 8, 15], ["16–30", 16, 30], ["31–60", 31, 60], ["60+", 61, 1e9]] as [string, number, number][]
  ).map(([label, lo, hi]) => {
    const b = lateRows.filter((r) => r.late >= lo && r.late <= hi);
    return { label, count: b.length, value: sumValue(b) };
  });
  const ageOf = (r: DeptSoRow) => (r.soDate ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.soDate}T00:00:00Z`)) / 86_400_000) : null);
  const dated = rows.filter((r) => ageOf(r) !== null);
  const ageBuckets = (
    [["0–15 days", 0, 15], ["16–30 days", 16, 30], ["31–60 days", 31, 60], ["61–90 days", 61, 90], ["91–180 days", 91, 180], ["180+ days", 181, 1e9]] as [string, number, number][]
  ).map(([label, lo, hi]) => ({ label, list: dated.filter((r) => ageOf(r)! >= lo && ageOf(r)! <= hi) }));
  // Over 90 days: by status, those not at a finished (green) one.
  const old = dated.filter((r) => ageOf(r)! > 90 && lead(r)?.tone !== "done");
  const oldBy = statusCards
    .filter((c) => c.tone !== "done")
    .map((c) => ({ c, n: old.filter((r) => lead(r)?.key === c.key) }))
    .filter((x) => x.n.length);

  // Where from and for whom.
  const zones = [...new Set(rows.map((r) => r.zone || "No zone"))];
  const inZone = (z: string) => rows.filter((r) => (r.zone || "No zone") === z);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${today}T00:00:00Z`);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (11 - i), 1)).toISOString().slice(0, 7);
  });
  const byMonth = months.map((k) => {
    const m = rows.filter((r) => r.soDate?.startsWith(k));
    return { label: new Date(`${k}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }), count: m.length, value: sumValue(m) };
  });
  const top = (keyOf: (r: DeptSoRow) => string[], n: number) => {
    const m = new Map<string, DeptSoRow[]>();
    for (const r of rows) for (const k of keyOf(r)) m.set(k, [...(m.get(k) ?? []), r]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, n);
  };
  const reps = top((r) => (r.reps ? r.reps.split(/\s*[,/]\s*/).filter(Boolean) : ["No rep"]), 8);
  const clients = top((r) => [r.client || "—"], 8);
  const valueTip = (d: { label: string; count: number; value?: number }) => (
    <>
      <span className="font-semibold">{d.label}</span> · {d.count} SOs{showValue && <> · {money(d.value ?? 0)}</>}
    </>
  );

  // What it all adds up to, in words.
  const insights: { icon: ReactNode; tone: "info" | "good" | "warn" | "bad"; text: ReactNode }[] = [];
  insights.push({
    icon: <Layers className="h-4 w-4" />,
    tone: "info",
    text: (
      <>
        <b>{nf.format(total)} SOs</b>{showValue && <> worth <b>{money(totalValue)}</b></>} are on {meta.label}&apos;s page in this view
        {all?.also || totals.some((t) => t.key !== "all") ? (
          <>
            , holding{" "}
            {totals
              .filter((t) => t.key !== "all")
              .map((t) => `${nf.format(t.count)} ${t.label.replace(/^All /, "")}`)
              .join(" and ")}
          </>
        ) : null}
        .
      </>
    ),
  });
  const biggest = [...statusCards].sort((a, b) => b.count - a.count)[0];
  if (biggest?.count) {
    insights.push({
      icon: <Gauge className="h-4 w-4" />,
      tone: biggest.tone === "done" ? "good" : "info",
      text: (
        <>
          Most of them — <b>{nf.format(biggest.count)}</b> ({pct(biggest.count, total)}%{showValue && <>, {money(valueOf(biggest) ?? 0)}</>}) — are at <b>{strip(biggest.label)}</b>.
        </>
      ),
    });
  }
  if (lateRows.length) {
    insights.push({
      icon: <AlertTriangle className="h-4 w-4" />,
      tone: "bad",
      text: (
        <>
          <b>{nf.format(lateRows.length)} SOs</b>{showValue && <> ({money(sumValue(lateRows))})</>} are past {meta.label}&apos;s target — on average{" "}
          <b>{Math.round(lateDays.reduce((a, d) => a + d, 0) / lateDays.length)} days</b> late, the longest {Math.max(...lateDays)} days.
        </>
      ),
    });
  } else if (overdue.length) {
    insights.push({ icon: <Clock className="h-4 w-4" />, tone: "good", text: <>No SO is past {meta.label}&apos;s target.</> });
  }
  const held = [...holds, ...statusCards.filter((c) => c.tone === "danger")].filter((c) => c.count);
  if (held.length) {
    insights.push({
      icon: <PauseCircle className="h-4 w-4" />,
      tone: "warn",
      text: (
        <>
          On hold:{" "}
          {held.map((c, i) => (
            <span key={c.key}>
              {i ? ", " : ""}
              <b>{nf.format(c.count)}</b> {strip(c.label).toLowerCase()}{showValue && <> ({money(valueOf(c) ?? 0)})</>}
            </span>
          ))}
          .
        </>
      ),
    });
  }
  if (oldBy.length) {
    insights.push({
      icon: <Clock className="h-4 w-4" />,
      tone: "warn",
      text: (
        <>
          Over 90 days since the SO date and still at{" "}
          {oldBy.map((x, i) => (
            <span key={x.c.key}>
              {i ? (i === oldBy.length - 1 ? " and " : ", ") : ""}
              <b>{strip(x.c.label)}</b>: {nf.format(x.n.length)}{showValue && <> ({money(sumValue(x.n))})</>}
            </span>
          ))}
          .
        </>
      ),
    });
  }
  const bigZone = [...zones].sort((a, b) => inZone(b).length - inZone(a).length)[0];
  if (bigZone && (clients[0] || !showClient)) {
    insights.push({
      icon: <MapPin className="h-4 w-4" />,
      tone: "info",
      text: (
        <>
          <b>{bigZone}</b> brings the most SOs ({pct(inZone(bigZone).length, total)}%{showValue && <>, {money(sumValue(inZone(bigZone)))}</>})
          {showClient && clients[0] ? (
            <>
              ; the largest client is <b>{clients[0][0]}</b> with {clients[0][1].length} SOs{showValue && <> ({money(sumValue(clients[0][1]))})</>}
            </>
          ) : null}
          .
        </>
      ),
    });
  }

  const ranked = (list: [string, DeptSoRow[]][]) => {
    const max = Math.max(1, ...list.map(([, l]) => l.length));
    return (
      <ul className="space-y-2">
        {list.map(([name, l], i) => (
          <li key={name} className="grid grid-cols-[1.25rem_minmax(6rem,11rem)_1fr_2.5rem_5.5rem] items-center gap-3 text-sm" title={`${name}: ${l.length} SOs`}>
            <span className="text-[11px] font-semibold tabular-nums text-muted">{i + 1}</span>
            <span className="truncate text-foreground">{name}</span>
            <span className="block" style={{ width: `${Math.max(8, (l.length / max) * 100)}%` }}>
              <StackBar parts={partsOf(l)} title={name} />
            </span>
            <b className="text-right text-xs tabular-nums text-foreground">{l.length}</b>
            <span className="text-right text-xs font-semibold tabular-nums text-[#2F5496] dark:text-sky-300">{mv(sumValue(l))}</span>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <ShowValue.Provider value={showValue}>
    <OnLeave.Provider value={modal?.onClose}>
    <div className="viz space-y-6">
      <VizStyles />
      {/* The heading band. */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1F3864] via-[#26467d] to-[#2F5496] p-5 text-white shadow-md sm:p-6">
        <span className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/[0.06]" />
        <span className="pointer-events-none absolute -bottom-24 right-40 h-48 w-48 rounded-full bg-white/[0.04]" />
        {modal ? (
          <button
            type="button"
            onClick={modal.onClose}
            aria-label="Close"
            className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <Link href={back ? back.href : withQuery("/risansi/orders")} className="inline-flex items-center gap-1.5 text-xs font-medium text-white/75 transition hover:text-white">
              <ArrowLeft className="h-3.5 w-3.5" /> {back ? back.label : "Orders"}
            </Link>
            <Link
              href={cardHref(meta.page, { params: {} }, kind)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/20 transition hover:bg-white/20"
            >
              Open {meta.label} page — the SO list <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
        <div className={`relative flex flex-wrap items-start gap-4 ${modal ? "pr-10" : "mt-3"}`}>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
            <Icon className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/60">Department analysis</p>
            <h1 className="text-2xl font-semibold tracking-tight">{meta.label}</h1>
            <p className="mt-1 max-w-3xl text-sm text-white/80">{ABOUT[dept]}</p>
            <p className="mt-1 text-xs text-white/60">
              {scope || (kind === "pump" ? "Pump" : "Spare")} · as of {fmtDate(today)}
            </p>
          </div>
          {total > 0 && (
            <div className="flex gap-2">
              <HeroFigure label="SOs" value={nf.format(total)} />
              {showValue && <HeroFigure label="Order value" value={money(totalValue)} />}
            </div>
          )}
        </div>
        <nav className="relative mt-5 flex flex-wrap items-center gap-1.5">
          {bothKinds && (
            <span className="mr-2 inline-flex rounded-full bg-white/10 p-0.5 ring-1 ring-white/20">
              {(["spare", "pump"] as const).map((k) => {
                const cls = `rounded-full px-3 py-0.5 text-xs font-semibold transition ${kind === k ? "bg-white text-[#1F3864]" : "text-white/80 hover:text-white"}`;
                return modal ? (
                  <button key={k} type="button" onClick={() => modal.onKind(k)} aria-pressed={kind === k} className={cls}>
                    {k === "spare" ? "Spare" : "Pump"}
                  </button>
                ) : (
                  <Link key={k} href={kindHref(k)} aria-current={kind === k ? "page" : undefined} className={cls}>
                    {k === "spare" ? "Spare" : "Pump"}
                  </Link>
                );
              })}
            </span>
          )}
          {deptsFor(kind)
            .filter((d) => !navDepts || navDepts.includes(d.key))
            .map((d) => {
              const cls = `rounded-full px-3 py-1 text-xs font-medium transition ${
                d.key === dept ? "bg-white text-[#1F3864] shadow-sm" : "bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
              }`;
              return modal ? (
                <button key={d.key} type="button" onClick={() => modal.onDept(d.key)} aria-pressed={d.key === dept} className={cls}>
                  {d.label}
                </button>
              ) : (
                <Link key={d.key} href={withQuery(`/risansi/orders/board/${d.key}`)} className={cls}>
                  {d.label}
                </Link>
              );
            })}
        </nav>
      </div>

      {!all?.count ? (
        <p className="rounded-2xl border border-card-border bg-surface px-6 py-12 text-center text-sm text-muted">
          No SO in this view is on {meta.label}&apos;s page.
        </p>
      ) : (
        <>
          {/* What it adds up to. */}
          <section className="overflow-hidden rounded-2xl border border-[#2F5496]/20 bg-gradient-to-br from-[#1F3864]/[0.05] to-transparent shadow-sm">
            <header className="flex items-center gap-2 border-b border-[#2F5496]/15 px-5 py-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-sm">
                <Lightbulb className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold text-foreground">Key insights</h2>
              <span className="text-xs text-muted">· worked out from the figures below</span>
            </header>
            <ul className="grid gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-2">
              {insights.map((x, i) => (
                <li key={i} className="flex gap-3 text-sm leading-relaxed text-foreground">
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                      x.tone === "bad"
                        ? "bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
                        : x.tone === "warn"
                          ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                          : x.tone === "good"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
                    }`}
                  >
                    {x.icon}
                  </span>
                  <span>{x.text}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 1. At a glance. */}
          <Section n={1} icon={<Wallet className="h-4 w-4" />} title="At a glance" about={`${meta.label}'s own summary cards, counted over the SOs in this view${showValue ? ", with their order value" : ""}. Click a figure to open ${meta.label}'s page on those SOs.`}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {[...totals, ...overdue, ...holds].map((c) => (
                <Tile key={c.key} card={c} value={valueOf(c)} share={c.key === "all" || c.measure ? null : pct(c.count, total)} href={c.measure ? null : cardHref(meta.page, c, kind)} />
              ))}
            </div>
          </Section>

          {/* 2. Status. */}
          <Section n={2} icon={<Gauge className="h-4 w-4" />} title="Where the SOs stand" about={`Each group of ${meta.label}'s statuses, as its page names them: how many SOs are at each, their ECs or pumps where the page counts them${showValue ? ", and the order value tied up at each" : ""}.`}>
            <div className="grid gap-4 lg:grid-cols-2">
              {groups.map((g) => (
                <StatusGroup key={g.name} name={g.name} cards={g.cards} page={meta.page} kind={kind} valueOf={valueOf} total={total} />
              ))}
            </div>
          </Section>

          {/* 3. Timeliness. */}
          <Section n={3} icon={<Clock className="h-4 w-4" />} title="Timeliness" about={`How far behind ${meta.label} is: SOs past its target date, and how old the SOs are at each of ${meta.label}'s statuses, counted from their SO date.`}>
            <div className="grid gap-4 lg:grid-cols-2">
              {overdue.length > 0 && (
                <ChartCard title="Past the target" sub={lateRows.length ? `${lateRows.length} SOs${showValue ? ` (${money(sumValue(lateRows))})` : ""} by days past ${meta.label}'s target` : `Every SO is within ${meta.label}'s target`}>
                  <Columns data={lateBuckets} xTitle="Days past target" color="var(--viz-red)" tooltip={valueTip} />
                  <Note>Taller bars to the right mean SOs that are further behind. An SO counts once it is past the target and not yet done here.</Note>
                </ChartCard>
              )}
              <ChartCard title="Age by status" sub={`${dated.length} SOs by days since the SO date, each split by status`}>
                <ul className="space-y-2.5">
                  {ageBuckets.map((b) => (
                    <li key={b.label} className="grid grid-cols-[5.5rem_1fr_2.5rem_5.5rem] items-center gap-3 text-sm">
                      <span className="text-muted">{b.label}</span>
                      {b.list.length ? <StackBar parts={partsOf(b.list)} title={b.label} /> : <span className="h-2.5 rounded-full bg-[var(--viz-grid)]" />}
                      <b className="text-right text-xs tabular-nums text-foreground">{b.list.length}</b>
                      <span className="text-right text-xs font-semibold tabular-nums text-[#2F5496] dark:text-sky-300">{mv(sumValue(b.list))}</span>
                    </li>
                  ))}
                </ul>
                {legend}
                <Note>Each row is an age band; its bar shows which of {meta.label}&apos;s statuses those SOs are at. Old SOs at an early status are the work to chase.</Note>
              </ChartCard>
            </div>
          </Section>

          {/* 4. Where from. */}
          <Section n={4} icon={<MapPin className="h-4 w-4" />} title="Where the work comes from" about="The SOs by the sales zone they belong to, and by the month of their SO date — where the load comes from and how it has built up.">
            <div className="grid gap-4 lg:grid-cols-2">
              <ChartCard title="By zone" sub={`Each zone's SOs${showValue ? " and order value" : ""} on the map; its status mix beside it`} className="lg:col-span-2">
                <ZoneMap zones={zones} inZone={inZone} partsOf={partsOf} total={total} />
                {legend}
                <Note>
                  The darker a zone, the more SOs it has here. Hover a zone for its figures. Export and SOs with no zone are listed beside the map. Each bar shows the zone&apos;s SOs split by {meta.label}&apos;s statuses.
                </Note>
              </ChartCard>
              <ChartCard className="lg:col-span-2" title="SOs by month" sub={`By SO date, the last twelve months${showValue ? ` · ${money(byMonth.reduce((a, m) => a + m.value, 0))}` : ""}`}>
                <Columns data={byMonth} color="var(--viz-blue)" tooltip={valueTip} width={1200} height={220} />
                <Note>When the SOs now on {meta.label}&apos;s page were placed. A tall bar in an old month is work that has stayed long{showValue ? "; hover a bar for its order value" : ""}.</Note>
              </ChartCard>
            </div>
          </Section>

          {/* 5. For whom. */}
          <Section
            n={5}
            icon={<Users className="h-4 w-4" />}
            title="Who it is for"
            about={`The representatives${showClient ? " and clients" : ""} with the most SOs here, each bar split by the department's statuses${showValue ? ", with their order value" : ""}.`}
          >
            <div className={`grid gap-4 ${showClient ? "lg:grid-cols-2" : ""}`}>
              <ChartCard title="By representative" sub="Top eight by SOs">
                {ranked(reps)}
                {legend}
              </ChartCard>
              {showClient && (
                <ChartCard title="Top clients" sub="Top eight by SOs">
                  {ranked(clients)}
                  {legend}
                </ChartCard>
              )}
            </div>
          </Section>

          {/* How to read it. */}
          <section className="rounded-2xl border border-card-border bg-surface p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <BookOpen className="h-4 w-4 text-[#2F5496]" /> How to read this page
            </h2>
            <dl className="mt-3 grid gap-x-8 gap-y-2 text-xs text-muted md:grid-cols-2">
              <Term t="SOs in view">
                The SOs the {modal ? "page" : back ? `${back.label} page` : "Orders page"}&apos;s filters and Spare / Pump toggle select that are on {meta.label}&apos;s own page — the same as its All SOs card.
              </Term>
              <Term t="Statuses">{meta.label}&apos;s own statuses and cards, counted exactly as its page counts them.</Term>
              {showValue && <Term t="Order value">The SO&apos;s value in rupees: its INR value, or its order value when the order is in INR.</Term>}
              <Term t="CV hold">Central Visibility&apos;s hold on an SO. The SO still counts at its own status; the hold shows beside it.</Term>
              <Term t="Overdue / past target">Not yet done here, and past the target date {meta.label} works to.</Term>
              <Term t="Age">Days from the SO date to today, shown by {meta.label}&apos;s status.</Term>
            </dl>
          </section>
        </>
      )}
    </div>
    </OnLeave.Provider>
    </ShowValue.Provider>
  );
}

function HeroFigure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/10 px-4 py-2.5 ring-1 ring-white/15">
      <p className="text-[10.5px] uppercase tracking-wide text-white/65">{label}</p>
      <p className="text-xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

function Section({ n, icon, title, about, children }: { n: number; icon: ReactNode; title: string; about: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1F3864] to-[#2F5496] text-white shadow-sm">{icon}</span>
        <div>
          <h2 className="text-base font-semibold text-foreground">
            <span className="mr-1.5 text-muted">{n}.</span>
            {title}
          </h2>
          <p className="max-w-4xl text-xs leading-relaxed text-muted">{about}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 flex gap-1.5 rounded-lg bg-background/70 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
      <Info className="mt-px h-3.5 w-3.5 shrink-0 text-[#2F5496]" />
      <span>{children}</span>
    </p>
  );
}

function Term({ t, children }: { t: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-semibold text-foreground">{t}</dt>
      <dd className="leading-relaxed">{children}</dd>
    </div>
  );
}

function Tile({ card, href, value, share }: { card: KpiCard; href: string | null; value: number | null; share: number | null }) {
  const showValue = useContext(ShowValue);
  const leave = useContext(OnLeave);
  const tone = TONE_STYLE[card.tone ?? "neutral"];
  const body = (
    <>
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: tone.color }} />
      <p className="text-xs font-medium text-muted">{card.label}</p>
      <p className={`mt-1 text-3xl font-bold tabular-nums ${card.tone === "danger" && card.count ? "text-rose-600 dark:text-rose-400" : "text-foreground"}`}>
        {nf.format(card.count)}
      </p>
      {value !== null && showValue && <p className="mt-1 text-sm font-semibold tabular-nums text-[#2F5496] dark:text-sky-300">{money(value)}</p>}
      <p className="mt-0.5 text-[11px] text-muted">
        {share !== null ? `${share}% of SOs` : card.also ? `${nf.format(card.also.count)} ${card.also.label}` : card.measure ? "a total, not a filter" : "every SO in view"}
        {card.heldCount ? ` · ${card.heldCount} on CV hold` : ""}
      </p>
      {/* Partial assembled: its SOs' pumps assembled, and pending. */}
      {card.split && (
        <p className="mt-0.5 text-[11px] font-semibold tabular-nums">
          <span className="text-emerald-700 dark:text-emerald-400">{nf.format(card.split.done.count)} {card.split.done.label}</span>
          <span className="text-muted"> · </span>
          <span className="text-amber-700 dark:text-amber-400">{nf.format(card.split.pending.count)} {card.split.pending.label}</span>
        </p>
      )}
      {href && <ArrowUpRight className="absolute right-3 top-3 h-3.5 w-3.5 text-muted" />}
    </>
  );
  const cls = "relative block overflow-hidden rounded-2xl border border-card-border bg-surface p-4 shadow-sm";
  return href ? (
    <Link href={href} onClick={leave} className={`${cls} transition hover:-translate-y-px hover:shadow-md`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A group of statuses: a donut of its SOs (or a sum: ECs, items), the order value at each, each status opening the page on it. */
function StatusGroup({
  name,
  cards,
  page,
  kind,
  valueOf,
  total,
}: {
  name: string;
  cards: KpiCard[];
  page: string;
  kind: "spare" | "pump";
  valueOf: (c: KpiCard) => number | null;
  total: number;
}) {
  const showValue = useContext(ShowValue);
  const leave = useContext(OnLeave);
  const sum = cards.some((c) => c.measure);
  const lbl = (l: string) => (l.startsWith(`${name} `) ? l.slice(name.length + 1) : strip(l));
  const data: Datum[] = cards.map((c, i) => ({ label: lbl(c.label), count: c.count, color: SERIES[i % SERIES.length] }));
  const alsoLabel = cards.find((c) => c.also)?.also?.label;
  const ecs: Datum[] = cards.filter((c) => c.also).map((c, i) => ({ label: lbl(c.label), count: c.also!.count, color: SERIES[i % SERIES.length] }));
  const unit = sum ? (name === "BOI" ? "items" : "ECs") : "SOs";
  const lead = [...cards].sort((a, b) => b.count - a.count)[0];
  return (
    <ChartCard
      title={name === "Status" ? "Status" : name}
      sub={sum ? `By status, counting ${unit}` : `SOs by status${alsoLabel ? `, and their ${alsoLabel}` : ""}`}
    >
      <Donut data={data.filter((d) => d.count)} centerLabel={unit} format={(n) => nf.format(n)} />
      {ecs.length > 0 && (
        <div className="mt-4 border-t border-card-border pt-3">
          <p className="mb-2 text-xs font-medium text-muted">{alsoLabel === "pumps" ? "Pumps" : "ECs"} at each status</p>
          <HBars data={ecs} />
        </div>
      )}
      {!sum && showValue && (
        <div className="mt-4 border-t border-card-border pt-3">
          <p className="mb-2 text-xs font-medium text-muted">Order value at each status</p>
          <HBars data={cards.map((c, i) => ({ label: lbl(c.label), count: valueOf(c) ?? 0, color: SERIES[i % SERIES.length] }))} format={(d) => <b>{money(d.count)}</b>} />
        </div>
      )}
      {!sum && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {cards.map((c) => (
            <Link
              key={c.key}
              href={cardHref(page, c, kind)}
              onClick={leave}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset transition hover:brightness-95 ${TONE_STYLE[c.tone ?? "neutral"].chip}`}
            >
              {lbl(c.label)} <b className="tabular-nums">{c.count}</b>
              {showValue && <span className="tabular-nums opacity-75">· {money(valueOf(c) ?? 0)}</span>}
              <ArrowUpRight className="h-3 w-3 opacity-60" />
            </Link>
          ))}
        </div>
      )}
      {lead?.count ? (
        <Note>
          {sum ? (
            <>
              The most {unit} are at <b>{lbl(lead.label)}</b> ({nf.format(lead.count)}).
            </>
          ) : (
            <>
              <b>{lbl(lead.label)}</b> holds the most SOs: {nf.format(lead.count)} of {nf.format(total)} ({pct(lead.count, total)}%){showValue && <>, {money(valueOf(lead) ?? 0)}</>}. Click a status to open those SOs.
            </>
          )}
        </Note>
      ) : null}
    </ChartCard>
  );
}

/** The sequential ramp the map shades zones with, lightest to darkest. */
const RAMP = ["var(--viz-seq-1)", "var(--viz-seq-2)", "var(--viz-seq-3)", "var(--viz-seq-4)", "var(--viz-seq-5)", "var(--viz-seq-6)"];

/**
 * India by sales zone: each zone shaded by how many SOs it has here, its
 * figures on it, and beside the map every zone (Export and No zone too) with
 * its share, value and status mix.
 */
function ZoneMap({
  zones,
  inZone,
  partsOf,
  total,
}: {
  zones: string[];
  inZone: (z: string) => DeptSoRow[];
  partsOf: (list: DeptSoRow[]) => { label: string; count: number; color: string }[];
  total: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const showValue = useContext(ShowValue);
  const onMap = Object.keys(INDIA_ZONE_PATHS);
  const max = Math.max(1, ...onMap.map((z) => inZone(z).length));
  const fill = (z: string) => {
    const n = inZone(z).length;
    return n ? RAMP[Math.min(RAMP.length - 1, Math.floor((n / max) * (RAMP.length - 1) + 0.5))] : "var(--viz-grid)";
  };
  const ordered = [...new Set([...onMap, ...zones])].filter((z) => inZone(z).length || onMap.includes(z)).sort((a, b) => inZone(b).length - inZone(a).length);
  const shown = hover ? inZone(hover) : null;
  return (
    <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="relative">
        <svg viewBox={`0 0 ${INDIA_MAP.width} ${INDIA_MAP.height}`} className="mx-auto w-full max-w-[26rem]" role="img" aria-label={onMap.map((z) => `${z}: ${inZone(z).length} SOs`).join(", ")}>
          {onMap.map((z) => (
            <path
              key={z}
              d={INDIA_ZONE_PATHS[z]}
              fill={fill(z)}
              stroke="var(--viz-surface)"
              strokeWidth={0.8}
              strokeLinejoin="round"
              opacity={hover && hover !== z ? 0.45 : 1}
              onMouseEnter={() => setHover(z)}
              onMouseLeave={() => setHover(null)}
              className="cursor-default transition-opacity"
            >
              <title>{`${z} — ${INDIA_ZONE_STATES[z].join(", ")}`}</title>
            </path>
          ))}
          {onMap.map((z) => {
            const [x, y] = INDIA_ZONE_LABEL[z];
            const n = inZone(z).length;
            return (
              <g key={z} transform={`translate(${x} ${y})`} className="pointer-events-none">
                <rect x={-34} y={-20} width={68} height={n ? 40 : 24} rx={8} fill="var(--viz-surface)" opacity={0.92} stroke="var(--viz-axis)" strokeWidth={0.6} />
                <text y={-6} textAnchor="middle" className="fill-[var(--viz-text)] text-[10px] font-semibold uppercase">
                  {z}
                </text>
                {n > 0 && (
                  <>
                    <text y={8} textAnchor="middle" className="fill-[var(--viz-ink)] text-[13px] font-bold">
                      {n}
                    </text>
                    <text y={18} textAnchor="middle" className="fill-[#2F5496] text-[8.5px] font-semibold">
                      {showValue ? money(sumValue(inZone(z))) : null}
                    </text>
                  </>
                )}
              </g>
            );
          })}
        </svg>
        {hover && shown && (
          <div className="pointer-events-none absolute left-2 top-2 w-56 rounded-xl border border-card-border bg-surface/95 p-3 text-xs shadow-lg backdrop-blur">
            <p className="font-bold uppercase tracking-wide text-[#2F5496] dark:text-sky-300">{hover}</p>
            <p className="mt-1 text-foreground">
              <b className="text-base tabular-nums">{shown.length}</b> SOs · {pct(shown.length, total)}%{showValue && <> · <b>{money(sumValue(shown))}</b></>}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-muted">{INDIA_ZONE_STATES[hover].join(", ")}</p>
          </div>
        )}
        <div className="mx-auto mt-2 flex max-w-[26rem] items-center gap-2 text-[10.5px] text-muted">
          <span>Fewer SOs</span>
          <span className="flex h-2 flex-1 overflow-hidden rounded-full">
            {RAMP.map((c) => (
              <span key={c} className="flex-1" style={{ background: c }} />
            ))}
          </span>
          <span>More</span>
        </div>
        <p className="mx-auto mt-1 max-w-[26rem] text-[9.5px] text-muted">Boundaries © OpenStreetMap contributors (ODbL), with the Government of India border.</p>
      </div>
      <ul className="space-y-2">
        {ordered.map((z) => {
          const list = inZone(z);
          const parts = partsOf(list);
          const most = [...parts].sort((a, b) => b.count - a.count)[0];
          return (
            <li
              key={z}
              onMouseEnter={() => onMap.includes(z) && setHover(z)}
              onMouseLeave={() => setHover(null)}
              className={`rounded-xl border px-3 py-2 transition ${hover === z ? "border-[#2F5496]/40 bg-[#2F5496]/[0.05]" : "border-card-border bg-surface"}`}
            >
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: onMap.includes(z) ? fill(z) : "var(--viz-gray)" }} />
                <span className="text-sm font-semibold text-foreground">{z}</span>
                {!onMap.includes(z) && <span className="text-[10px] text-muted">not on the map</span>}
                <span className="ml-auto text-xs tabular-nums text-muted">{pct(list.length, total)}%</span>
                <b className="w-8 text-right text-sm tabular-nums text-foreground">{list.length}</b>
                <span className="w-16 text-right text-xs font-semibold tabular-nums text-[#2F5496] dark:text-sky-300">{showValue ? money(sumValue(list)) : null}</span>
              </div>
              {list.length > 0 && (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="flex-1">
                    <StackBar parts={parts} title={z} />
                  </span>
                  {most?.count ? <span className="shrink-0 text-[10.5px] text-muted">mostly {most.label}</span> : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import type { Metadata } from "next";
import { Fragment } from "react";
import { redirect } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { canSeeDispatchPlan, isCentral } from "@/lib/roles";
import { FinalDispatchTarget } from "@/components/risansi/final-dispatch-target";
import { DispatchPlanRemarks } from "@/components/risansi/dispatch-plan-remarks";
import { DISPATCH_PLAN_DAYS, type DispatchPlanLot, type DispatchPlanRow, type DispatchPlanStage } from "@/lib/dispatch-plan";
import { selectDispatchPlan } from "@/lib/dispatch-plan-report";
import { ReportDialogButton } from "@/components/risansi/report-dialog";
import { WeekPlanButton } from "@/components/risansi/week-plan-dialog";
import { DispatchSummaryButton } from "@/components/risansi/dispatch-summary-dialog";
import { boiStatus } from "@/lib/dept-view";
import { LOT_DISPATCH_PENDING } from "@/lib/order-schema";
import { UrlSearchInput } from "@/components/risansi/url-table";
import { SortHeader } from "@/components/risansi/sort-header";
import { DispatchPlanFilters, DispatchPlanKindToggle } from "@/components/risansi/dispatch-plan-filters";
import {
  DP_OPTIONS,
  billModeWord,
  boiWord,
  dispatchWord,
  holdWords,
  plateWord,
  readinessWord,
  tbdWord,
} from "@/lib/dispatch-plan-filter";
import { DispatchPlanCards, type DpCard, type DpSplit } from "@/components/risansi/dispatch-plan-cards";

/**
 * The plan's cards over the SOs it shows: PPC Readiness and To be dispatch,
 * then (Pump) BOI, Base plate and Assembly, then Packing and the holds — the
 * order the work goes in. Each split is a value of the plan's own filter.
 */
function planCards(rows: DispatchPlanRow[], spare: boolean, today: string): DpCard[] {
  const card = (
    key: string,
    title: string,
    words: (r: DispatchPlanRow) => string[],
    parts: readonly (readonly [string, DpSplit["tone"]])[],
    totalOf?: (r: DispatchPlanRow) => boolean
  ): DpCard => {
    const counted = totalOf ? rows.filter(totalOf) : rows;
    return {
      key,
      title,
      sos: counted.length,
      pumps: counted.reduce((n, r) => n + r.pumps, 0),
      splits: parts.map(([label, tone]) => {
        const at = rows.filter((r) => words(r).includes(label));
        return { label, tone, sos: at.length, pumps: at.reduce((n, r) => n + r.pumps, 0) };
      }),
    };
  };
  const one = (f: (r: DispatchPlanRow) => string | null) => (r: DispatchPlanRow) => [f(r) ?? ""];
  const [asmPending, asmPart, asmFull] = DP_OPTIONS.asm;
  const [pkgPending, pkgPart, pkgFull] = DP_OPTIONS.pkg;
  return [
    card("rdy", "PPC Readiness", one((r) => readinessWord(r, today)), [
      ["Fully ready", "good"],
      ["Partially ready", "part"],
      ["In plan", "wait"],
      ["In plan · overdue", "bad"],
    ]),
    card("tbd", "To be dispatch", one((r) => tbdWord(r, today)), [
      ["Past date", "bad"],
      ["Next 7 days", "wait"],
      ["Later", "part"],
      ["Not set", "none"],
    ]),
    ...(spare
      ? []
      : [
          card("boi", "BOI", one(boiWord), [
            ["All in hand", "good"],
            ["To arrive", "wait"],
            ["No BOI", "none"],
          ]),
          card("bp", "Base plate", one(plateWord), [
            ["Pending", "wait"],
            ["Fabrication", "part"],
            ["Manufactured", "good"],
            ["No", "none"],
            ["Not set", "none"],
          ]),
          card("asm", "Assembly", one((r) => r.assembly.status), [
            [asmPending, "wait"],
            [asmPart, "part"],
            [asmFull, "good"],
          ]),
        ]),
    card("pkg", "Packing", one((r) => r.packing.status), [
      [pkgPending, "wait"],
      [pkgPart, "part"],
      [pkgFull, "good"],
    ]),
    // The SOs on any hold; one on both counts under each.
    card("hold", "Holds", holdWords, [
      ["Dispatch hold", "bad"],
      ["Accounts hold", "bad"],
    ], (r) => r.dispatch_hold || r.accounts_hold),
  ].map((c) => (c.key === "bp" ? { ...c, splits: c.splits.map((s) => (s.label === "No" ? { ...s, text: "Not needed" } : s)) } : c));
}
import { termPaymentStatus } from "@/lib/order-schema";

/** "30% Advance Against PI · 45 days": a payment term line as it reads. */
function termText(t: Record<string, unknown>): string {
  const pct = String(t.percent ?? "").trim();
  return [[pct ? `${Number(pct)}%` : "", String(t.term ?? "").trim() || "—"].filter(Boolean).join(" "), String(t.days ?? "").trim() ? `${String(t.days).trim()} days` : ""]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The SO's payment terms, each with its payment status — Accounts' word on
 * the PI raised against it, else on the term line itself. No PI No. or value:
 * what Dispatch needs is whether the money is in.
 */
function PaymentTerms({ r }: { r: DispatchPlanRow }) {
  if (r.term_lines.length === 0) return <span className="text-muted">—</span>;
  const piFor = new Map(r.pi_docs.filter((p) => p.payment_term_id).map((p) => [String(p.payment_term_id), p]));
  return (
    <div className="flex min-w-[13rem] flex-col gap-1">
      {r.term_lines.map((t, i) => {
        const pi = piFor.get(String(t.id ?? ""));
        const status = String((pi ? pi.pi_payment_status : termPaymentStatus(t)) ?? "").trim();
        const tone =
          status === "Payment Rcvd" || status === "After Receipt"
            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
            : /hold/i.test(status)
              ? "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
              : status
                ? "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"
                : "";
        return (
          <div key={String(t.id ?? i)} className="flex items-start justify-between gap-2 text-xs">
            <span className="text-foreground">{termText(t)}</span>
            {status ? (
              <span className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-px text-[10.5px] font-semibold ${tone}`}>{status}</span>
            ) : (
              <span className="shrink-0 text-muted">—</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
import { PageHeading } from "@/components/risansi/page-heading";

export const metadata: Metadata = {
  title: "Dispatch Plan | Risansi",
};

export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}


const TONE_TEXT = {
  done: "text-emerald-700 dark:text-emerald-300",
  part: "text-sky-700 dark:text-sky-300",
  pending: "text-amber-700 dark:text-amber-300",
} as const;

/** Assembly's or Packing's word on the SO: its status, and when it was last done. */
function Stage({ st }: { st: DispatchPlanStage }) {
  const full = /^fully/i.test(st.status);
  const tone = full ? "done" : /^partial/i.test(st.status) ? "part" : "pending";
  return (
    <>
      <Chip tone={tone}>{st.status}</Chip>
      {st.last && <div className="mt-1 text-xs text-muted">Done {formatDate(st.last)}</div>}
    </>
  );
}

/**
 * Assembly's or Packing's plan date: the next one still to be done (red once
 * past), else the last one planned (all of it done or nothing more planned).
 */
function PlanDate({ st, now }: { st: DispatchPlanStage; now: string }) {
  const full = /^fully/i.test(st.status);
  if (full || !st.next) return <span className={st.planned ? "" : "text-muted"}>{st.planned ? formatDate(st.planned) : "—"}</span>;
  const late = st.next < now;
  return (
    <span className={late ? "font-medium text-rose-700 dark:text-rose-300" : ""}>
      {formatDate(st.next)}
      {late && <span className="block text-xs">overdue</span>}
    </span>
  );
}

/** The SO's base plate: No, not set, or its status with its day (and the steps before it). */
function BasePlate({ a }: { a: DispatchPlanRow["alignment"] }) {
  const plate =
    a.base_plate === "Yes" ? (
      <>
        <Chip tone={a.base_plate_status === "Manufactured" ? "done" : "pending"}>{a.base_plate_status || "Pending"}</Chip>
        {a.base_plate_date && <span className="text-muted"> {formatDate(a.base_plate_date)}</span>}
        {/* The steps before this one, each with its day. */}
        {a.base_plate_steps.filter((s) => s.status !== a.base_plate_status).map((s) => (
          <span key={s.status} className="block pl-1 text-[11px] text-muted">
            {s.status} {formatDate(s.date)}
          </span>
        ))}
      </>
    ) : (
      <span className="text-muted">{a.base_plate === "No" ? "No" : "—"}</span>
    );
  return <div className="whitespace-nowrap text-xs">{plate}</div>;
}

/** The SO's wooden box: No, not set, or each source's status, quantities and day. */
function WoodenBox({ a }: { a: DispatchPlanRow["alignment"] }) {
  const boxes = a.wooden_box === "Yes" ? a.wooden_boxes ?? [] : [];
  const box =
    a.wooden_box === "Yes" ? (
      boxes.length ? (
        boxes.map((b) => (
          <span key={b.source} className="block">
            <span className="text-muted">{b.source}</span>{" "}
            <Chip tone={b.status === "Received" ? "done" : "pending"}>{b.status || "Pending"}</Chip>
            <span className="text-muted">
              {" "}Req {b.required_qty ?? 0} · Stock {b.stock_qty ?? 0}
              {b.status === "Received" && b.received_date ? ` · ${formatDate(b.received_date)}` : ""}
            </span>
          </span>
        ))
      ) : (
        <Chip tone="pending">Pending</Chip>
      )
    ) : (
      <span className="text-muted">{a.wooden_box === "No" ? "No" : "—"}</span>
    );
  return <div className="whitespace-nowrap text-xs">{box}</div>;
}

function Chip({ tone, children }: { tone: "done" | "part" | "pending" | "danger"; children: React.ReactNode }) {
  const cls = {
    done: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
    part: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
    pending: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
    danger: "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300",
  }[tone];
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}

/** A lot's number and its ECs (how many of each; a Spare lot keeps no quantity). */
function LotEcs({ l }: { l: DispatchPlanLot }) {
  return (
    <>
      <div className="mb-1 font-semibold text-foreground">Lot {l.n}</div>
      <ul className="space-y-1 text-xs">
        {l.ecs.map((e) => (
          <li key={e.id} className="whitespace-nowrap">
            <span className="font-medium text-foreground">{e.ec_no ?? "EC"}</span>
            {e.qty != null && <span className="text-muted"> ×{e.qty}</span>}
            {e.model_no && <div className="text-muted">{e.model_no}</div>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Planning's word on the lot, and its date (an In plan date past today is overdue). */
function LotReadiness({ l, now }: { l: DispatchPlanLot; now: string }) {
  if (l.status === "Fully ready" || l.status === "Partial ready") {
    return (
      <>
        <Chip tone={l.status === "Fully ready" ? "done" : "part"}>{l.status === "Fully ready" ? "Fully ready" : "Partially ready"}</Chip>
        {l.ready_date && <div className="mt-1 text-xs text-muted">{formatDate(l.ready_date)}</div>}
      </>
    );
  }
  const overdue = !!l.ready_date && l.ready_date < now;
  return (
    <>
      <Chip tone={overdue ? "danger" : "part"}>{overdue ? "In plan · overdue" : "In plan"}</Chip>
      <div className="mt-1 text-xs text-muted">{formatDate(l.ready_date)}</div>
    </>
  );
}

/** A lot's stage (assembly or packing): its status and the day done (aligned too, for assembly). */
function LotStage({ st, aligned }: { st: DispatchPlanLot["packing"]; aligned?: string | null }) {
  const tone = st.status === "Assembled" || st.status === "Packed" ? "done" : /^partial/i.test(st.status) ? "part" : "pending";
  return (
    <>
      <Chip tone={tone}>{st.status}</Chip>
      {st.done && <div className="mt-1 text-xs text-muted">Done {formatDate(st.done)}</div>}
      {aligned && <div className="text-xs text-muted">Aligned {formatDate(aligned)}</div>}
    </>
  );
}

/** A lot's plan date for a stage: red once past and not done. */
function LotPlan({ st, now }: { st: DispatchPlanLot["packing"]; now: string }) {
  if (!st.plan) return <span className="text-muted">—</span>;
  const late = !st.done && st.plan < now;
  return (
    <span className={late ? "font-medium text-rose-700 dark:text-rose-300" : ""}>
      {formatDate(st.plan)}
      {late && <span className="block text-xs">overdue</span>}
    </span>
  );
}

/** The numbered packing slips naming the lot, and whether each is on a dispatch yet. */
function LotSlips({ l }: { l: DispatchPlanLot }) {
  if (l.slips.length === 0) return null;
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      {l.slips.map((s) => (
        <div key={s.no} className="whitespace-nowrap">
          <span className="text-muted">Slip</span> <span className="font-medium text-foreground">{s.no}</span>
          <span className="text-muted">{s.invoiced ? " · on a dispatch" : " · at Dispatch"}</span>
        </div>
      ))}
    </div>
  );
}

export default async function DispatchPlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSeeDispatchPlan(user.role)) redirect("/risansi/dashboard");

  const params = await searchParams;
  // Pump SOs or Spare SOs (the toggle; Pump unless asked), the search, then
  // the filter bar and its date range, then the sort — as the report reads them.
  const { spare, q, now, searched, rows } = await selectDispatchPlan((k) => params[k]);
  const reportQuery = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
  // The filters' choices: what the plan holds.
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
  const reps = uniq(searched.map((r) => r.reps));
  const billModes = uniq(searched.map(billModeWord));
  const statuses = uniq(searched.map(dispatchWord));
  const pumpCount = rows.reduce((n, r) => n + r.pumps, 0);
  const lotCount = rows.reduce((n, r) => n + r.lots.length, 0);


  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<CalendarRange />}
        title="Dispatch Plan"
        description={<>{spare ? "Spare" : "Pump"} SOs that can go out in the next {DISPATCH_PLAN_DAYS} days, lot by lot: Fully ready, Partially ready or In plan{spare ? "" : ", BOI in hand or expected"}. A lot leaves once it is dispatched, the SO with its last lot. SOs on CV hold are left out; those on Accounts or Dispatch hold are marked. Filled in automatically.</>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <DispatchPlanKindToggle spare={spare} />
        {/* Every SO on the plan as filtered, every column: the PDF or the Excel. */}
        <div className="ml-auto flex items-center gap-2">
          {/* What went out each month, Pump and Spare: quantities only (no value,
              no client) — the Dashboard has the one with values. */}
          <DispatchSummaryButton />
          {/* The SOs on their To Be Dispatch Dates, Monday to Sunday, as filtered. */}
          <WeekPlanButton href={`/risansi/dispatch-plan/report?${reportQuery}`} plans={["dispatch"]} openBy="search" />
          <ReportDialogButton title={`${spare ? "Spare" : "Pump"} dispatch plan report`} href={`/risansi/dispatch-plan/report?${reportQuery}`} />
        </div>
      </div>

      <div className="mb-3">
        <UrlSearchInput placeholder="Search SO, rep, zone, PO, PI, EC, model, BOI item…" />
      </div>

      <DispatchPlanFilters reps={reps} billModes={billModes} statuses={statuses} total={rows.length} spare={spare} />
      <DispatchPlanCards cards={planCards(rows, spare, now)} showPumps={!spare} />
      <p className="-mt-2 mb-3 text-xs text-muted">
        {!spare && (
          <>
            <span className="font-semibold text-foreground">{pumpCount}</span> pump{pumpCount === 1 ? "" : "s"} still to go on these SOs ·{" "}
          </>
        )}
        <span className="font-semibold text-foreground">{lotCount}</span> lot{lotCount === 1 ? "" : "s"} on the plan
      </p>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-card-border bg-surface px-6 py-16 text-center shadow-sm">
          <p className="text-sm font-medium text-foreground">
            {q ? "Nothing on the plan matches the search" : `No ${spare ? "spare" : "pump"} SO is due to go out in the next ${DISPATCH_PLAN_DAYS} days`}
          </p>
          <p className="mt-1 text-sm text-muted">
            An SO comes on here by itself once Planning has it Fully ready, Partially ready or In plan, and its BOI is in hand or expected.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-card-border bg-surface shadow-sm">
          <table className={`w-full ${spare ? "min-w-[1450px]" : "min-w-[2250px]"} text-sm`}>
            <thead>
              <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
                {/* Sl. and SO stay put while the rest scrolls sideways. */}
                <th className="sticky left-0 z-10 w-16 min-w-16 bg-surface px-4 py-3">Sl.</th>
                <th className="sticky left-16 z-10 bg-surface px-4 py-3 shadow-[1px_0_0_var(--color-card-border)]"><SortHeader label="SO No." sortKey="so_no" /></th>
                <th className="whitespace-nowrap px-4 py-3"><SortHeader label="SO Date" sortKey="so_date" /></th>
                <th className="px-4 py-3">Rep · Zone</th>
                <th className="px-4 py-3"><SortHeader label="PO / Date" sortKey="po_date" /></th>
                <th className="whitespace-nowrap px-4 py-3"><SortHeader label="SO Sent to PPC" sortKey="ppc" /></th>
                <th className="px-4 py-3">Lot · ECs</th>
                {!spare && <th className="px-4 py-3 text-right">Pumps</th>}
                <th className="px-4 py-3"><SortHeader label="Readiness" sortKey="readiness" /></th>
                {!spare && <th className="px-4 py-3">BOI</th>}
                {/* A spare has no alignment or assembly: only packing. */}
                {!spare && (
                  <>
                    <th className="whitespace-nowrap px-4 py-3">Base Plate</th>
                    <th className="whitespace-nowrap px-4 py-3">Wooden Box</th>
                    <th className="px-4 py-3"><SortHeader label="Assembly" sortKey="asm" /></th>
                    <th className="whitespace-nowrap px-4 py-3"><SortHeader label="Assembly Plan Date" sortKey="asm_plan" /></th>
                  </>
                )}
                <th className="px-4 py-3"><SortHeader label="Packing" sortKey="pkg" /></th>
                <th className="whitespace-nowrap px-4 py-3"><SortHeader label="Packing Plan Date" sortKey="pkg_plan" /></th>
                <th className="whitespace-nowrap px-4 py-3"><SortHeader label="Dispatch Target" sortKey="dispatch_target" /></th>
                {/* Central Visibility's own, after the department's. */}
                <th className="whitespace-nowrap px-4 py-3"><SortHeader label="To Be Dispatch Date" sortKey="final_target" /></th>
                <th className="whitespace-nowrap px-4 py-3">Bill Mode</th>
                <th className="whitespace-nowrap px-4 py-3">Payment Terms</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {rows.map((r) => {
                const overdue = !r.fully_ready && !!r.plan_date && r.plan_date < now;
                const boiPending = r.boi_total - r.boi_in_hand;
                const manyEcs = r.ecs.length > 1;
                const targetLate = !!r.dispatch_target && r.dispatch_target < now;
                // One row per lot on the plan, the SO's own cells spanning them; an SO without lots, one row.
                const lotRows: (DispatchPlanLot | null)[] = r.lots.length ? r.lots : [null];
                const span = lotRows.length;
                return (
                  <Fragment key={r.id}>
                  {lotRows.map((l, li) => {
                  const first = li === 0;
                  return (
                  <tr key={l ? l.n : "so"} className={`align-top text-foreground ${li < span - 1 ? "border-dashed" : ""}`}>
                    {first && (
                    <>
                    <td rowSpan={span} className="sticky left-0 z-10 w-16 min-w-16 bg-surface px-4 py-3 font-medium tabular-nums">{r.sl_no}</td>
                    <td rowSpan={span} className="sticky left-16 z-10 whitespace-nowrap bg-surface px-4 py-3 shadow-[1px_0_0_var(--color-card-border)]">
                      <div className="font-medium">{r.so_no ?? "—"}</div>
                      {/* The lots already gone, and those still to go later (beyond two weeks, or on Hold). */}
                      {r.dispatched_lots.length > 0 && (
                        <div className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-300">
                          Dispatched: {r.dispatched_lots.map((n) => `Lot ${n}`).join(", ")}
                        </div>
                      )}
                      {r.later_lots > 0 && (
                        <div className="text-xs text-muted">
                          +{r.later_lots} lot{r.later_lots === 1 ? "" : "s"} later
                        </div>
                      )}
                      {r.cv_hold && (
                        <div className="mt-1" title={r.cv_reason ?? undefined}>
                          <Chip tone="danger">CV hold</Chip>
                          {r.cv_reason && <div className="mt-0.5 max-w-[12rem] whitespace-normal text-xs text-rose-700 dark:text-rose-300">{r.cv_reason}</div>}
                        </div>
                      )}
                      {r.accounts_hold && (
                        <div className="mt-1" title={r.accounts_hold_reason ?? undefined}>
                          <Chip tone="danger">Accounts hold</Chip>
                          {r.accounts_hold_reason && <div className="mt-0.5 max-w-[12rem] whitespace-normal text-xs text-rose-700 dark:text-rose-300">{r.accounts_hold_reason}</div>}
                        </div>
                      )}
                    </td>
                    <td rowSpan={span} className="whitespace-nowrap px-4 py-3">{formatDate(r.so_date)}</td>
                    <td rowSpan={span} className="px-4 py-3">
                      <div>{r.reps ?? "—"}</div>
                      {r.zone && <div className="text-xs text-muted">{r.zone}</div>}
                    </td>
                    <td rowSpan={span} className="whitespace-nowrap px-4 py-3">
                      <div>{r.po_no ?? "—"}</div>
                      {r.po_date && <div className="text-xs text-muted">{formatDate(r.po_date)}</div>}
                    </td>
                    <td rowSpan={span} className="whitespace-nowrap px-4 py-3">{formatDate(r.ppc_date)}</td>
                    </>
                    )}
                    <td className="px-4 py-3">
                      {l ? <LotEcs l={l} /> : (
                      <ul className="space-y-1 text-xs">
                        {r.ecs.map((e) => (
                          <li key={e.id} className="whitespace-nowrap">
                            <span className="font-medium text-foreground">{e.ec_no ?? "EC"}</span>
                            <span className="text-muted"> ×{e.quantity}{e.status ? ` · ${e.status}` : ""}</span>
                            {e.model_no && <div className="text-muted">{e.model_no}</div>}
                          </li>
                        ))}
                      </ul>
                      )}
                    </td>
                    {!spare && <td className="px-4 py-3 text-right font-semibold tabular-nums">{l ? l.qty : r.pumps}</td>}
                    <td className="whitespace-nowrap px-4 py-3">
                      {l ? (
                        <LotReadiness l={l} now={now} />
                      ) : r.fully_ready ? (
                        <>
                          <Chip tone="done">Fully ready</Chip>
                          {r.ready_date && <div className="mt-1 text-xs text-muted">{formatDate(r.ready_date)}</div>}
                        </>
                      ) : r.partial_ready ? (
                        // Part of it can go now; the rest as planned.
                        <>
                          <Chip tone="part">Partially ready</Chip>
                          {r.partial_date && <div className="mt-1 text-xs text-muted">{formatDate(r.partial_date)}</div>}
                          {r.plan_date && (
                            <div className={`text-xs ${overdue ? "font-medium text-rose-700 dark:text-rose-300" : "text-muted"}`}>
                              Rest in plan {formatDate(r.plan_date)}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <Chip tone={overdue ? "danger" : "part"}>{overdue ? "In plan · overdue" : "In plan"}</Chip>
                          <div className="mt-1 text-xs text-muted">{formatDate(r.plan_date)}</div>
                        </>
                      )}
                    </td>
                    {/* BOI: pumps only, the SO's. */}
                    {!spare && first && (
                    <td rowSpan={span} className="px-4 py-3">
                      {r.boi_total === 0 ? (
                        <span className="text-xs text-muted">No BOI</span>
                      ) : (
                        <>
                          <Chip tone={boiPending === 0 ? "done" : "pending"}>
                            {boiPending === 0 ? `All ${r.boi_total} in hand` : `${boiPending} of ${r.boi_total} to arrive`}
                          </Chip>
                          {/* Each item: what it is, how many, where it stands and its date. */}
                          <ul className="mt-1.5 space-y-1 text-xs">
                            {r.boi_items.map((b) => {
                              const st = boiStatus(b);
                              const got = st.tone === "done";
                              const date = got ? b.receipt_date : b.expected_receipt_date;
                              const late = !got && !!date && date < now;
                              return (
                                <li key={b.id} className="min-w-[13rem]">
                                  <span className="font-medium text-foreground">{b.name || "BOI item"}</span>
                                  {b.boi_qty ? <span className="text-muted"> ×{b.boi_qty}</span> : null}
                                  {manyEcs && b.ec_no && <span className="text-muted"> · {b.ec_no}</span>}
                                  <div className="whitespace-nowrap">
                                    <span className={TONE_TEXT[st.tone]}>{st.label}</span>
                                    {date && (
                                      <span className={late ? "font-medium text-rose-700 dark:text-rose-300" : "text-muted"}>
                                        {" "}· {got ? "" : "exp. "}
                                        {formatDate(date)}
                                      </span>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </>
                      )}
                    </td>
                    )}
                    {/* Base plate and wooden box, as Assembly & Packing has them (pumps only). */}
                    {!spare && (
                      <>
                        {first && (
                          <>
                            <td rowSpan={span} className="px-4 py-3">
                              <BasePlate a={r.alignment} />
                            </td>
                            <td rowSpan={span} className="px-4 py-3">
                              <WoodenBox a={r.alignment} />
                            </td>
                          </>
                        )}
                        <td className="whitespace-nowrap px-4 py-3">
                          {l ? <LotStage st={l.assembly} aligned={l.aligned} /> : <Stage st={r.assembly} />}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {l ? <LotPlan st={l.assembly} now={now} /> : <PlanDate st={r.assembly} now={now} />}
                        </td>
                      </>
                    )}
                    <td className="whitespace-nowrap px-4 py-3">
                      {l ? (
                        <>
                          <LotStage st={l.packing} />
                          <LotSlips l={l} />
                        </>
                      ) : (
                        <Stage st={r.packing} />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {l ? <LotPlan st={l.packing} now={now} /> : <PlanDate st={r.packing} now={now} />}
                    </td>
                    {first && (
                    <>
                    <td rowSpan={span} className={`whitespace-nowrap px-4 py-3 ${targetLate ? "font-medium text-rose-700 dark:text-rose-300" : ""}`}>
                      {formatDate(r.dispatch_target)}
                    </td>
                    </>
                    )}
                    {/* To Be Dispatch Date: lot by lot (a lot without its own goes by the SO's); an SO without lots, the SO's. */}
                    <td className="whitespace-nowrap px-4 py-3">
                      {l ? (
                        <FinalDispatchTarget
                          key={`${l.n}:${l.tbd ?? ""}:${r.final_dispatch_target ?? ""}`}
                          orderId={r.id}
                          value={l.tbd}
                          by={l.tbd_by}
                          canEdit={isCentral(user.role)}
                          late={(l.tbd ?? r.final_dispatch_target ?? "9999") < now}
                          lot={{ n: l.n, spare, so: r.final_dispatch_target }}
                        />
                      ) : (
                        <FinalDispatchTarget
                          orderId={r.id}
                          value={r.final_dispatch_target}
                          by={r.final_dispatch_target_by}
                          canEdit={isCentral(user.role)}
                          late={!!r.final_dispatch_target && r.final_dispatch_target < now}
                        />
                      )}
                    </td>
                    {first && (
                    <>
                    <td rowSpan={span} className="whitespace-nowrap px-4 py-3 text-xs">{billModeWord(r)}</td>
                    <td rowSpan={span} className="px-4 py-3">
                      <PaymentTerms r={r} />
                    </td>
                    <td rowSpan={span} className="whitespace-nowrap px-4 py-3">
                      {r.dispatch_hold ? (
                        <>
                          <Chip tone="danger">Dispatch hold</Chip>
                          {r.hold_reason && <div className="mt-1 max-w-[14rem] whitespace-normal text-xs text-rose-700 dark:text-rose-300">{r.hold_reason}</div>}
                        </>
                      ) : !r.in_dispatch ? (
                        // No numbered packing slip yet: Dispatch does not have it.
                        <span className="whitespace-nowrap text-xs text-muted-foreground">Not at Dispatch yet</span>
                      ) : (
                        <>
                          <Chip tone={r.status.startsWith("LOT dispatch") ? "part" : "pending"}>
                            {r.status === "LOT dispatch" ? "Lot dispatch" : r.status === LOT_DISPATCH_PENDING ? "Lot dispatch - Pending" : r.status}
                          </Chip>
                        </>
                      )}
                    </td>
                    <td rowSpan={span} className="px-4 py-3">
                      <DispatchPlanRemarks orderId={r.id} remarks={r.remarks} note={r.remarks_note} by={r.remarks_by} canEdit={isCentral(user.role)} />
                    </td>
                    </>
                    )}
                  </tr>
                  );
                  })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

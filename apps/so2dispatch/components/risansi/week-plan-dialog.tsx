"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Clock3, Loader2, Moon, Sun, X } from "lucide-react";
import { WEEK_PLAN_LABEL, addDays, mondayOf, type WeekPlan, type WeekPlanItem, type WeekPlanKind } from "@/lib/week-plan";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });

/**
 * The Week plan: a button opening what the department has planned, Monday to
 * Sunday, as a board — a column a day, a card for each SO's lot (or EC) —
 * over the SOs its page is filtered to. `href` is the page's report route
 * with its query; `plans` the plans it has (Assembly: assembly and alignment).
 * A card opens its SO on the page: by `?focus=` (a queue), or by searching
 * its SO No. where the page has no focus (`openBy="search"`, the Dispatch Plan).
 */
export function WeekPlanButton({ href, plans, openBy = "focus" }: { href: string; plans: WeekPlanKind[]; openBy?: "focus" | "search" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F5496]/30 bg-surface px-3.5 text-sm font-semibold text-[#1F3864] shadow-sm transition-colors hover:bg-[#2F5496]/5"
      >
        <CalendarDays className="h-4 w-4" />
        Week plan
      </button>
      {open && <WeekPlanDialog href={href} plans={plans} openBy={openBy} onClose={() => setOpen(false)} />}
    </>
  );
}

function WeekPlanDialog({
  href,
  plans,
  openBy,
  onClose,
}: {
  href: string;
  plans: WeekPlanKind[];
  openBy: "focus" | "search";
  onClose: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const today = todayIst();
  const [plan, setPlan] = useState<WeekPlanKind>(plans[0]);
  const [week, setWeek] = useState(() => mondayOf(today));
  const [data, setData] = useState<Partial<Record<WeekPlanKind, WeekPlan | "error">>>({});
  const loaded = data[plan];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (data[plan]) return;
    const join = href.includes("?") ? "&" : "?";
    fetch(`${href}${join}report=weekplan&plan=${plan}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((p: WeekPlan) => setData((d) => ({ ...d, [plan]: p })))
      .catch(() => setData((d) => ({ ...d, [plan]: "error" })));
  }, [href, plan, data]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const p = loaded && loaded !== "error" ? loaded : null;
  const byDay = useMemo(() => {
    const m = new Map<string, WeekPlanItem[]>();
    for (const it of p?.items ?? []) if (it.day >= days[0] && it.day <= days[6]) m.set(it.day, [...(m.get(it.day) ?? []), it]);
    return m;
  }, [p, days]);
  // Planned before this week and still not done: it is late, wherever the week is.
  const earlier = useMemo(() => (p?.items ?? []).filter((it) => !it.done && it.day < week && it.day < today), [p, week, today]);
  const unit = p?.unit ?? "";
  // 1 pump, 2 pumps; 1 EC, 2 ECs.
  const unitFor = (n: number) => (n === 1 ? unit.replace(/s$/, "") : unit);
  const measure = (items: WeekPlanItem[]) => (unit === "pumps" ? items.reduce((t, i) => t + i.qty, 0) : items.reduce((t, i) => t + i.ecs.length, 0));
  const inWeek = days.flatMap((d) => byDay.get(d) ?? []);
  const planned = measure(inWeek);
  const done = measure(inWeek.filter((i) => i.done));
  const lateInWeek = measure(inWeek.filter((i) => !i.done && i.day < today));
  const late = measure(earlier);

  const openSo = (orderId: string) => {
    const q = new URLSearchParams(window.location.search);
    if (openBy === "search") {
      const so = p?.items.find((i) => i.order_id === orderId)?.so;
      if (so) q.set("q", so);
    } else q.set("focus", orderId);
    q.delete("page");
    onClose();
    router.push(`${pathname}?${q.toString()}`);
  };

  const navBtn = "inline-flex h-8 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/25";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Week plan"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="flex h-[94vh] w-full max-w-[100rem] flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl ring-1 ring-black/5 sm:rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#1F3864] to-[#2F5496] px-5 py-3.5 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <CalendarDays className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold">{WEEK_PLAN_LABEL[plan]} week plan</h2>
              <p className="text-xs text-white/75">
                {fmt(days[0], { day: "2-digit", month: "short" })} – {fmt(days[6], { day: "2-digit", month: "short", year: "numeric" })} · as filtered
              </p>
            </div>
          </div>
          {plans.length > 1 && (
            <div role="group" aria-label="Plan" className="inline-flex rounded-lg bg-white/15 p-0.5">
              {plans.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPlan(k)}
                  aria-pressed={plan === k}
                  className={`inline-flex h-8 items-center rounded-md px-3 text-sm font-semibold transition-colors ${
                    plan === k ? "bg-white text-[#1F3864] shadow-sm" : "text-white/80 hover:text-white"
                  }`}
                >
                  {WEEK_PLAN_LABEL[k]}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setWeek(addDays(week, -7))} className={navBtn} aria-label="Previous week">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => setWeek(mondayOf(today))} disabled={week === mondayOf(today)} className={`${navBtn} disabled:opacity-50`}>
              This week
            </button>
            <button type="button" onClick={() => setWeek(addDays(week, 7))} className={navBtn} aria-label="Next week">
              <ChevronRight className="h-4 w-4" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="ml-1 rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* The week at a glance: planned, done, still to do, late — and how far along. */}
        {p && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-background px-5 py-3">
            <Stat icon={<CalendarDays className="h-4 w-4" />} label="Planned this week" value={`${planned} ${unitFor(planned)}`} tone="blue" />
            <Stat icon={<CheckCircle2 className="h-4 w-4" />} label="Done" value={String(done)} tone="green" />
            <Stat icon={<Clock3 className="h-4 w-4" />} label="To do" value={String(planned - done)} tone="amber" />
            <Stat icon={<AlertTriangle className="h-4 w-4" />} label="Late" value={String(late + lateInWeek)} tone={late + lateInWeek ? "red" : "gray"} />
            <div className="ml-auto flex min-w-[14rem] flex-1 items-center gap-3 sm:max-w-sm">
              <Progress done={done} total={planned} />
              <span className="whitespace-nowrap text-sm font-semibold text-foreground">{planned ? Math.round((done / planned) * 100) : 0}% done</span>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-auto bg-gradient-to-b from-slate-100 to-slate-200/70 p-3">
          {!loaded ? (
            <p className="flex h-full items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the plan…
            </p>
          ) : loaded === "error" ? (
            <p className="flex h-full items-center justify-center text-sm text-rose-700">The plan could not be loaded.</p>
          ) : (
            <div className="grid h-full min-w-[90rem] grid-cols-8 gap-3">
              <Lane
                title="Earlier, not done"
                sub="Planned before this week"
                kind="late"
                items={earlier}
                measure={measure}
                unitFor={unitFor}
                today={today}
                onOpen={openSo}
              />
              {days.map((d) => (
                <Lane
                  key={d}
                  title={fmt(d, { weekday: "long" })}
                  sub={fmt(d, { day: "2-digit", month: "short" })}
                  kind={d === today ? "today" : d < today ? "past" : "future"}
                  items={byDay.get(d) ?? []}
                  measure={measure}
                  unitFor={unitFor}
                  today={today}
                  onOpen={openSo}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const STAT_TONE = {
  blue: "bg-[#2F5496]/10 text-[#1F3864]",
  green: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-700",
  red: "bg-rose-100 text-rose-700",
  gray: "bg-slate-100 text-slate-500",
} as const;

function Stat({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: keyof typeof STAT_TONE }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-surface px-3 py-2 shadow-sm ring-1 ring-border">
      <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${STAT_TONE[tone]}`}>{icon}</span>
      <span>
        <span className="block text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span>
        <span className="block text-base font-bold leading-tight text-foreground">{value}</span>
      </span>
    </div>
  );
}

function Progress({ done, total, light = false }: { done: number; total: number; light?: boolean }) {
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <span className={`block h-1.5 w-full overflow-hidden rounded-full ${light ? "bg-white/25" : "bg-slate-200"}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span className={`block h-full rounded-full ${light ? "bg-white" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

/** A day's lane: its header (day, totals, progress), then its cards — by shift where the plan has one. */
function Lane({
  title,
  sub,
  kind,
  items,
  measure,
  unitFor,
  today,
  onOpen,
}: {
  title: string;
  sub: string;
  kind: "late" | "today" | "past" | "future";
  items: WeekPlanItem[];
  measure: (items: WeekPlanItem[]) => number;
  unitFor: (n: number) => string;
  today: string;
  onOpen: (orderId: string) => void;
}) {
  const total = measure(items);
  const done = measure(items.filter((i) => i.done));
  const lane =
    kind === "late"
      ? "bg-rose-50/80 ring-rose-200"
      : kind === "today"
        ? "bg-[#2F5496]/[0.07] ring-2 ring-[#2F5496]/60"
        : kind === "past"
          ? "bg-white/50 ring-slate-200"
          : "bg-white/80 ring-slate-200";
  const head =
    kind === "late"
      ? "bg-gradient-to-r from-rose-600 to-rose-500 text-white"
      : kind === "today"
        ? "bg-gradient-to-r from-[#1F3864] to-[#2F5496] text-white"
        : "bg-surface text-foreground";
  const light = kind === "late" || kind === "today";
  // Day and Night apart, where any card has a shift.
  const shifts = items.some((i) => i.shift) ? ["Day", "Night", ""] : [""];
  return (
    <section className={`flex min-h-0 min-w-0 flex-col rounded-2xl ring-1 ${lane}`}>
      <header className={`rounded-t-2xl px-3 pb-2.5 pt-2.5 shadow-sm ${head}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate text-sm font-bold">
              {kind === "late" && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
              {title}
            </p>
            <p className={`text-[11px] ${light ? "text-white/80" : "text-muted"}`}>
              {sub}
              {kind === "today" && " · Today"}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
              light ? "bg-white/20 text-white" : total ? "bg-[#2F5496]/10 text-[#1F3864]" : "bg-slate-100 text-slate-400"
            }`}
            title={`${total} ${unitFor(total)}`}
          >
            {total} {unitFor(total)}
          </span>
        </div>
        {kind !== "late" && total > 0 && (
          <div className="mt-2 flex items-center gap-2">
            <Progress done={done} total={total} light={light} />
            <span className={`whitespace-nowrap text-[10px] font-semibold ${light ? "text-white/90" : "text-muted"}`}>
              {done}/{total}
            </span>
          </div>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
        {items.length === 0 ? (
          <p className="mt-1 flex flex-col items-center gap-1 rounded-xl border border-dashed border-slate-300 px-2 py-6 text-center text-[11px] text-muted">
            <CircleDashed className="h-4 w-4 text-slate-300" />
            {kind === "late" ? "Nothing late" : "Nothing planned"}
          </p>
        ) : (
          shifts.map((sh) => {
            const list = shifts.length > 1 ? items.filter((i) => (sh ? i.shift === sh : i.shift !== "Day" && i.shift !== "Night")) : items;
            if (!list.length) return null;
            return (
              <div key={sh || "none"} className="flex flex-col gap-2">
                {shifts.length > 1 && (
                  <p className="flex items-center gap-1 px-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">
                    {sh === "Day" ? <Sun className="h-3 w-3 text-amber-500" /> : sh === "Night" ? <Moon className="h-3 w-3 text-indigo-500" /> : null}
                    {sh || "No shift"} · {measure(list)}
                  </p>
                )}
                {list.map((it, i) => (
                  <Card key={`${it.order_id}-${it.lot ?? ""}-${it.day}-${it.shift}-${it.ecs[0] ?? ""}-${i}`} it={it} today={today} showDay={kind === "late"} onOpen={onOpen} />
                ))}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

function Card({ it, today, showDay, onOpen }: { it: WeekPlanItem; today: string; showDay: boolean; onOpen: (orderId: string) => void }) {
  const late = !it.done && it.day < today;
  const stripe = it.done ? "before:bg-emerald-500" : late ? "before:bg-rose-500" : "before:bg-[#2F5496]";
  const pill = "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold";
  return (
    <button
      type="button"
      onClick={() => onOpen(it.order_id)}
      title="Open this SO in the queue"
      className={`group relative overflow-hidden rounded-xl bg-white py-2 pl-3.5 pr-2.5 text-left shadow-sm ring-1 ring-slate-200 transition-all before:absolute before:inset-y-0 before:left-0 before:w-1 hover:-translate-y-0.5 hover:shadow-md hover:ring-[#2F5496]/40 ${stripe} ${
        it.done ? "opacity-75" : ""
      }`}
    >
      <span className="flex items-start justify-between gap-1.5">
        <span className={`text-[13px] font-bold leading-tight ${it.done ? "text-slate-500" : "text-foreground"}`}>{it.so}</span>
        {it.done ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-label="Done" />
        ) : late ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" aria-label="Late" />
        ) : null}
      </span>
      {it.ecs.length > 0 && (
        <span className="mt-0.5 block truncate text-[11px] text-muted" title={it.ecs.join(", ")}>
          {it.ecs.slice(0, 2).join(", ")}
          {it.ecs.length > 2 ? ` +${it.ecs.length - 2}` : ""}
        </span>
      )}
      <span className="mt-1.5 flex flex-wrap gap-1">
        {it.lot ? <span className={`${pill} bg-[#2F5496]/10 text-[#1F3864]`}>Lot {it.lot}</span> : null}
        {it.qty > 0 && <span className={`${pill} bg-slate-100 text-slate-700`}>Qty {it.qty}</span>}
        {it.status && <span className={`${pill} ${it.done ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{it.status}</span>}
        {showDay && <span className={`${pill} bg-rose-50 text-rose-700`}>Planned {fmt(it.day, { day: "2-digit", month: "short" })}</span>}
        {it.done && it.done_on && it.done_on !== it.day && (
          <span className={`${pill} bg-emerald-50 text-emerald-700`}>Done {fmt(it.done_on, { day: "2-digit", month: "short" })}</span>
        )}
        {late && !showDay && <span className={`${pill} bg-rose-50 text-rose-700`}>Overdue</span>}
      </span>
    </button>
  );
}

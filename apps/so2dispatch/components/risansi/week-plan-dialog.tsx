"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { WEEK_PLAN_LABEL, addDays, mondayOf, type WeekPlan, type WeekPlanItem, type WeekPlanKind } from "@/lib/week-plan";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });

/**
 * The Week plan: a button opening what the department has planned, Monday to
 * Sunday, over the SOs its page is filtered to. `href` is the page's report
 * route with its query; `plans` the plans it has (Assembly: assembly and
 * alignment).
 */
export function WeekPlanButton({ href, plans }: { href: string; plans: WeekPlanKind[] }) {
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
      {open && <WeekPlanDialog href={href} plans={plans} onClose={() => setOpen(false)} />}
    </>
  );
}

function WeekPlanDialog({ href, plans, onClose }: { href: string; plans: WeekPlanKind[]; onClose: () => void }) {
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
  // 1 pump, 2 pumps; 1 EC, 2 ECs.
  const unitFor = (n: number) => (n === 1 ? p!.unit.replace(/s$/, "") : p!.unit);
  const measure = (items: WeekPlanItem[]) => (p?.unit === "pumps" ? items.reduce((t, i) => t + i.qty, 0) : items.reduce((t, i) => t + i.ecs.length, 0));
  const inWeek = days.flatMap((d) => byDay.get(d) ?? []);
  const doneInWeek = inWeek.filter((i) => i.done);

  const openSo = (orderId: string) => {
    const q = new URLSearchParams(window.location.search);
    q.set("focus", orderId);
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
      <div onClick={(e) => e.stopPropagation()} className="flex h-[92vh] w-full max-w-[96rem] flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl ring-1 ring-black/5 sm:rounded-2xl">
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

        {p && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-border bg-background px-5 py-2 text-sm text-muted-foreground">
            <span>
              This week: <b className="text-foreground">{measure(inWeek)}</b> {unitFor(measure(inWeek))} planned
            </span>
            <span>
              Done: <b className="text-emerald-700">{measure(doneInWeek)}</b>
            </span>
            <span>
              To do: <b className="text-foreground">{measure(inWeek) - measure(doneInWeek)}</b>
            </span>
            <span>
              Earlier, not done: <b className={earlier.length ? "text-rose-700" : "text-foreground"}>{measure(earlier)}</b>
            </span>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-3">
          {!loaded ? (
            <p className="flex h-full items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the plan…
            </p>
          ) : loaded === "error" ? (
            <p className="flex h-full items-center justify-center text-sm text-rose-700">The plan could not be loaded.</p>
          ) : (
            <div className="grid min-w-[84rem] grid-cols-8 gap-2">
              <Column
                title="Earlier, not done"
                sub={`${measure(earlier)} ${unitFor(measure(earlier))}`}
                tone="late"
                items={earlier}
                today={today}
                showDay
                onOpen={openSo}
              />
              {days.map((d) => {
                const items = byDay.get(d) ?? [];
                const done = items.filter((i) => i.done);
                return (
                  <Column
                    key={d}
                    title={fmt(d, { weekday: "short", day: "2-digit", month: "short" })}
                    sub={items.length ? `${measure(items)} ${unitFor(measure(items))}${done.length ? ` · ${measure(done)} done` : ""}` : "Nothing planned"}
                    tone={d === today ? "today" : d < today ? "past" : "future"}
                    items={items}
                    today={today}
                    onOpen={openSo}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Column({
  title,
  sub,
  tone,
  items,
  today,
  showDay = false,
  onOpen,
}: {
  title: string;
  sub: string;
  tone: "late" | "today" | "past" | "future";
  items: WeekPlanItem[];
  today: string;
  showDay?: boolean;
  onOpen: (orderId: string) => void;
}) {
  const head =
    tone === "late"
      ? "bg-rose-50 text-rose-800 ring-rose-200"
      : tone === "today"
        ? "bg-[#1F3864] text-white ring-[#1F3864]"
        : "bg-surface text-foreground ring-border";
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <header className={`rounded-lg px-2.5 py-1.5 ring-1 ${head}`}>
        <p className="text-sm font-semibold">{title}</p>
        <p className={`text-[11px] ${tone === "today" ? "text-white/80" : "text-muted"}`}>{sub}</p>
      </header>
      {items.map((it, i) => {
        const late = !it.done && it.day < today;
        return (
          <button
            key={`${it.order_id}-${it.lot ?? ""}-${it.day}-${it.shift}-${it.ecs[0] ?? ""}-${i}`}
            type="button"
            onClick={() => onOpen(it.order_id)}
            title="Open this SO in the queue"
            className={`rounded-lg border px-2.5 py-2 text-left text-xs shadow-sm transition-colors ${
              it.done
                ? "border-border bg-slate-50 text-muted hover:bg-slate-100"
                : late
                  ? "border-rose-300 bg-white hover:bg-rose-50"
                  : "border-border bg-white hover:bg-[#2F5496]/5"
            }`}
          >
            <span className="flex items-center justify-between gap-1">
              <span className={`font-semibold ${it.done ? "text-muted-foreground" : "text-foreground"}`}>
                {it.so}
                {it.lot ? <span className="font-normal text-muted"> · Lot {it.lot}</span> : null}
              </span>
              {it.done && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="Done" />}
            </span>
            {it.ecs.length > 0 && (
              <span className="mt-0.5 block truncate text-[11px] text-muted" title={it.ecs.join(", ")}>
                {it.ecs.slice(0, 2).join(", ")}
                {it.ecs.length > 2 ? ` +${it.ecs.length - 2}` : ""}
              </span>
            )}
            <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px]">
              {it.qty > 0 && <span>Qty {it.qty}</span>}
              {it.shift && <span>{it.shift}</span>}
              {showDay && <span className="text-rose-700">Planned {fmt(it.day, { day: "2-digit", month: "short" })}</span>}
              {it.status && <span className={it.done ? "text-emerald-700" : "text-amber-700"}>{it.status}</span>}
              {it.done && it.done_on && it.done_on !== it.day && <span className="text-emerald-700">Done {fmt(it.done_on, { day: "2-digit", month: "short" })}</span>}
              {late && !showDay && <span className="font-medium text-rose-700">Overdue</span>}
            </span>
          </button>
        );
      })}
    </section>
  );
}

"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  FlaskConical,
  Pencil,
  Plus,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import ScreenHeader from "@/components/ui/ScreenHeader";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { canCreateCalendarEvent, canManageCalendar } from "@/lib/calendarPermissions";
import { listCalendarEvents, deleteCalendarEvent } from "@/services/calendarService";
import { localIsoDay } from "@/lib/dateRangePresets";
import { BED_HOURS_PER_DAY, bedMinutesOnDay, bookingOf, formatDuration, formatSlot, utilisationPct } from "@/lib/testBedSchedule";
import { CALENDAR_EVENT_STATUSES, RESPONSIBLE_PERSONS, TEST_BEDS, type CalendarEvent } from "@/types/testing";
import CalendarEventModal from "./CalendarEventModal";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Week view's rows: one per Responsible Person, or one per test bed. Events from before beds were tracked
 * get their own "No bed" row in the bed layout, shown only when there are some. */
type RowMode = "person" | "bed";
const NO_BED = "No bed";
const rowKeyOf = (e: CalendarEvent, mode: RowMode) => (mode === "person" ? e.responsible_person : (e.test_bed ?? NO_BED));

/** Daily utilisation colour: green when the bed is well used, amber when partly used. A free bed stays
 * grey (future days and Sundays are mostly free, so red there would only be noise). */
const utilTone = (pct: number) =>
  pct >= 75 ? { bar: "bg-pos", text: "text-pos-strong" } : pct > 0 ? { bar: "bg-warn", text: "text-warn" } : { bar: "bg-border", text: "text-text-faint" };

/** "Bed 2" -> "B2", for the month view's small chips. */
const bedShort = (bed: string) => bed.replace(/^Bed\s*/i, "B");

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

/** Every calendar date cell the month grid needs, Monday-first (same week convention
 * dateRangePresets.ts uses), including the tail end of the previous/next month so every row has 7 days. */
const monthGridDays = (year: number, month: number): Date[] => {
  const first = new Date(year, month, 1);
  // getDay(): 0 = Sunday .. 6 = Saturday -> how many days back to the Monday on/before the 1st.
  const back = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - back);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
};

/** The Monday-Sunday week containing `date`. */
const weekDays = (date: Date): Date[] => {
  const back = (date.getDay() + 6) % 7;
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - back);
  return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
};

/** The bed booking's times, with dates when the booking isn't on the event's Date or runs over days. */
const formatTimeRange = (e: CalendarEvent) => formatSlot(bookingOf(e), e.event_date);

/** Status sets the card's edge colour, its tint and its badge -- never colour alone (the badge always
 * carries the word and an icon too). */
const STATUS_STYLE: Record<CalendarEvent["status"], { edge: string; bg: string; text: string; dot: string; icon: LucideIcon }> = {
  Completed: { edge: "border-l-pos", bg: "bg-pos-soft", text: "text-pos-strong", dot: "bg-pos", icon: CircleCheck },
  "In Testing": { edge: "border-l-warn", bg: "bg-warn-soft", text: "text-warn", dot: "bg-warn", icon: FlaskConical },
  Planned: { edge: "border-l-accent", bg: "bg-accent-soft", text: "text-accent", dot: "bg-accent", icon: CircleDashed },
  Failed: { edge: "border-l-neg", bg: "bg-neg-soft", text: "text-neg-strong", dot: "bg-neg", icon: CircleX },
};

/** The badge word: a failed Test reads "Failed test" so it stands out as a failed testing event. */
const statusLabel = (e: CalendarEvent) => (e.status === "Failed" && e.event_type === "Test" ? "Failed test" : e.status);

/** "% done" chip: red while most of the week is still ahead, amber midway, green when mostly done. */
const doneChipClass = (pct: number) => (pct >= 80 ? "bg-pos-soft text-pos-strong" : pct >= 50 ? "bg-warn-soft text-warn" : "bg-neg-soft text-neg-strong");

const dayLabel = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

const CalendarSkeleton = () => (
  <div className="tw-reset flex w-full flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-7 w-64" />
    </div>
    <Skeleton className="h-[560px] rounded-xl" />
  </div>
);

const CalendarPage = () => {
  const { user } = useAuth();
  // Everyone signed in can view the calendar; only Admin can manage it (create/update/delete) -- the
  // API itself enforces the same rule, this just decides what controls the page even offers.
  const canManage = canManageCalendar(user?.role);
  const canCreate = canCreateCalendarEvent(user?.role);

  const today = useMemo(() => new Date(), []);
  const [mode, setMode] = useState<"week" | "month">("week");
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), today.getDate()));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | CalendarEvent["status"]>("All");
  const [rowMode, setRowMode] = useState<RowMode>("person");

  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [creatingOn, setCreatingOn] = useState<string | null>(null);
  // The bed a new event starts on, when "Add" was clicked on a bed's row.
  const [creatingBed, setCreatingBed] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const days = useMemo(
    () => (mode === "week" ? weekDays(cursor) : monthGridDays(cursor.getFullYear(), cursor.getMonth())),
    [mode, cursor]
  );
  const rangeFrom = localIsoDay(days[0]);
  const rangeTo = localIsoDay(days[days.length - 1]);

  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError("");
    listCalendarEvents({ from: rangeFrom, to: rangeTo })
      .then((result) => {
        if (!cancelled) setEvents(result);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the calendar.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rangeFrom, rangeTo, reloadKey]);

  // The events shown: those whose Date is in view. (The API also returns events whose bed booking only
  // reaches into the range, for the utilisation rows -- those count there, not here.)
  const visibleEvents = useMemo(
    () => events.filter((e) => e.event_date >= rangeFrom && e.event_date <= rangeTo && (statusFilter === "All" || e.status === statusFilter)),
    [events, statusFilter, rangeFrom, rangeTo]
  );

  // Each event shows on its Date.
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const e of visibleEvents) map.set(e.event_date, [...(map.get(e.event_date) ?? []), e]);
    return map;
  }, [visibleEvents]);

  // Week view's rows: the two people, or the three beds (plus "No bed" when an older event lacks one).
  const calendarRows: string[] = useMemo(() => {
    if (rowMode === "person") return [...RESPONSIBLE_PERSONS];
    return visibleEvents.some((e) => !e.test_bed) ? [...TEST_BEDS, NO_BED] : [...TEST_BEDS];
  }, [rowMode, visibleEvents]);

  // Week view: row -> day -> events, so each row only ever shows its own person's (or bed's) events.
  const eventsByRowAndDay = useMemo(() => {
    const map = new Map<string, Map<string, CalendarEvent[]>>();
    for (const row of calendarRows) map.set(row, new Map());
    for (const e of visibleEvents) {
      const key = rowKeyOf(e, rowMode);
      const byDay = key ? map.get(key) : undefined;
      if (!byDay) continue;
      byDay.set(e.event_date, [...(byDay.get(e.event_date) ?? []), e]);
    }
    return map;
  }, [visibleEvents, calendarRows, rowMode]);

  // Daily utilisation per bed: booked minutes on each shown day, from every event whatever the status
  // filter (a bed is taken whether the test is planned, running, done or failed).
  const bedMinutes = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const bed of TEST_BEDS) {
      const byDay = new Map<string, number>();
      for (const day of days) {
        const iso = localIsoDay(day);
        byDay.set(iso, bedMinutesOnDay(events, bed, iso));
      }
      map.set(bed, byDay);
    }
    return map;
  }, [events, days]);

  const todayIso = localIsoDay(today);
  const monthIndex = cursor.getMonth();
  const completedCount = visibleEvents.filter((e) => e.status === "Completed").length;
  const completedPct = visibleEvents.length ? Math.round((completedCount / visibleEvents.length) * 100) : 0;

  const goToday = () => setCursor(new Date(today.getFullYear(), today.getMonth(), today.getDate()));
  const goPrev = () => setCursor(mode === "week" ? new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 7) : new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1));
  const goNext = () => setCursor(mode === "week" ? new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 7) : new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1));

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    try {
      await deleteCalendarEvent(deleting.id);
      setDeleting(null);
      load();
    } catch {
      setError("Could not delete the event. Please try again.");
      setIsDeleting(false);
    }
  };

  if (isLoading && events.length === 0) return <CalendarSkeleton />;

  const rangeTitle =
    mode === "week"
      ? `Week of ${dayLabel(days[0])} – ${dayLabel(days[6])}`
      : `${MONTH_NAMES[monthIndex]} ${cursor.getFullYear()}`;

  return (
    <div className="tw-reset flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Testing"
        eyebrowIcon={CalendarDays}
        title="Testing Calendar"
        subtitle={canManage ? "Pump-testing events · you can add, edit and delete these" : "Pump-testing events · view-only (the testing team and admins maintain this calendar)"}
        actions={
          canCreate && (
            <Button type="button" onClick={() => setCreatingOn(todayIso)}>
              <Plus />
              New Event
            </Button>
          )
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
        {/* ---- Range, navigation and filters ---- */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex items-center gap-1">
              <Button type="button" variant="outline" size="icon" className="size-8 bg-card" onClick={goPrev} aria-label={mode === "week" ? "Previous week" : "Previous month"}>
                <ChevronLeft />
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8 bg-card" onClick={goToday}>
                Today
              </Button>
              <Button type="button" variant="outline" size="icon" className="size-8 bg-card" onClick={goNext} aria-label={mode === "week" ? "Next week" : "Next month"}>
                <ChevronRight />
              </Button>
            </div>
            <div className="min-w-0">
              <h2 className="m-0 text-lg font-bold text-text-h">{rangeTitle}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="rounded-full border-transparent font-medium text-muted-foreground">
                  <strong className="font-bold text-text-h tabular-nums">{visibleEvents.length}</strong> event{visibleEvents.length === 1 ? "" : "s"}
                </Badge>
                {visibleEvents.length > 0 && (
                  <Badge className={cn("rounded-full border-transparent font-semibold", doneChipClass(completedPct))}>
                    <strong className="font-bold tabular-nums">{completedPct}%</strong> done
                  </Badge>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              value={statusFilter}
              onValueChange={(v) => v && setStatusFilter(v as "All" | CalendarEvent["status"])}
              className={cn(SEGMENTED, "flex-wrap")}
              aria-label="Status"
            >
              {(["All", ...CALENDAR_EVENT_STATUSES] as const).map((st) => (
                <ToggleGroupItem key={st} value={st} className={cn(SEGMENT, "gap-1.5")}>
                  {st !== "All" && <span className={cn("size-2 rounded-full", STATUS_STYLE[st].dot)} aria-hidden="true" />}
                  {st}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {mode === "week" && (
              <ToggleGroup type="single" value={rowMode} onValueChange={(v) => v && setRowMode(v as RowMode)} className={SEGMENTED} aria-label="Rows">
                <ToggleGroupItem value="person" className={SEGMENT}>
                  By person
                </ToggleGroupItem>
                <ToggleGroupItem value="bed" className={SEGMENT}>
                  By test bed
                </ToggleGroupItem>
              </ToggleGroup>
            )}
            <ToggleGroup type="single" value={mode} onValueChange={(v) => v && setMode(v as "week" | "month")} className={SEGMENTED} aria-label="View">
              <ToggleGroupItem value="week" className={SEGMENT}>
                Week
              </ToggleGroupItem>
              <ToggleGroupItem value="month" className={SEGMENT}>
                Month
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>

        {mode === "week" ? (
          <div className={cn("overflow-x-auto border-t border-border transition-opacity", isLoading && "opacity-60")}>
            <div className="grid min-w-[1000px] grid-cols-[160px_repeat(7,minmax(0,1fr))]">
              <div className="sticky left-0 z-10 border-b border-border bg-secondary px-4 py-3 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {rowMode === "person" ? "Person" : "Test bed"}
              </div>
              {days.map((day) => {
                const iso = localIsoDay(day);
                const isToday = iso === todayIso;
                return (
                  <div key={iso} className={cn("flex items-center justify-center gap-2 border-b border-l border-border px-3 py-2.5", isToday ? "bg-accent-soft" : "bg-secondary")}>
                    <span className={cn("text-[11px] font-semibold tracking-wide uppercase", isToday ? "text-accent" : "text-muted-foreground")}>
                      {day.toLocaleDateString("en-GB", { weekday: "short" })}
                    </span>
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full text-xs font-bold tabular-nums",
                        isToday ? "bg-accent text-white" : "text-text-h"
                      )}
                    >
                      {day.getDate()}
                    </span>
                    <span className={cn("text-[11px]", isToday ? "text-accent" : "text-muted-foreground")}>{MONTH_NAMES[day.getMonth()].slice(0, 3)}</span>
                  </div>
                );
              })}

              {calendarRows.map((person) => {
                const personEvents = eventsByRowAndDay.get(person);
                // A test over several days counts once.
                const weekCount = new Set(days.flatMap((d) => (personEvents?.get(localIsoDay(d)) ?? []).map((e) => e.id))).size;
                const isBedRow = rowMode === "bed";
                // "Add" on a bed's row books the new test on that bed.
                const addBed = isBedRow && person !== NO_BED ? person : undefined;
                return (
                  <Fragment key={person}>
                    <div className="sticky left-0 z-10 flex items-start gap-2.5 border-b border-border bg-card px-4 py-3.5">
                      <span
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center text-xs font-bold",
                          isBedRow ? "rounded-lg bg-secondary text-text-h" : "rounded-full bg-accent-soft text-accent"
                        )}
                        aria-hidden="true"
                      >
                        {isBedRow ? (person === NO_BED ? "–" : bedShort(person)) : person.charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-text-h">{person}</span>
                        <span className="block text-xs text-muted-foreground">
                          {person === NO_BED ? `${weekCount} older event${weekCount === 1 ? "" : "s"}` : `${weekCount} this ${mode}`}
                        </span>
                      </span>
                    </div>
                    {days.map((day) => {
                      const iso = localIsoDay(day);
                      const cellEvents = personEvents?.get(iso) ?? [];
                      const isToday = iso === todayIso;
                      return (
                        <div
                          key={`${person}-${iso}`}
                          className={cn("group/cell flex min-h-[116px] flex-col gap-2 border-b border-l border-border p-2", isToday ? "bg-accent-soft/40" : "bg-card")}
                        >
                          {cellEvents.map((e) => {
                            const st = STATUS_STYLE[e.status];
                            const StatusIcon = st.icon;
                            return (
                              <div
                                key={e.id}
                                className={cn(
                                  "relative rounded-lg border border-l-[3px] border-border bg-card shadow-[0_1px_2px_rgba(10,22,40,0.06)] transition-shadow hover:shadow-md",
                                  st.edge
                                )}
                              >
                                <button type="button" onClick={() => setEditing(e)} className="block w-full cursor-pointer border-0 bg-transparent px-2.5 py-2 pr-8 text-left">
                                  <div className="truncate text-[13px] leading-tight font-semibold text-text-h" title={e.title}>
                                    {e.title}
                                  </div>
                                  <div className="mt-0.5 truncate text-xs text-muted-foreground">{e.ec_quotation_no ? e.ec_quotation_no : e.model ? e.model : "Event"}</div>
                                  {formatTimeRange(e) && (
                                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                                      <Clock className="size-3" aria-hidden="true" />
                                      {formatTimeRange(e)}
                                    </div>
                                  )}
                                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase", st.bg, st.text)}>
                                      <StatusIcon className="size-3" aria-hidden="true" />
                                      {statusLabel(e)}
                                    </span>
                                    {e.event_type !== "Test" && (
                                      <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{e.event_type}</span>
                                    )}
                                    {/* The other grouping, so a card always says both who and where. */}
                                    {isBedRow
                                      ? e.responsible_person && (
                                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{e.responsible_person}</span>
                                        )
                                      : e.test_bed && (
                                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{e.test_bed}</span>
                                        )}
                                  </div>
                                  {e.status === "Failed" && e.failure_reason && (
                                    <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-neg-strong" title={e.failure_reason}>
                                      {e.failure_reason}
                                    </div>
                                  )}
                                </button>
                                {canManage && (
                                  <button
                                    type="button"
                                    onClick={() => setEditing(e)}
                                    className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md border border-border bg-card text-muted-foreground opacity-70 transition hover:border-accent hover:text-accent hover:opacity-100"
                                    title="Edit"
                                    aria-label={`Edit ${e.title}`}
                                  >
                                    <Pencil className="size-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => {
                                setCreatingBed(addBed);
                                setCreatingOn(iso);
                              }}
                              className={cn(
                                "flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-transparent text-[11px] font-medium text-text-faint transition hover:border-accent hover:bg-accent-soft/50 hover:text-accent",
                                cellEvents.length === 0 ? "min-h-[56px] flex-1" : "py-1 opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100"
                              )}
                            >
                              <Plus className="size-3" aria-hidden="true" />
                              Add
                            </button>
                          )}
                          {!canCreate && cellEvents.length === 0 && <div className="min-h-[56px] flex-1 rounded-lg border border-dashed border-border/70" />}
                        </div>
                      );
                    })}
                  </Fragment>
                );
              })}

              {/* ---- Daily bed utilisation: booked time on each bed, against an 8-hour working day ---- */}
              <div className="sticky left-0 z-10 flex items-center border-b border-border bg-secondary px-4 py-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Bed utilisation
              </div>
              <div className="col-span-7 flex items-center border-b border-l border-border bg-secondary px-3 py-2 text-[11px] text-muted-foreground">
                Booked time on each bed, as a % of a {BED_HOURS_PER_DAY}-hour working day. Every test counts, whatever its status.
              </div>
              {TEST_BEDS.map((bed, bedIndex) => {
                const byDay = bedMinutes.get(bed);
                const weekMinutes = days.reduce((n, d) => n + (byDay?.get(localIsoDay(d)) ?? 0), 0);
                const lastBed = bedIndex === TEST_BEDS.length - 1;
                return (
                  <Fragment key={`util-${bed}`}>
                    <div className={cn("sticky left-0 z-10 flex items-center gap-2.5 bg-card px-4 py-2.5", !lastBed && "border-b border-border")}>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-xs font-bold text-text-h" aria-hidden="true">
                        {bedShort(bed)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-text-h">{bed}</span>
                        <span className="block text-xs text-muted-foreground">{weekMinutes ? `${formatDuration(weekMinutes)} this week` : "Free all week"}</span>
                      </span>
                    </div>
                    {days.map((day) => {
                      const iso = localIsoDay(day);
                      const minutes = byDay?.get(iso) ?? 0;
                      const pct = utilisationPct(minutes);
                      const tone = utilTone(pct);
                      return (
                        <div
                          key={`util-${bed}-${iso}`}
                          className={cn("flex flex-col justify-center gap-1.5 border-l border-border px-3 py-2.5", !lastBed && "border-b", iso === todayIso ? "bg-accent-soft/40" : "bg-card")}
                          title={`${bed} · ${dayLabel(day)}: ${minutes ? `${formatDuration(minutes)} booked (${pct}% of ${BED_HOURS_PER_DAY} h)` : "free"}`}
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={cn("text-sm font-bold tabular-nums", minutes ? tone.text : "text-text-faint")}>{minutes ? `${pct}%` : "Free"}</span>
                            {minutes > 0 && <span className="truncate text-[11px] text-muted-foreground tabular-nums">{formatDuration(minutes)}</span>}
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                            <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${Math.min(pct, 100)}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </Fragment>
                );
              })}
            </div>
          </div>
        ) : (
          <div className={cn("border-t border-border p-4 transition-opacity", isLoading && "opacity-60")}>
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
              {WEEKDAYS.map((d) => (
                <div key={d} className="bg-secondary px-2 py-2 text-center text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {d}
                </div>
              ))}

              {days.map((day) => {
                const iso = localIsoDay(day);
                const inMonth = day.getMonth() === monthIndex;
                const isToday = iso === todayIso;
                const dayEvents = eventsByDay.get(iso) ?? [];
                return (
                  <div key={iso} className={cn("group relative flex min-h-[112px] flex-col gap-1 p-1.5", inMonth ? "bg-card" : "bg-secondary/60", isToday && "bg-accent-soft/40")}>
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          "inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                          isToday ? "bg-accent text-white" : inMonth ? "text-text-h" : "text-text-faint"
                        )}
                      >
                        {day.getDate()}
                      </span>
                      {canCreate && inMonth && (
                        <button
                          type="button"
                          onClick={() => setCreatingOn(iso)}
                          className="hidden size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground group-hover:flex hover:bg-accent-soft hover:text-accent focus-visible:flex"
                          title="Add an event on this day"
                          aria-label={`Add an event on ${iso}`}
                        >
                          <Plus className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      {dayEvents.map((e) => {
                        const st = STATUS_STYLE[e.status];
                        return (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => setEditing(e)}
                            className={cn(
                              "flex min-w-0 cursor-pointer items-center gap-1 truncate rounded-md border-0 border-l-2 px-1.5 py-0.5 text-left text-[11px] font-semibold text-text-h transition hover:brightness-95",
                              st.edge,
                              st.bg
                            )}
                            title={`${e.title}${formatTimeRange(e) ? ` · ${formatTimeRange(e)}` : ""}${e.model ? ` · ${e.model}` : ""} · ${statusLabel(e)}${e.status === "Failed" && e.failure_reason ? ` · Reason: ${e.failure_reason}` : ""}`}
                          >
                            {e.status === "Failed" && <CircleX className="size-3 shrink-0 text-neg-strong" aria-hidden="true" />}
                            {/* The bed's start time, when the booking starts on the event's Date. */}
                            {e.start_time && bookingOf(e).start_date === e.event_date && (
                              <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{e.start_time}</span>
                            )}
                            <span className="truncate">{e.title}</span>
                          </button>
                        );
                      })}
                    </div>
                    {(() => {
                      // Each bed in use that day, with its utilisation.
                      const used = TEST_BEDS.map((bed) => ({ bed, minutes: bedMinutes.get(bed)?.get(iso) ?? 0 })).filter((b) => b.minutes > 0);
                      if (!used.length) return null;
                      return (
                        <div className="mt-auto flex flex-wrap gap-1 pt-1">
                          {used.map(({ bed, minutes }) => {
                            const pct = utilisationPct(minutes);
                            return (
                              <span
                                key={bed}
                                className={cn("rounded px-1 py-px text-[10px] font-semibold tabular-nums", pct >= 75 ? "bg-pos-soft text-pos-strong" : "bg-warn-soft text-warn")}
                                title={`${bed}: ${formatDuration(minutes)} booked (${pct}% of ${BED_HOURS_PER_DAY} h)`}
                              >
                                {bedShort(bed)} {pct}%
                              </span>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {(editing || creatingOn) && (
        <CalendarEventModal
          event={editing}
          defaultDate={creatingOn ?? undefined}
          defaultBed={creatingBed}
          canManage={editing ? canManage : canCreate}
          onClose={() => {
            setEditing(null);
            setCreatingOn(null);
            setCreatingBed(undefined);
          }}
          onSaved={() => {
            setEditing(null);
            setCreatingOn(null);
            setCreatingBed(undefined);
            load();
          }}
          onRequestDelete={(e) => {
            setEditing(null);
            setDeleting(e);
          }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="Delete event"
          message={`Delete "${deleting.title}" on ${deleting.event_date}? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          isConfirming={isDeleting}
          onConfirm={handleDelete}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
};

export default CalendarPage;

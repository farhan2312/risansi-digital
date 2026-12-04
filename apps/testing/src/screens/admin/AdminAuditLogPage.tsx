"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowRight, CalendarRange, Download, KeyRound, LayoutDashboard, LogIn, ScrollText, ShieldAlert, ShieldCheck, Users, Zap, type LucideIcon } from "lucide-react";
import { auditExportUrl, getAuditSummary } from "@/services/adminService";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { SEGMENT, SEGMENTED } from "@/components/filters/segmented";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { cn } from "@/lib/utils";
import { presetLabel, presetValue, type DateRangeValue, type PresetKey } from "@/lib/dateRangePresets";
import AuditOverviewTab from "./audit/AuditOverviewTab";
import { ActivityTab, SessionsTab, UsageTab } from "./audit/AuditTables";
import type { AuditRange, AuditSummary } from "@/types/testing";

type Tab = "overview" | "usage" | "activity" | "sessions" | "access";

const TABS: { value: Tab; label: string; icon: LucideIcon }[] = [
  { value: "overview", label: "Overview", icon: LayoutDashboard },
  { value: "usage", label: "Usage by User", icon: Users },
  { value: "activity", label: "Activity", icon: Zap },
  { value: "sessions", label: "Logins & Sessions", icon: KeyRound },
  { value: "access", label: "Access Changes", icon: ShieldCheck },
];

const AUDIT_PRESETS: Exclude<PresetKey, "custom">[] = ["today", "week", "month", "7d", "30d", "all"];

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

const StatTile = ({ label, value, icon: Icon, tint, alert }: { label: string; value: number | undefined; icon: LucideIcon; tint: string; alert?: boolean }) => (
  <Card className={cn("flex-row items-center gap-3.5 p-4", CARD_SHADOW)}>
    <span
      className="flex size-10 shrink-0 items-center justify-center rounded-lg"
      style={{ background: `color-mix(in oklab, ${tint} 14%, transparent)`, color: tint }}
      aria-hidden="true"
    >
      <Icon className="size-5" />
    </span>
    <div className="min-w-0">
      <div className={cn("text-2xl leading-tight font-bold tabular-nums", alert ? "text-neg" : "text-text-h")}>{value ?? "–"}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  </Card>
);

const AdminAuditLogPage = () => {
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [dateRange, setDateRange] = useState<DateRangeValue>(() => presetValue("30d"));

  useEffect(() => {
    getAuditSummary()
      .then(setSummary)
      .catch(() => setSummary(null));
  }, []);

  // Stable identity per (from, to) so each tab's fetch effect only re-runs on a real change.
  const range: AuditRange = useMemo(
    () => ({ from: dateRange.from || undefined, to: dateRange.to || undefined }),
    [dateRange.from, dateRange.to]
  );
  const exportHref = auditExportUrl(range);

  const rangeText =
    dateRange.preset === "all" || (!dateRange.from && !dateRange.to)
      ? "all time"
      : `${dateRange.from || "the beginning"} → ${dateRange.to || "today"}`;

  return (
    <div className="tw-reset flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Admin"
        eyebrowIcon={ScrollText}
        title="Audit Log"
        subtitle="Full activity trail · who signed in, when, and everything they did"
        actions={
          <Button asChild>
            <a href={exportHref} download title={`Download ${rangeText} as PDF`}>
              <Download />
              Generate report
            </a>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Logins · last 24h" value={summary?.logins_24h} icon={LogIn} tint="var(--accent)" />
        <StatTile label="Failed sign-ins · last 24h" value={summary?.failed_24h} icon={ShieldAlert} tint="var(--neg)" alert={!!summary && summary.failed_24h > 0} />
        <StatTile label="Active users · last 24h" value={summary?.active_users_24h} icon={Users} tint="var(--pos)" />
        <StatTile label="Actions · last 24h" value={summary?.actions_24h} icon={Activity} tint="var(--info)" />
      </div>

      {/* ---- Sections, and the one date filter that scopes all of them ---- */}
      <Card className={cn("gap-0 overflow-hidden py-0", CARD_SHADOW)}>
        <div className="flex flex-wrap gap-1 overflow-x-auto border-b border-border px-3" role="tablist" aria-label="Audit Log sections">
          {TABS.map((t) => {
            const active = tab === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.value)}
                className={cn(
                  "-mb-px flex cursor-pointer items-center gap-2 border-0 border-b-2 bg-transparent px-3.5 py-3 text-sm font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  active ? "border-accent text-accent" : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                <t.icon className="size-4" aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 bg-secondary/40 px-4 py-3">
          <ToggleGroup
            type="single"
            value={dateRange.preset === "custom" ? "" : dateRange.preset}
            onValueChange={(v) => v && setDateRange(presetValue(v as Exclude<PresetKey, "custom">))}
            className={cn(SEGMENTED, "flex-wrap bg-card/70")}
            aria-label="Date range"
          >
            {AUDIT_PRESETS.map((key) => (
              <ToggleGroupItem key={key} value={key} className={SEGMENT}>
                {presetLabel(key)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex items-center gap-2">
            <CalendarRange className="size-4 text-muted-foreground" aria-hidden="true" />
            <Input
              type="date"
              value={dateRange.from}
              max={dateRange.to || undefined}
              onChange={(e) => setDateRange({ ...dateRange, preset: "custom", from: e.target.value })}
              aria-label="From date"
              className="h-8 w-[150px] bg-card text-sm"
            />
            <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <Input
              type="date"
              value={dateRange.to}
              min={dateRange.from || undefined}
              onChange={(e) => setDateRange({ ...dateRange, preset: "custom", to: e.target.value })}
              aria-label="To date"
              className="h-8 w-[150px] bg-card text-sm"
            />
          </div>
          <span className="ml-auto text-xs text-muted-foreground">Showing {rangeText} · times in IST</span>
        </div>
      </Card>

      {tab === "overview" && <AuditOverviewTab range={range} />}
      {tab === "usage" && <UsageTab range={range} />}
      {tab === "activity" && <ActivityTab key="activity" range={range} />}
      {tab === "sessions" && <SessionsTab range={range} />}
      {tab === "access" && <ActivityTab key="access" range={range} entity="user" />}
    </div>
  );
};

export default AdminAuditLogPage;

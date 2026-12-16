import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { seesAdminPages } from "@/lib/roles";
import { getAuditReport } from "@/lib/audit";
import { getAuditOverview } from "@/lib/audit-overview";
import { buildAuditReportPdf } from "@/lib/audit-report-pdf";
import { parseQuery } from "@/lib/pagination";
import { roleLabel } from "@/lib/roles";
import { getUnreadAnalytics } from "@/lib/unread-analytics";
import { buildUnreadReportPdf } from "@/lib/unread-report-pdf";
import { getOverdueAnalytics } from "@/lib/overdue-analytics";
import { parseOverdueFilter } from "@/lib/overdue-analytics-shared";
import { buildOverdueReportPdf, buildOverdueWorkbook } from "@/lib/overdue-report";
import {
  UNREAD_AGE_FILTERS,
  filterUnread,
  parseUnreadFilters,
} from "@/lib/unread-analytics-shared";
import {
  AUDIT_CATEGORY_BY_TAB,
  AUDIT_RANGES,
  AUDIT_TABS,
  auditWindow,
  DEFAULT_AUDIT_TAB,
  parseAuditDate,
} from "@/lib/audit-range";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function day(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The period in words, as the person picked it. */
function describePeriod(range: string, from: string | null, to: string | null): string {
  if (from && to) {
    const [lo, hi] = from > to ? [to, from] : [from, to];
    return lo === hi ? day(lo) : `${day(lo)} – ${day(hi)}`;
  }
  if (from) return `From ${day(from)}`;
  if (to) return `Up to ${day(to)}`;
  const preset = AUDIT_RANGES.find((r) => r.key === range);
  if (!preset || range === "all") return "All time";
  return preset.key === "today" ? "Today" : `Last ${preset.label}`;
}

/**
 * The audit log as a PDF, for exactly what the screen is filtered to: the same
 * tab, period and search. Admin only, like the page itself.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not signed in", { status: 401 });
  if (!seesAdminPages(user.role)) return new NextResponse("Not authorized", { status: 403 });

  const p = req.nextUrl.searchParams;
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  // Escalations & Overdue: as it stands now, the list filtered as on screen;
  // the changes and delays logged over the period picked.
  if (p.get("tab") === "overdue") {
    const range = p.get("range") ?? "7d";
    const from = parseAuditDate(p.get("from") ?? undefined);
    const to = parseAuditDate(p.get("to") ?? undefined);
    const data = await getOverdueAnalytics(auditWindow(range, from, to));
    const f = parseOverdueFilter((k) => p.get(k));
    const meta = { period: describePeriod(range, from, to), generatedBy: `${user.full_name} (${user.email})` };
    if (p.get("format") === "xlsx") {
      const buffer = await buildOverdueWorkbook(data, f, meta).xlsx.writeBuffer();
      return new NextResponse(buffer as ArrayBuffer, {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="escalations-overdue-${stamp}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const bytes = await buildOverdueReportPdf(data, f, meta);
    return new NextResponse(bytes as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="escalations-overdue-${stamp}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Unread messages: everyone's backlog as it stands, filtered as on screen.
  if (p.get("tab") === "unread") {
    const f = parseUnreadFilters({ dept: p.get("dept"), age: p.get("age"), q: p.get("q") });
    const data = await getUnreadAnalytics();
    const rows = filterUnread(data.rows, f, new Date(data.generatedAt).getTime());
    const bytes = await buildUnreadReportPdf(rows, {
      department: f.dept ? roleLabel(f.dept) : "All departments",
      age: UNREAD_AGE_FILTERS.find((a) => a.key === f.age)?.label ?? "Everyone",
      search: p.get("q")?.trim() || null,
      generatedBy: `${user.full_name} (${user.email})`,
      generatedAt: data.generatedAt,
    });
    return new NextResponse(bytes as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="unread-messages-report-${stamp}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Overview, like Usage by User, summarises every event in the period.
  const requested = p.get("tab") ?? DEFAULT_AUDIT_TAB;
  const tab = requested === "overview" ? "by_user" : requested;
  const range = p.get("range") ?? "7d";
  const from = parseAuditDate(p.get("from") ?? undefined);
  const to = parseAuditDate(p.get("to") ?? undefined);
  const search = parseQuery(p.get("q") ?? undefined);

  // The by-user tab is a summary over every event, so its report covers all
  // of them; the event tabs narrow to their own category.
  const category = tab === "by_user" ? null : (AUDIT_CATEGORY_BY_TAB[tab] ?? null);
  const scope =
    tab === "by_user"
      ? "All events"
      : (AUDIT_TABS.find((t) => t.key === tab)?.label ?? "All events");

  const period = auditWindow(range, from, to);
  // The all-events report (from Overview or Usage by User) carries the
  // Overview's analysis too; it covers the whole period, search or not.
  const [report, overview] = await Promise.all([
    getAuditReport({ category, window: period, search }),
    tab === "by_user" ? getAuditOverview(period) : null,
  ]);
  const bytes = await buildAuditReportPdf(report, {
    period: describePeriod(range, from, to),
    scope,
    search: search || null,
    generatedBy: `${user.full_name} (${user.email})`,
    // Order columns only where orders are the subject: the activity tab, and
    // the all-events report taken from Usage by User.
    showSubject: tab === "activity" || tab === "by_user",
    overview: overview && {
      data: overview,
      note: search ? "The whole period, every event — the search is not applied here" : "The whole period, every event",
    },
  });

  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="audit-log-report-${stamp}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

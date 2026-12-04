import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { mayOpenPage } from "@/lib/view-pages";
import { canSeeClient, canViewDepartment } from "@/lib/roles";
import { listItemsForSection, listItemsForSectionPage, parseQueueSort } from "@/lib/orders";
import { parseQuery } from "@/lib/pagination";
import { describeOrderListFilter, parseDeptFilter, scopeToRep } from "@/lib/order-list-filter";
import { ASSEMBLY_CONTEXT_FIELDS, PLANNING_CONTEXT_FIELDS } from "@/lib/order-schema";
import { alignmentLine, alignmentRestrict, otherStageKeys, pickAlignment, pickStageStatuses, pumpViewRestrict } from "@/lib/assembly";
import { DRAWING_FILTER_KEYS, ecDrawingLine, ecDrawingRestrict, parseDrawingFilter } from "@/lib/drawing-filter";
import { buildAssemblyReportPdf, buildReportPdf } from "@/lib/dept-report-pdf";
import { buildPlanningReportXlsx } from "@/lib/planning-report-xlsx";
import { assemblyPumpSheet, assemblySpareSheet, pumpSheetReport } from "@/lib/assembly-report-sheet";
import { shortageEcs, shortageReport, shortageSheet } from "@/lib/shortage-report";
import { buildWeekPlan } from "@/lib/week-plan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TABLE = "order_assembly_dispatch" as const;

/**
 * Assembly & Packing's report — every SO the queue's filter, search and sort
 * select, not just the page on screen; Spare or Pump, as the page's switch.
 * A PDF to open (?download=1 saves it); ?format=xlsx the Excel, ?format=json
 * the same sheet for the pop-up's Excel view.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  const url = new URL(request.url);
  // Assembly's report or Packing's (the page it is opened from), the other page's filters dropped as on it.
  const stage: "assembly" | "packing" = url.searchParams.get("stage") === "assembly" ? "assembly" : "packing";
  const drop = otherStageKeys(stage, [DRAWING_FILTER_KEYS.gad, DRAWING_FILTER_KEYS.part]);
  const get = (key: string) => (drop.includes(key) ? undefined : (url.searchParams.get(key) ?? undefined));
  if (!canViewDepartment(user.role, TABLE) || !mayOpenPage(user, `/risansi/departments/${stage}`)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  // Spare or Pump, as the page has it: each its own report, as Planning's.
  const kind: "spare" | "pump" = stage === "assembly" || /pump/i.test(get("type") ?? "") ? "pump" : "spare";
  const filter = scopeToRep(
    { ...parseDeptFilter(get, "assembly", { stage }), types: kind === "pump" ? ["Pump", "ROLB"] : ["Spare"] },
    user
  );
  const search = parseQuery(get("q"));
  const queue = await listItemsForSectionPage(
    TABLE,
    ASSEMBLY_CONTEXT_FIELDS.map((f) => ({ column: f.column, type: f.type, from: f.from ?? ("orders" as const) })),
    {
      page: 1,
      search,
      noClientSearch: !canSeeClient(user.role),
      filter,
      sort: parseQueueSort(get("sort")),
      all: true,
      // The Pump view's SOs, at the assembly and packing statuses picked.
      extraRestrict:
        kind === "pump"
          ? `${pumpViewRestrict(pickStageStatuses(get, "assembly"), pickStageStatuses(get, "packing"), stage)} AND ${alignmentRestrict(pickAlignment(get))} AND ${ecDrawingRestrict(parseDrawingFilter(get))}`
          : undefined,
    }
  );
  const filterLine = [describeOrderListFilter(filter), kind === "pump" && alignmentLine(pickAlignment(get)), kind === "pump" && ecDrawingLine(parseDrawingFilter(get)), search && `Search: ${search}`]
    .filter(Boolean)
    .join("  ·  ");
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  // Planning's Shortage report over this page's ECs: the parts each is short
  // of, read off Planning's rows for them.
  // The Week plan pop-up: what is planned day by day over these SOs (JSON).
  if (get("report") === "weekplan") {
    const plans = ["assembly", "alignment", "packing"] as const;
    const plan = plans.find((k) => k === get("plan")) ?? plans[0];
    return NextResponse.json(buildWeekPlan(plan, queue.rows as unknown as Record<string, unknown>[], kind === "pump"), {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (get("report") === "shortage") {
    const ecIds = new Set(queue.rows.map((r) => String(r.id)));
    const planning = await listItemsForSection(
      "order_planning",
      PLANNING_CONTEXT_FIELDS.map((f) => ({ column: f.column, type: f.type, from: f.from ?? ("orders" as const) })),
      [...new Set(queue.rows.map((r) => String(r.order_id)))]
    );
    const ecs = shortageEcs(planning.filter((r) => ecIds.has(String(r.id))));
    const fmt = get("format");
    if (fmt === "xlsx" || fmt === "json") {
      const sheet = shortageSheet(ecs, filterLine, kind);
      if (fmt === "json") return NextResponse.json(sheet, { headers: { "Cache-Control": "no-store" } });
      const xlsx = await buildPlanningReportXlsx(sheet);
      return new NextResponse(xlsx as unknown as ArrayBuffer, {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${kind}-shortage-report-${stamp}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const pdf = await buildReportPdf(shortageReport(ecs, filterLine, kind));
    return new NextResponse(pdf as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="${kind}-shortage-report-${stamp}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const format = get("format");
  if (format === "xlsx" || format === "json") {
    // Pump: Assembly's report or Packing's, each its own columns.
    const sheet = kind === "pump" ? assemblyPumpSheet(queue.rows, filterLine, stage) : assemblySpareSheet(queue.rows, filterLine);
    if (format === "json") return NextResponse.json(sheet, { headers: { "Cache-Control": "no-store" } });
    const xlsx = await buildPlanningReportXlsx(sheet);
    return new NextResponse(xlsx as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kind}-${stage}-report-${stamp}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  // Pump: the stage's sheet laid out a line per SO; Spare: its packing lines.
  const bytes =
    kind === "pump"
      ? await buildReportPdf(pumpSheetReport(assemblyPumpSheet(queue.rows, filterLine, stage)))
      : await buildAssemblyReportPdf(queue.rows, filterLine, `Spare ${stage} report`);
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="${kind}-${stage}-report-${stamp}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

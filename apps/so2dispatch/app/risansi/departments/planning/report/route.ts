import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { mayOpenPage } from "@/lib/view-pages";
import { canSeeClient, canViewDepartment } from "@/lib/roles";
import { listItemsForSectionPage, listReadyLotHistories, parseQueueSort } from "@/lib/orders";
import { parseQuery } from "@/lib/pagination";
import { describeOrderListFilter, parseDeptFilter, scopeToRep } from "@/lib/order-list-filter";
import { PLANNING_CONTEXT_FIELDS } from "@/lib/order-schema";
import { buildPlanningReportPdf } from "@/lib/planning-report-pdf";
import { buildPlanningReportXlsx } from "@/lib/planning-report-xlsx";
import { pumpSheet, spareSheet } from "@/lib/planning-report-sheet";
import { listPumpSummaries } from "@/lib/pump-summary";
import { alignmentLine, alignmentRestrict, pickAlignment } from "@/lib/assembly";
import { boiItemLine, boiItemRestrict, parsePurchaseFilter } from "@/lib/purchase-filter";
import { ecDrawingLine, ecDrawingRestrict, parseDrawingFilter } from "@/lib/drawing-filter";
import { buildReportPdf } from "@/lib/dept-report-pdf";
import { shortageEcs, shortageReport, shortageSheet } from "@/lib/shortage-report";
import { buildWeekPlan } from "@/lib/week-plan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TABLE = "order_planning" as const;

/**
 * Planning's report — every SO the queue's filter, search and sort select,
 * not just the page on screen; Spare or Pump, as the page's switch. A PDF to
 * open (?download=1 saves it); ?format=xlsx the Excel, ?format=json the same
 * sheet for the pop-up's Excel view.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  if (!canViewDepartment(user.role, TABLE) || !mayOpenPage(user, "/risansi/departments/planning")) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key) ?? undefined;
  // Spare or Pump, as the page has it: each its own report.
  const kind: "spare" | "pump" = /pump/i.test(get("type") ?? "") ? "pump" : "spare";
  const filter = scopeToRep(
    { ...parseDeptFilter(get, "planning"), types: kind === "pump" ? ["Pump", "ROLB"] : ["Spare"] },
    user
  );
  const search = parseQuery(get("q"));

  const queue = await listItemsForSectionPage(
    TABLE,
    PLANNING_CONTEXT_FIELDS.map((f) => ({
      column: f.column,
      type: f.type,
      from: f.from ?? ("orders" as const),
    })),
    {
      page: 1,
      search,
      noClientSearch: !canSeeClient(user.role),
      filter,
      sort: parseQueueSort(get("sort")),
      all: true,
      // Pump: the base plate, wooden box, bought-out items and drawings asked for.
      extraRestrict: kind === "pump" ? `${alignmentRestrict(pickAlignment(get))} AND ${boiItemRestrict(parsePurchaseFilter(get))} AND ${ecDrawingRestrict(parseDrawingFilter(get))}` : undefined,
    }
  );

  const filterLine = [describeOrderListFilter(filter), kind === "pump" && alignmentLine(pickAlignment(get)), kind === "pump" && boiItemLine(parsePurchaseFilter(get)), kind === "pump" && ecDrawingLine(parseDrawingFilter(get)), search && `Search: ${search}`]
    .filter(Boolean)
    .join("  ·  ");
  // The Shortage report, Pump or Spare: the parts each EC of these SOs is short of.
  // The Week plan pop-up: what is planned day by day over these SOs (JSON).
  if (get("report") === "weekplan") {
    const plans = ["readiness"] as const;
    const plan = plans.find((k) => k === get("plan")) ?? plans[0];
    return NextResponse.json(buildWeekPlan(plan, queue.rows as unknown as Record<string, unknown>[], kind === "pump"), {
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (get("report") === "shortage") {
    const ecs = shortageEcs(queue.rows as unknown as Record<string, unknown>[]);
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const fmt = get("format");
    if (fmt === "xlsx" || fmt === "json") {
      const sheet = shortageSheet(ecs, filterLine, kind);
      if (fmt === "json") return NextResponse.json(sheet, { headers: { "Cache-Control": "no-store" } });
      const xlsx = await buildPlanningReportXlsx(sheet);
      return new NextResponse(xlsx as unknown as ArrayBuffer, {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${kind}-shortage-report-${day}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const pdf = await buildReportPdf(shortageReport(ecs, filterLine, kind));
    return new NextResponse(pdf as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="${kind}-shortage-report-${day}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }
  // How each SO's readiness date moved, for the Date moved column.
  const histories = await listReadyLotHistories([...new Set(queue.rows.map((r) => String(r.order_id)))]);
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const format = get("format");
  if (format === "xlsx" || format === "json") {
    const orderIds = [...new Set(queue.rows.map((r) => String(r.order_id)))];
    const sheet =
      kind === "pump"
        ? pumpSheet(queue.rows, filterLine, histories, await listPumpSummaries(orderIds))
        : spareSheet(queue.rows, filterLine, histories);
    if (format === "json") return NextResponse.json(sheet, { headers: { "Cache-Control": "no-store" } });
    const xlsx = await buildPlanningReportXlsx(sheet);
    return new NextResponse(xlsx as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${kind}-planning-report-${stamp}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const bytes = await buildPlanningReportPdf(queue.rows, filterLine, histories, kind);

  const download = get("download") === "1";
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${kind}-planning-report-${stamp}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

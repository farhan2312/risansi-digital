import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { canSeeDispatchPlan } from "@/lib/roles";
import { mayOpenPage } from "@/lib/view-pages";
import { buildReportPdf } from "@/lib/dept-report-pdf";
import { buildPlanningReportXlsx } from "@/lib/planning-report-xlsx";
import { sheetReport } from "@/lib/sheet-report";
import { describeDispatchPlanFilter, dispatchPlanSheet, selectDispatchPlan } from "@/lib/dispatch-plan-report";
import { buildWeekPlan } from "@/lib/week-plan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The Dispatch Plan's report — every SO the page's search, filters and sort
 * select, Pump or Spare as its toggle, every column. A PDF to open (A3
 * landscape; ?download=1 saves it); ?format=xlsx the Excel, ?format=json the
 * same sheet for the pop-up's Excel view.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  if (!canSeeDispatchPlan(user.role) || !mayOpenPage(user, "/risansi/dispatch-plan")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key) ?? undefined;
  const { spare, q, now, filter, rows } = await selectDispatchPlan(get);
  // The Week plan pop-up: the SOs on their To Be Dispatch Dates, day by day (JSON).
  if (get("report") === "weekplan") {
    return NextResponse.json(buildWeekPlan("dispatch", rows as unknown as Record<string, unknown>[], !spare), {
      headers: { "Cache-Control": "no-store" },
    });
  }
  const sheet = dispatchPlanSheet(rows, spare, describeDispatchPlanFilter(filter, q, spare), now);
  const name = `${spare ? "spare" : "pump"}-dispatch-plan-${now}`;

  const format = get("format");
  if (format === "json") return NextResponse.json(sheet, { headers: { "Cache-Control": "no-store" } });
  if (format === "xlsx") {
    const xlsx = await buildPlanningReportXlsx(sheet);
    return new NextResponse(xlsx as unknown as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const bytes = await buildReportPdf(sheetReport(sheet, { empty: `No ${spare ? "spare" : "pump"} SO on the plan here.`, size: "A3" }));
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="${name}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

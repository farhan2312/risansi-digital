import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { canSeeAmendmentReport } from "@/lib/amendments-shared";
import { buildReportPdf } from "@/lib/dept-report-pdf";
import { buildPlanningReportXlsx } from "@/lib/planning-report-xlsx";
import { sheetReport } from "@/lib/sheet-report";
import {
  amendmentsSheet,
  describeAmendmentFilter,
  parseAmendmentFilter,
  selectAmendments,
  selectVersionRequests,
  versionsSheet,
} from "@/lib/amendments-report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The EC Amendments page's report — the requests (or, ?view=versions, the SO
 * versions and who asked) its filter selects. A PDF to open (A3 landscape;
 * ?download=1 saves it); ?format=xlsx the Excel, ?format=json the same sheet
 * for the pop-up's Excel view.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  if (!canSeeAmendmentReport(user.role)) return new NextResponse("Forbidden", { status: 403 });
  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key) ?? undefined;
  const f = parseAmendmentFilter(get);
  const so = f.orderId
    ? (await query<{ so_no: string | null; sl_no: number }>(`SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`, [f.orderId])).rows[0]
    : undefined;
  const filterLine = describeAmendmentFilter(f, so ? so.so_no || `#${so.sl_no}` : null);
  const versions = f.view === "versions";
  const sheet = versions
    ? versionsSheet(await selectVersionRequests(f), filterLine, user.role)
    : amendmentsSheet(await selectAmendments(f), filterLine, user.role);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const name = `${versions ? "so-versions" : "ec-amendments"}-${today}`;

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
  const bytes = await buildReportPdf(
    sheetReport(sheet, { empty: versions ? "No SO version made here." : "No EC amendment asked here.", size: "A3" })
  );
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="${name}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

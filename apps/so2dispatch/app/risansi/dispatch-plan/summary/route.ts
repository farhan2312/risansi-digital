import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { canSeeDispatchPlan } from "@/lib/roles";
import { getDispatchSummary } from "@/lib/dispatch-summary";
import { buildDispatchSummaryPdf } from "@/lib/dispatch-summary-pdf";
import { parseSummaryPeriod } from "@/lib/dispatch-summary-shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The month-wise Pump & Spare dispatch summary for ?from=YYYY-MM&to=YYYY-MM
 * (this financial year unless given): ?format=json for the Dispatch Plan's
 * pop-up, else the PDF (?download=1 saves it).
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  if (!canSeeDispatchPlan(user.role)) return new NextResponse("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key);
  const { from, to } = parseSummaryPeriod(get);
  const data = await getDispatchSummary(from, to);
  if (get("format") === "json") return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });

  const bytes = await buildDispatchSummaryPdf(data, { generatedBy: `${user.full_name} (${user.email})` });
  return new NextResponse(bytes as unknown as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${get("download") === "1" ? "attachment" : "inline"}; filename="dispatch-summary-${from}-to-${to}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

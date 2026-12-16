import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { canSeeDispatchPlan, canSeeDispatchSummaryValues } from "@/lib/roles";
import { getDispatchSummary } from "@/lib/dispatch-summary";
import { buildDispatchSummaryPdf } from "@/lib/dispatch-summary-pdf";
import { parseSummaryPeriod, withoutValues } from "@/lib/dispatch-summary-shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The month-wise Pump & Spare dispatch summary for ?from=YYYY-MM&to=YYYY-MM
 * (this financial year unless given): ?format=json for the pop-up, else the
 * PDF (?download=1 saves it). Quantities only — the Dispatch Plan's — unless
 * ?view=full, the Dashboard's, with rupee values and client names.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not authorized", { status: 401 });
  const url = new URL(request.url);
  const get = (key: string) => url.searchParams.get(key);
  const full = get("view") === "full";
  if (!(full ? canSeeDispatchSummaryValues(user.role) : canSeeDispatchPlan(user.role))) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const { from, to } = parseSummaryPeriod(get);
  const all = await getDispatchSummary(from, to);
  const data = full ? all : withoutValues(all);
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

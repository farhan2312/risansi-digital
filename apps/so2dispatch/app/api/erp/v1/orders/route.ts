import type { NextRequest } from "next/server";
import { getErpOrder, getErpOrdersForDay } from "@/lib/erp-api";
import { erpAuth, erpError, erpJson } from "@/lib/erp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ERP API: an SO as the Order details pop-up has it, with its payment terms
 * and ECs — one by ?so_no=… or ?ec_no=…, or a day's by ?created_on=YYYY-MM-DD
 * or ?updated_on=YYYY-MM-DD (&page=2…). A key from Admin → API key.
 */
export async function GET(req: NextRequest) {
  const auth = await erpAuth(req);
  if (!auth.ok) return auth.response;
  try {
    const p = req.nextUrl.searchParams;
    const created = p.get("created_on");
    const updated = p.get("updated_on");
    const ways = [p.get("so_no"), p.get("ec_no"), created, updated].filter((v) => v != null && v.trim() !== "").length;
    if (ways > 1) return erpError(400, "Give only one of so_no, ec_no, created_on, updated_on.");
    if (created?.trim() || updated?.trim()) {
      const r = await getErpOrdersForDay({ kind: created?.trim() ? "created" : "updated", day: (created?.trim() ? created : updated) ?? "", page: p.get("page") });
      return r.ok ? erpJson(r.body) : erpError(r.status, r.error);
    }
    const r = await getErpOrder({ soNo: p.get("so_no"), ecNo: p.get("ec_no") });
    return r.ok ? erpJson(r.body) : erpError(r.status, r.error);
  } catch (e) {
    console.error("ERP API orders", e);
    return erpError(500, "Something went wrong reading the SOs. Try again; if it persists, tell the portal team.");
  }
}

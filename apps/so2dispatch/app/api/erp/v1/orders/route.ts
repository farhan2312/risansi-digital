import type { NextRequest } from "next/server";
import { getErpOrder } from "@/lib/erp-api";
import { erpAuth, erpError, erpJson } from "@/lib/erp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ERP API: one SO, as the Order details pop-up has it, with its payment
 * terms and ECs. ?so_no=… or ?ec_no=…; a key from Admin → ERP API.
 */
export async function GET(req: NextRequest) {
  const auth = await erpAuth(req);
  if (!auth.ok) return auth.response;
  try {
    const p = req.nextUrl.searchParams;
    const r = await getErpOrder({ soNo: p.get("so_no"), ecNo: p.get("ec_no") });
    return r.ok ? erpJson(r.body) : erpError(r.status, r.error);
  } catch (e) {
    console.error("ERP API orders", e);
    return erpError(500, "Something went wrong reading the SO. Try again; if it persists, tell the portal team.");
  }
}

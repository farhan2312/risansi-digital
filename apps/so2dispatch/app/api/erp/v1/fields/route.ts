import type { NextRequest } from "next/server";
import { ERP_API_VERSION, ERP_BOI_FIELDS, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS } from "@/lib/erp-fields";
import { erpAuth, erpJson } from "@/lib/erp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ERP API: every field the orders endpoint gives — its name, label, type and allowed values. */
export async function GET(req: NextRequest) {
  const auth = await erpAuth(req);
  if (!auth.ok) return auth.response;
  return erpJson({ api_version: ERP_API_VERSION, order: ERP_SO_FIELDS, payment_terms: ERP_TERM_FIELDS, ecs: ERP_EC_FIELDS, boi_items: ERP_BOI_FIELDS });
}

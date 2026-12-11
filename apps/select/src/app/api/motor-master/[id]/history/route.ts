import { error, json } from "@/lib/api";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { loadMotorPriceHistory } from "@/lib/motor-price-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A motor's price lists, oldest first (Motor Master → History). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireMasterAccess(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return error("Invalid row id", 400);
  return json(await loadMotorPriceHistory(id));
}

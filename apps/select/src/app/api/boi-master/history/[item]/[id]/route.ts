import { error, json } from "@/lib/api";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { loadBoiPriceHistory } from "@/lib/boi-price-history";
import { isBoiPriceItem } from "@/lib/boi-prices";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A BOI row's price lists, oldest first (BOI Master → History). */
export async function GET(req: Request, { params }: { params: Promise<{ item: string; id: string }> }) {
  try {
    await requireMasterAccess(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  const { item, id } = await params;
  if (!isBoiPriceItem(item)) return error(`Unknown BOI price item "${item}"`, 400);
  if (!UUID_RE.test(id)) return error("Invalid row id", 400);
  return json(await loadBoiPriceHistory(item, id));
}

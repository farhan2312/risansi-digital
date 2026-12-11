import { error, json } from "@/lib/api";
import { AuthError, requireMasterAccess } from "@/lib/auth";
import { isGearboxTable, loadGearboxPriceHistory } from "@/lib/gearbox-price-history";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A gearbox row's price lists, oldest first (Gearbox Master → History). */
export async function GET(req: Request, { params }: { params: Promise<{ table: string; id: string }> }) {
  try {
    await requireMasterAccess(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  const { table, id } = await params;
  if (!isGearboxTable(table)) return error(`Unknown gearbox table "${table}"`, 400);
  if (!UUID_RE.test(id)) return error("Invalid row id", 400);
  return json(await loadGearboxPriceHistory(table, id));
}

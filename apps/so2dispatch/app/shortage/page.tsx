import { getCurrentUser } from "@/lib/session";
import { canEditShortage, canSeeShortage } from "@/lib/shortage/access";
import { loadShortageData } from "@/lib/shortage/data";
import { ShortageApp } from "@/components/shortage/shortage-app";

export const dynamic = "force-dynamic";
// Reading the BOM master (~85,000 rows) on upload takes a few seconds.
export const maxDuration = 120;

export default async function ShortagePage() {
  const user = await getCurrentUser();
  if (!user || !canSeeShortage(user.role)) return null;
  const data = await loadShortageData();
  return <ShortageApp data={data} canEdit={canEditShortage(user.role)} userName={user.full_name} />;
}

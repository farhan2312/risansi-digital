import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { canEditShortage, canSeeShortage } from "@/lib/shortage/access";
import { loadShortageData } from "@/lib/shortage/data";
import { ShortageApp } from "@/components/shortage/shortage-app";

export const dynamic = "force-dynamic";
// Reading the BOM master (~85,000 rows) on upload takes a few seconds.
export const maxDuration = 120;

export default async function ShortagePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.must_change_password) redirect("/set-password");
  if (!canSeeShortage(user.role)) {
    return (
      <div className="denied">
        <p className="lead">Shortage planning is for Admin, Planning, Central Visibility, 360° View, Purchase and Assembly.</p>
        <p className="sub">Your role does not open it.</p>
        <Link className="btn" href="/risansi/dashboard">
          Back to SO2Dispatch
        </Link>
      </div>
    );
  }
  const data = await loadShortageData();
  return <ShortageApp data={data} canEdit={canEditShortage(user.role)} userName={user.full_name} />;
}

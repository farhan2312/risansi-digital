import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { seesAdminPages } from "@/lib/roles";
import { listTestOrders } from "@/lib/test-orders";
import { PageHeading } from "@/components/risansi/page-heading";
import { TestOrdersView } from "@/components/risansi/test-orders-view";

export const metadata: Metadata = {
  title: "Test Orders | Risansi",
};

export const dynamic = "force-dynamic";

/**
 * The test orders 360° View accounts made (lib/test-orders), and which are
 * due for delete. Admin deletes them; 360° View reads the list.
 */
export default async function TestOrdersPage() {
  const user = await getCurrentUser();
  if (!user || !seesAdminPages(user.role)) redirect("/risansi/dashboard");
  const rows = await listTestOrders();
  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<FlaskConical />}
        title="Test Orders"
        description="SOs a 360° View account made to try the portal out: no one is told, no department sees them, and each is due for delete 12 hours after it was made."
      />
      <TestOrdersView rows={rows} now={new Date().toISOString()} canDelete={user.role === "admin"} />
    </div>
  );
}

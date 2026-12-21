import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Webhook } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { seesAdminPages } from "@/lib/roles";
import { getWebhookOverview, type WebhookEventStatus } from "@/lib/webhook";
import type { WebhookTarget } from "@/lib/webhook-fields";
import { PageHeading } from "@/components/risansi/page-heading";
import { WebhooksView } from "@/components/risansi/webhooks-view";

export const metadata: Metadata = {
  title: "Webhooks | Risansi",
};

export const dynamic = "force-dynamic";

const STATUSES: WebhookEventStatus[] = ["pending", "sending", "delivered", "failed", "superseded"];

/** The order webhook: its two receivers (Test, Live) with their switches, and every event with its deliveries. Admin changes it; 360° View reads. */
export default async function WebhooksPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; so?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || !seesAdminPages(user.role)) redirect("/risansi/dashboard");

  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as WebhookEventStatus) ? (sp.status as WebhookEventStatus) : null;
  const soNo = (sp.so ?? "").slice(0, 100);
  const target: WebhookTarget | null = sp.to === "test" || sp.to === "live" ? sp.to : null;
  const overview = await getWebhookOverview({ status, soNo, target });

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<Webhook />}
        title="Webhooks"
        description="Sends each SO to another system when it is made or its order details change, as a signed POST with the SO's full snapshot."
      />
      {overview ? (
        <WebhooksView overview={overview} readOnly={user.role !== "admin"} filter={{ status, soNo, target }} />
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          The webhook&apos;s tables are not in the database yet (migrations 0055_webhook_outbox and 0061_webhook_two_receivers).
        </div>
      )}
    </div>
  );
}

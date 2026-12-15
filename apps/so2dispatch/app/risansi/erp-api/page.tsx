import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Plug } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { seesAdminPages } from "@/lib/roles";
import { listApiKeys } from "@/lib/api-keys";
import { ERP_API_VERSION, ERP_BOI_FIELDS, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS } from "@/lib/erp-fields";
import { PageHeading } from "@/components/risansi/page-heading";
import { ErpApiView } from "@/components/risansi/erp-api-view";

export const metadata: Metadata = {
  title: "ERP API | Risansi",
};

export const dynamic = "force-dynamic";

/** The portal's address the ERP calls (the docs show it, whichever address this page is opened on). */
const ERP_BASE_URL = "https://so2dispatch.risansi.com";

/** The ERP API: its keys (made and revoked here) and how to use it. Admin only. */
export default async function ErpApiPage() {
  const user = await getCurrentUser();
  if (!user || !seesAdminPages(user.role)) redirect("/risansi/dashboard");

  const keys = await listApiKeys();
  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading icon={<Plug />} title="ERP API" description="Read-only access for the ERP to each SO and its ECs, as the Order details pop-up has them." />
      <ErpApiView
        keys={keys}
        readOnly={user.role !== "admin"}
        baseUrl={ERP_BASE_URL}
        version={ERP_API_VERSION}
        fields={{ order: ERP_SO_FIELDS, payment_terms: ERP_TERM_FIELDS, ecs: ERP_EC_FIELDS, boi_items: ERP_BOI_FIELDS }}
      />
    </div>
  );
}

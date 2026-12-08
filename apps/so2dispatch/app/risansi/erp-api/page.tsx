import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { Plug } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { listApiKeys } from "@/lib/api-keys";
import { ERP_API_VERSION, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS } from "@/lib/erp-fields";
import { PageHeading } from "@/components/risansi/page-heading";
import { ErpApiView } from "@/components/risansi/erp-api-view";

export const metadata: Metadata = {
  title: "ERP API | Risansi",
};

export const dynamic = "force-dynamic";

/** The ERP API: its keys (made and revoked here) and how to use it. Admin only. */
export default async function ErpApiPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/risansi/dashboard");

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const baseUrl = host ? `${proto}://${host}` : "";

  const keys = await listApiKeys();
  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading icon={<Plug />} title="ERP API" description="Read-only access for the ERP to each SO and its ECs, as the Order details pop-up has them." />
      <ErpApiView
        keys={keys}
        baseUrl={baseUrl}
        version={ERP_API_VERSION}
        fields={{ order: ERP_SO_FIELDS, payment_terms: ERP_TERM_FIELDS, ecs: ERP_EC_FIELDS }}
      />
    </div>
  );
}

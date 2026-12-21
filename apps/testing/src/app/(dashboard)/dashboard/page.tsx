import { redirect } from "next/navigation";

import { toQueryString } from "@/lib/queryString";
import OverviewPage from "@/screens/overview/OverviewPage";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The Dashboard. It used to live at /overview, while /dashboard was the requisitions list (later Testing Summary), so a link from
 * before the rename that carries filters (/dashboard?status=Pending, ?category=..., ?ec=...) means
 * All Requisitions: those are sent on there. The Dashboard itself takes no query parameters. */
export default async function DashboardRoute({ searchParams }: { searchParams: SearchParams }) {
  const qs = toQueryString(await searchParams);
  if (qs) redirect(`/requisitions?${qs}`);
  return <OverviewPage />;
}

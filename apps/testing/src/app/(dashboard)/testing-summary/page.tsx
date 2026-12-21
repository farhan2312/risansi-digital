import { redirect } from "next/navigation";

import { toQueryString } from "@/lib/queryString";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The requisitions list was called Testing Summary and lived here; it is All Requisitions at
 * /requisitions now. Old links and bookmarks (with their filters) are sent on there. */
export default async function TestingSummaryRoute({ searchParams }: { searchParams: SearchParams }) {
  const qs = toQueryString(await searchParams);
  redirect(`/requisitions${qs ? `?${qs}` : ""}`);
}

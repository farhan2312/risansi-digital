"use client";

import { UrlSearchInput, UrlTabs } from "./url-table";

/** The kinds of notification, as the feed labels them. */
const KINDS: { value: string; label: string }[] = [
  { value: "all", label: "All" },
  { value: "drawing", label: "Drawing notifications" },
  { value: "dept_update", label: "Update" },
  { value: "target_date", label: "Target date" },
  { value: "payment_terms", label: "Payment" },
  { value: "dept_complete", label: "Completed" },
  { value: "delay", label: "Delay" },
  { value: "ld_due", label: "LD date" },
  { value: "boi_status", label: "BOI" },
  { value: "mention", label: "Tagged" },
  { value: "amendment", label: "Amendment" },
  { value: "bug_status", label: "Bug report" },
];

/** Search the feed (SO, EC, client, department or words), and pick a kind. */
export function NotificationSearch({ client, kinds }: { client: boolean; /** The kinds the reader has: only those get a chip. */ kinds: string[] }) {
  return (
    <div className="mb-4 flex flex-col gap-3">
      <UrlSearchInput
        paramKey="q"
        placeholder={`Search SO, EC${client ? ", client" : ""}, department or words…`}
        className="sm:max-w-md"
      />
      {(kinds.length > 1 || kinds.includes("drawing")) && <UrlTabs paramKey="ntype" options={KINDS.filter((k) => k.value === "all" || kinds.includes(k.value))} fallback="all" />}
    </div>
  );
}

/** Search the escalations: SO, EC, client. */
export function EscalationSearch({ client }: { client: boolean }) {
  return <UrlSearchInput paramKey="eq" placeholder={`Search SO, EC${client ? " or client" : ""}…`} className="mb-3 sm:max-w-md" />;
}


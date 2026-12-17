import Link from "next/link";
import { redirect } from "next/navigation";
import { FilePen } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { canSeeClient, roleLabel } from "@/lib/roles";
import { AMENDMENT_STATUSES, REQUEST_SIDES, amendmentLabel, canSeeAmendmentReport, requesterLabel } from "@/lib/amendments-shared";
import { describeAmendmentFilter, parseAmendmentFilter, requestStatus, selectAmendmentsMade, selectRequests, when } from "@/lib/amendments-report";
import { PageHeading } from "@/components/risansi/page-heading";
import { ReportDialogButton } from "@/components/risansi/report-dialog";
import { OpenChatButton } from "@/components/risansi/open-chat-button";

export const dynamic = "force-dynamic";

const STATUS_CLS: Record<string, string> = {
  Open: "bg-amber-100 text-amber-800",
  Done: "bg-emerald-100 text-emerald-800",
  Rejected: "bg-rose-100 text-rose-800",
};

/**
 * Amendments, on two tabs: the requests asked in SO chats (who, which
 * department, what, and what became of it), and the SO amendments made with
 * who asked for each. Central, Order Making and Planning.
 */
export default async function AmendmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSeeAmendmentReport(user.role)) redirect("/risansi/dashboard");

  const params = await searchParams;
  const f = parseAmendmentFilter((k) => params[k]);
  const so = f.orderId
    ? (await query<{ so_no: string | null; sl_no: number }>(`SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`, [f.orderId])).rows[0]
    : undefined;
  const soLabel = so ? so.so_no || `#${so.sl_no}` : null;
  const client = canSeeClient(user.role);
  const made = f.view === "amendments";
  const [requests, amendments] = await Promise.all([
    made ? Promise.resolve({ rows: [], all: [] }) : selectRequests(f),
    made ? selectAmendmentsMade(f) : Promise.resolve([]),
  ]);

  const qs = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
    for (const [k, v] of Object.entries(extra)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const reportQuery = qs({}).replace(/^\?/, "");
  // The cards count the list before a status card picks from it.
  const count = (s: string) => requests.all.filter((a) => a.status === s).length;
  const sides = made ? ["client", ...REQUEST_SIDES] : [...REQUEST_SIDES];
  const input = "h-9 rounded-lg border border-input-border bg-surface px-2.5 text-sm text-foreground focus:border-primary focus:outline-none";

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<FilePen />}
        title="Amendments"
        description="Amendments asked of Order Making and Planning in SO chats — who asked, from which department, and whether it was done — and the SO amendments made, with who asked for each."
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-card-border bg-surface p-0.5">
          {(
            [
              ["requests", "Requests"],
              ["amendments", "Amendments"],
            ] as const
          ).map(([v, label]) => (
            <Link
              key={v}
              href={`/risansi/amendments${qs({ view: v === "requests" ? null : v, status: null, dept: null })}`}
              className={`h-8 rounded-md px-3 text-xs font-semibold leading-8 transition-colors ${
                f.view === v ? (v === "requests" ? "bg-fuchsia-600 text-white" : "bg-primary text-primary-foreground") : "text-muted hover:text-foreground"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
        {soLabel && (
          <span className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            SO {soLabel}
            <Link href={`/risansi/amendments${qs({ order: null })}`} className="font-normal underline">
              all SOs
            </Link>
          </span>
        )}
        <div className="ml-auto">
          <ReportDialogButton title={made ? "Amendments made report" : "Amendment requests report"} href={`/risansi/amendments/report?${reportQuery}`} />
        </div>
      </div>

      {/* A plain GET form: the filter lives in the URL, as the report reads it. */}
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-card-border bg-surface p-3">
        {made && <input type="hidden" name="view" value="amendments" />}
        {f.orderId && <input type="hidden" name="order" value={f.orderId} />}
        <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
          From
          <input type="date" name="from" defaultValue={f.from ?? ""} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
          To
          <input type="date" name="to" defaultValue={f.to ?? ""} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
          Asked by
          <select name="dept" defaultValue={f.side} className={input}>
            <option value="">{made ? "Anyone" : "Every department"}</option>
            {sides.map((s) => (
              <option key={s} value={s}>
                {requesterLabel(s)}
              </option>
            ))}
          </select>
        </label>
        {!made && (
          <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
            Status
            <select name="status" defaultValue={f.status} className={input}>
              <option value="">Any</option>
              {AMENDMENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-[11px] font-medium text-muted">
          Search
          <input type="search" name="q" defaultValue={f.search ?? ""} placeholder={made ? "SO, reason, made by…" : "SO, EC, request, name…"} className={input} />
        </label>
        <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover">
          Apply
        </button>
        <Link
          href={`/risansi/amendments${made ? "?view=amendments" : ""}`}
          className="inline-flex h-9 items-center rounded-lg border border-input-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-background"
        >
          Clear
        </Link>
      </form>

      <p className="mb-3 text-xs text-muted">{describeAmendmentFilter(f, soLabel)}</p>

      {!made ? (
        <>
          {/* Each card picks a status; clicked again (or Requests), it shows all. */}
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ["Requests", requests.all.length, "text-fuchsia-700", ""],
                ["Open", count("Open"), "text-amber-700", "Open"],
                ["Done", count("Done"), "text-emerald-700", "Done"],
                ["Rejected", count("Rejected"), "text-rose-700", "Rejected"],
              ] as const
            ).map(([label, n, cls, status]) => {
              const on = status === f.status;
              return (
                <Link
                  key={label}
                  href={`/risansi/amendments${qs({ status: on ? null : status || null })}`}
                  aria-current={on ? "true" : undefined}
                  title={on && status ? "Show all" : `Show ${label.toLowerCase()}`}
                  className={`rounded-xl border bg-surface px-4 py-3 transition-colors hover:border-primary/50 hover:bg-background ${
                    on ? "border-primary ring-2 ring-primary/30" : "border-card-border"
                  }`}
                >
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
                  <p className={`text-2xl font-bold ${cls}`}>{n}</p>
                </Link>
              );
            })}
          </div>
          <div className="overflow-x-auto rounded-xl border border-card-border bg-surface">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <thead className="bg-fuchsia-50 text-[11px] uppercase tracking-wide text-fuchsia-900 dark:bg-fuchsia-500/10 dark:text-fuchsia-200">
                <tr>
                  <th className="px-3 py-2">Asked on</th>
                  <th className="px-3 py-2">SO</th>
                  {client && <th className="px-3 py-2">Client</th>}
                  <th className="px-3 py-2">ECs</th>
                  <th className="px-3 py-2">Asked by</th>
                  <th className="px-3 py-2">Department</th>
                  <th className="px-3 py-2">Request</th>
                  <th className="px-3 py-2">Sent to</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Decided</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {requests.rows.length === 0 ? (
                  <tr>
                    <td colSpan={client ? 10 : 9} className="px-3 py-8 text-center text-sm text-muted">
                      No amendment asked here.
                    </td>
                  </tr>
                ) : (
                  requests.rows.map((a) => (
                    <tr key={a.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">{when(a.created_at)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Link href={`/risansi/orders/${a.order_id}`} className="font-semibold text-primary hover:underline">
                          {a.so_no || `#${a.sl_no}`}
                        </Link>
                        <OpenChatButton
                          orderId={a.order_id}
                          soLabel={a.so_no || `#${a.sl_no}`}
                          className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-fuchsia-700 hover:underline"
                        />
                      </td>
                      {client && <td className="px-3 py-2 text-xs">{a.client_name}</td>}
                      <td className="px-3 py-2">
                        {a.ec_nos.length ? (
                          <span className="flex flex-wrap gap-1">
                            {a.ec_nos.map((ec) => (
                              <span key={ec} className="rounded bg-fuchsia-50 px-1.5 py-0.5 text-[11px] font-medium text-fuchsia-900 ring-1 ring-inset ring-fuchsia-200">
                                {ec}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Whole SO</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        <span className="font-medium text-foreground">{a.requested_by_name}</span>
                        <span className="block text-muted">{roleLabel(a.requested_role)}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs font-medium">{requesterLabel(a.requested_side)}</td>
                      <td className="max-w-md whitespace-pre-wrap break-words px-3 py-2 text-xs">
                        {a.body}
                        {a.edited_at && <span className="ml-1 text-muted">(edited)</span>}
                      </td>
                      <td className="px-3 py-2 text-xs">{a.sent_to.map(requesterLabel).join(", ")}</td>
                      <td className="px-3 py-2">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLS[a.status] ?? ""}`}>{requestStatus(a)}</span>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {a.status !== "Open" && (
                          <>
                            <span className="font-medium">{a.status_by_name}</span>
                            <span className="block text-muted">{when(a.status_at)}</span>
                            {a.status_remark && <span className="mt-0.5 block whitespace-pre-wrap break-words">{a.status_remark}</span>}
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-card-border bg-surface">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-background text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Made on</th>
                <th className="px-3 py-2">SO</th>
                {client && <th className="px-3 py-2">Client</th>}
                <th className="px-3 py-2">Amendment</th>
                <th className="px-3 py-2">Asked by</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">Made by</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {amendments.length === 0 ? (
                <tr>
                  <td colSpan={client ? 7 : 6} className="px-3 py-8 text-center text-sm text-muted">
                    No amendment made here.
                  </td>
                </tr>
              ) : (
                amendments.map((v) => (
                  <tr key={`${v.order_id}-${v.version_no}`} className="align-top">
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">{when(v.created_at)}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Link href={`/risansi/orders/${v.order_id}/versions`} className="font-semibold text-primary hover:underline">
                        {v.so_no || `#${v.sl_no}`}
                      </Link>
                    </td>
                    {client && <td className="px-3 py-2 text-xs">{v.client_name}</td>}
                    <td className="whitespace-nowrap px-3 py-2 text-xs font-semibold">{amendmentLabel(v.version_no)}</td>
                    <td className="px-3 py-2">
                      {v.requested_by.length ? (
                        <span className="flex flex-wrap gap-1">
                          {v.requested_by.map((k) => (
                            <span key={k} className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                              {requesterLabel(k)}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-xs text-muted">Not recorded</span>
                      )}
                      {v.linked > 0 && (
                        <span className="mt-1 block text-[11px] text-muted">
                          {v.linked} request{v.linked === 1 ? "" : "s"} settled
                        </span>
                      )}
                    </td>
                    <td className="max-w-md whitespace-pre-wrap break-words px-3 py-2 text-xs">{v.reason}</td>
                    <td className="px-3 py-2 text-xs">{v.created_by_name}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

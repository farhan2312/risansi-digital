"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2, X } from "lucide-react";
import { deleteDueTestOrdersAction } from "@/app/risansi/test-orders/actions";
import { TEST_ORDER_HOURS, testDueAt } from "@/lib/test-orders-shared";
import type { TestOrderRow } from "@/lib/test-orders";

const IST: Intl.DateTimeFormatOptions = { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", IST);

/** "5h 20m" from minutes. */
function span(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

/**
 * Admin's Test Orders: every SO a 360° View account made to try the portal
 * out, how old it is, and — 12 hours on — Due for delete. Admin deletes all
 * those due at once; 360° View reads the list.
 */
export function TestOrdersView({ rows, now, canDelete }: { rows: TestOrderRow[]; now: string; canDelete: boolean }) {
  const at = new Date(now);
  const due = rows.filter((r) => testDueAt(r.created_at).getTime() <= at.getTime());
  const [confirming, setConfirming] = useState(false);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted">
          {rows.length} test {rows.length === 1 ? "order" : "orders"}
          {rows.length > 0 && (
            <>
              {" · "}
              <span className={due.length ? "font-semibold text-rose-700 dark:text-rose-300" : ""}>{due.length} due for delete</span>
            </>
          )}
          . Each is due {TEST_ORDER_HOURS} hours after it was made.
        </p>
        {canDelete && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={due.length === 0}
            className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Delete all due ({due.length})
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-card-border bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-card-border bg-background/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Sl. No.</th>
              <th className="px-3 py-2">SO No.</th>
              <th className="px-3 py-2">Client</th>
              <th className="px-3 py-2">Made by</th>
              <th className="px-3 py-2">Made on</th>
              <th className="px-3 py-2 text-right">ECs</th>
              <th className="px-3 py-2">Sent to PPC</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const left = (testDueAt(r.created_at).getTime() - at.getTime()) / 60000;
              return (
                <tr key={r.id} className="border-b border-card-border/60 last:border-b-0">
                  <td className="px-3 py-2.5 tabular-nums">{r.sl_no}</td>
                  <td className="px-3 py-2.5 font-medium">{r.so_no?.trim() || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2.5">
                    {r.client_name || <span className="text-muted">—</span>}
                    {r.order_type && <span className="block text-[11px] text-muted">{r.order_type}</span>}
                  </td>
                  <td className="px-3 py-2.5">{r.created_by || <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{when(r.created_at)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.ec_count}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{r.ppc_date ?? <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {left <= 0 ? (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">Due for delete</span>
                    ) : (
                      <span className="text-xs text-muted">Due in {span(left)}</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-sm text-muted">
                  No test orders.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {confirming && <ConfirmDelete count={due.length} onClose={() => setConfirming(false)} />}
    </div>
  );
}

function ConfirmDelete({ count, onClose }: { count: number; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    const res = await deleteDueTestOrdersAction(text);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onClose();
    router.refresh();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Delete test orders" className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl bg-background p-5 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-foreground">
            Delete {count} test {count === 1 ? "order" : "orders"}?
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm text-muted">
          Every test order made more than {TEST_ORDER_HOURS} hours ago goes, with its ECs and everything on them. This cannot be undone. Real SOs are not touched.
        </p>
        <label className="mt-4 block text-sm">
          <span className="mb-1 block font-medium text-foreground">Type DELETE to confirm</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && text.trim().toUpperCase() === "DELETE" && !busy && run()}
            autoFocus
            className="h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm text-foreground"
          />
        </label>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="inline-flex h-9 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground hover:bg-surface">
            Cancel
          </button>
          <button
            type="button"
            onClick={run}
            disabled={busy || text.trim().toUpperCase() !== "DELETE"}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

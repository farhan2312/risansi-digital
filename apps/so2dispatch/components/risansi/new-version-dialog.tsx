"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { createOrderVersionAction, openRequestsAction } from "@/app/risansi/orders/version-actions";
import { amendmentLabel, requesterLabel } from "@/lib/amendments-shared";
import type { OpenRequest } from "@/lib/amendments";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

/**
 * A Pump SO's next amendment — by Order Making PO, Central Visibility or
 * Admin: why, and who asked (the client, and / or the departments' Open
 * requests it settles). The SO as it stands is kept read-only with every
 * department's data, and the SO goes on as the next amendment.
 */
export function NewVersionDialog({
  orderId,
  soLabel,
  versionNo,
  onClose,
  onDone,
}: {
  orderId: string;
  soLabel: string;
  versionNo: number;
  onClose: () => void;
  /** After the amendment is made (the pop-up reloads). */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  // Who asked: the client, and / or the Open requests it settles.
  const [byClient, setByClient] = useState(false);
  const [requests, setRequests] = useState<OpenRequest[] | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = versionNo || 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  useEffect(() => {
    let live = true;
    openRequestsAction(orderId).then((r) => live && setRequests(r.ok ? r.requests : []));
    return () => {
      live = false;
    };
  }, [orderId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) {
      setError("Say why the amendment is made.");
      return;
    }
    if (!byClient && linked.length === 0) {
      setError("Pick who asked: the client, or the requests it settles.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await createOrderVersionAction(orderId, reason, byClient, linked);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onDone?.();
    onClose();
  }

  const so = soLabel;
  const chip = (on: boolean) =>
    `rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition-colors ${
      on ? "bg-primary text-primary-foreground ring-primary" : "bg-surface text-foreground ring-input-border hover:bg-background"
    }`;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`New amendment of ${so}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">New amendment of {so}</h2>
            <p className="text-xs text-muted">
              {amendmentLabel(now)} is kept read-only: the SO and every department&apos;s work as they are now. The SO becomes{" "}
              {amendmentLabel(now + 1)}, a copy of it, which you then edit as usual. Its SO Sent to Operation and SO Sent to PPC dates stay as
              they are. The departments on it are told.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-[13px] font-medium text-brand-label">
            Reason <span className="text-danger">*</span>
          </span>
          <textarea
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="e.g. Client revised PO: qty 4 to 6"
            className="w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
          />
        </label>
        <fieldset className="mt-3">
          <legend className="mb-1 block text-[13px] font-medium text-brand-label">
            Asked by <span className="text-danger">*</span>{" "}
            <span className="font-normal text-muted">(the client, and / or the requests it settles)</span>
          </legend>
          <button type="button" aria-pressed={byClient} onClick={() => setByClient((v) => !v)} className={chip(byClient)}>
            Client
          </button>
          <div className="mt-2">
            <p className="mb-1 text-[11px] font-medium text-muted">Open requests from the departments — ticked ones are marked Done in {amendmentLabel(now + 1)}</p>
            {requests === null ? (
              <p className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
              </p>
            ) : requests.length === 0 ? (
              <p className="text-xs text-muted">No open request on this SO.</p>
            ) : (
              <ul className="space-y-1.5">
                {requests.map((r) => {
                  const on = linked.includes(r.id);
                  return (
                    <li key={r.id}>
                      <label
                        className={`flex cursor-pointer gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                          on ? "border-primary bg-primary/5" : "border-card-border hover:bg-background"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setLinked((xs) => (on ? xs.filter((x) => x !== r.id) : [...xs, r.id]))}
                          className="mt-0.5 h-3.5 w-3.5 accent-primary"
                        />
                        <span className="min-w-0">
                          <span className="font-semibold text-foreground">{requesterLabel(r.requested_side)}</span>
                          <span className="text-muted"> · {r.requested_by_name} · {when(r.created_at)}</span>
                          {r.ec_nos.length > 0 && <span className="block text-muted">{r.ec_nos.join(", ")}</span>}
                          <span className="block whitespace-pre-wrap break-words text-foreground">{r.body}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </fieldset>
        {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-10 items-center rounded-lg border border-input-border px-4 text-sm font-medium text-foreground hover:bg-background"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Make {amendmentLabel(now + 1)}
          </button>
        </div>
      </form>
    </div>
  );
}

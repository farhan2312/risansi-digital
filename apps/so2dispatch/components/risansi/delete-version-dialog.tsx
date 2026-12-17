"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { requesterLabel, amendmentLabel } from "@/lib/amendments-shared";
import {
  deleteCurrentVersionAction,
  loadVersionDeletePreviewAction,
  type VersionDeletePreview,
} from "@/app/risansi/orders/version-actions";
import { CHOICE_DEPTS, CHOICE_LABEL } from "@/lib/version-dept-choice";
import { diffVersions } from "./order-version-view";

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/**
 * Delete a Pump SO's current version (Order Making PO, Central Visibility,
 * Admin): first everything it would undo — what changed in it, each
 * department's work since, their choices, the files — then why, and a tick
 * that the person understands. The SO goes back to the version before.
 */
export function DeleteVersionDialog({
  orderId,
  soLabel,
  onClose,
}: {
  orderId: string;
  soLabel: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<VersionDeletePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadVersionDeletePreviewAction(orderId).then((res) => {
      if (!live) return;
      if (res.ok) setPreview(res.preview);
      else setLoadError(res.error);
    });
    return () => {
      live = false;
    };
  }, [orderId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const data = preview?.data;
  const n = data?.currentNo ?? 0;
  const prev = n - 1;
  // What changed in the current version: each goes back to its v(n-1) value.
  const changes = data?.before ? diffVersions(data.before, data.snap, data.cancelled ?? [], n) : [];
  const soChanges = changes.filter((c) => c.where !== "Department work");
  const workChanges = changes.filter((c) => c.where === "Department work");
  const madeBy = data?.versions.find((v) => v.version_no === prev);
  const choices = data?.choices ?? [];
  const files = preview?.files;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    if (!reason.trim()) {
      setError("Say why the amendment is deleted.");
      return;
    }
    if (!sure) {
      setError("Tick that you understand what is undone.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await deleteCurrentVersionAction(orderId, n, reason);
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Delete the current amendment of ${soLabel}`}
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-surface text-left shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-card-border px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {data ? `Delete ${amendmentLabel(n)} of ${soLabel}` : `Delete amendment of ${soLabel}`}
            </h2>
            {data && (
              <p className="text-xs text-muted">
                The SO goes back to {amendmentLabel(prev)} exactly as it was saved
                {madeBy ? ` on ${when(madeBy.created_at)}${madeBy.created_by_name ? ` by ${madeBy.created_by_name}` : ""}` : ""}.
              </p>
            )}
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

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loadError && <p className="text-sm text-rose-600">{loadError}</p>}
          {!data && !loadError && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Reading what the delete would undo…
            </p>
          )}

          {data && (
            <>
              <div
                role="alert"
                className="mb-4 flex gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
              >
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="space-y-1">
                  <p className="font-semibold">Everything done on {amendmentLabel(n)} is undone, by every department.</p>
                  <p className="text-xs">
                    The SO, its ECs, payment terms and each department&apos;s work go back to how they stood in {amendmentLabel(prev)}. Work done
                    since {amendmentLabel(n)} was made — on any EC, changed or not — is lost from the SO. {amendmentLabel(n)} is kept on record, but cannot be
                    brought back from here.
                  </p>
                  {madeBy && (
                    <p className="text-xs">
                      {amendmentLabel(n)} was made {when(madeBy.created_at)}
                      {madeBy.created_by_name ? ` by ${madeBy.created_by_name}` : ""} — {madeBy.reason}{madeBy.requested_by?.length ? ` · asked by ${madeBy.requested_by.map(requesterLabel).join(", ")}` : ""}
                    </p>
                  )}
                </div>
              </div>

              <section className="mb-4">
                <h3 className="mb-1.5 text-sm font-semibold text-foreground">SO and EC changes made in {amendmentLabel(n)}</h3>
                {soChanges.length === 0 ? (
                  <p className="text-xs text-muted">None: the SO&apos;s details and ECs are as in {amendmentLabel(prev)}.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-card-border">
                    <table className="w-full text-xs">
                      <thead className="bg-background/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                        <tr>
                          <th className="px-2.5 py-1.5">Where</th>
                          <th className="px-2.5 py-1.5">What</th>
                          <th className="px-2.5 py-1.5">Now ({amendmentLabel(n)})</th>
                          <th className="px-2.5 py-1.5">Goes back to ({amendmentLabel(prev)})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-card-border">
                        {soChanges.map((c, i) => (
                          <tr key={i}>
                            <td className="whitespace-nowrap px-2.5 py-1.5 text-muted">{c.where}</td>
                            <td className="whitespace-nowrap px-2.5 py-1.5 font-medium text-foreground">{c.field}</td>
                            <td className="whitespace-pre-wrap px-2.5 py-1.5 text-muted line-through decoration-rose-400/60">
                              {c.field === "EC" && c.to === "Added" ? "Added in v" + n + " (deleted)" : c.to}
                            </td>
                            <td className="whitespace-pre-wrap px-2.5 py-1.5 font-medium text-foreground">
                              {c.field === "EC" && c.from === "Present" ? "Comes back" : c.field === "EC" && c.from === "—" ? "—" : c.from}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="mb-4">
                <h3 className="mb-1.5 text-sm font-semibold text-foreground">Department work since {amendmentLabel(n)} was made (undone)</h3>
                {workChanges.length === 0 ? (
                  <p className="text-xs text-muted">None recorded.</p>
                ) : (
                  <ul className="grid gap-1.5 sm:grid-cols-2">
                    {workChanges.map((c, i) => (
                      <li key={i} className="rounded-lg border border-card-border/70 px-3 py-1.5 text-xs">
                        <span className="font-semibold text-foreground">{c.field}</span>
                        <span className="ml-1.5 text-muted">{c.to}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {choices.length > 0 && (
                <section className="mb-4">
                  <h3 className="mb-1.5 text-sm font-semibold text-foreground">Department choices on {amendmentLabel(n)} (cleared)</h3>
                  <ul className="grid gap-1.5 sm:grid-cols-2">
                    {choices.map((c) => (
                      <li key={c.dept} className="rounded-lg border border-card-border/70 px-3 py-1.5 text-xs">
                        <span className="font-semibold text-foreground">{CHOICE_DEPTS[c.dept] ?? c.dept}</span>
                        <span className="ml-1.5 text-muted">
                          {CHOICE_LABEL[c.choice]}
                          {c.chosen_by_name ? ` · ${c.chosen_by_name}` : ""}
                          {c.choice === "flush" && c.flushed_ecs.length > 0
                            ? ` · work cleared on ${c.flushed_ecs.map((e) => e || "EC").join(", ")} comes back`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {files && (files.filesLost > 0 || files.docsNotBack > 0) && (
                <section className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <p className="font-semibold">Files</p>
                  {files.filesLost > 0 && <p>{files.filesLost} file(s) uploaded in {amendmentLabel(n)} are deleted with it.</p>}
                  {files.docsNotBack > 0 && (
                    <p>
                      {files.docsNotBack} QC document(s) deleted in {amendmentLabel(n)} cannot come back: amendments do not keep the files.
                    </p>
                  )}
                </section>
              )}

              <p className="mb-4 text-xs text-muted">
                Chat, notifications and history logs stay as they are. {amendmentLabel(prev)} becomes the current amendment again; the departments on
                the SO are told.
              </p>

              <label className="block text-sm">
                <span className="mb-1 block text-[13px] font-medium text-brand-label">
                  Reason <span className="text-danger">*</span>
                </span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  placeholder="e.g. Amendment made by mistake"
                  className="w-full rounded-[10px] border border-input-border bg-surface px-3 py-2 text-[14px] text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
                />
              </label>
              <label className="mt-3 flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span>
                  I understand {amendmentLabel(n)} and everything done on it is undone, and the SO goes back to {amendmentLabel(prev)}.
                </span>
              </label>
            </>
          )}
          {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-card-border px-5 py-3">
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
            disabled={saving || !data || !reason.trim() || !sure}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {data ? `Delete ${amendmentLabel(n)} and go back to ${amendmentLabel(prev)}` : "Delete amendment"}
          </button>
        </div>
      </form>
    </div>
  );
}

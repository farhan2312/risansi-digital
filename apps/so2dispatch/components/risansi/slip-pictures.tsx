"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Ban, Image as ImageIcon, Loader2, Plus, Trash2, Undo2, X } from "lucide-react";
import { addSlipPicturesAction, removeSlipPictureAction, setSlipPictureNotNeededAction } from "@/app/risansi/orders/picture-actions";

export type PictureLink = { id: string; link: string };

/**
 * The order's pictures on one packing slip: its SharePoint links, each opening
 * directly. Assembly & Packing adds and removes them here; Dispatch and the
 * Orders page see them as they stand. A slip without pictures can be marked
 * "Not needed": it is then not counted in Packing's "Slip without picture".
 */
export function SlipPictures({
  slipId,
  label,
  links,
  notNeeded = false,
  canEdit,
}: {
  slipId: string;
  /** What the pop-up says it is for: the SO and the slip. */
  label: string;
  links?: PictureLink[] | null;
  /** Assembly & Packing said this slip needs no picture. */
  notNeeded?: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = links ?? [];
  const marked = notNeeded && list.length === 0;

  async function setNotNeeded(value: boolean) {
    if (value && !window.confirm(`Picture not needed${label ? ` for ${label}` : ""}?\nThe slip will not count in "Slip without picture".`)) return;
    setBusy(true);
    setError(null);
    const res = await setSlipPictureNotNeededAction(slipId, value);
    setBusy(false);
    if (!res.ok) setError(res.error);
    else router.refresh();
  }

  return (
    <span className="flex flex-col items-start gap-1">
      {list.map((l, i) => (
        <a
          key={l.id}
          href={l.link}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={l.link}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-primary/30 bg-primary/5 px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
        >
          <ImageIcon className="h-3.5 w-3.5 shrink-0" />
          Picture {i + 1}
        </a>
      ))}
      {marked && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600 dark:border-white/15 dark:bg-white/5 dark:text-slate-300">
          <Ban className="h-3.5 w-3.5 shrink-0" />
          Not needed
          {canEdit && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNotNeeded(false);
              }}
              disabled={busy}
              aria-label="Picture needed after all"
              title="Picture needed after all"
              className="-mr-0.5 rounded p-0.5 text-muted transition-colors hover:bg-background hover:text-foreground disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />}
            </button>
          )}
        </span>
      )}
      {canEdit ? (
        !marked && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-input-border px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
            >
              <Plus className="h-3.5 w-3.5" />
              {list.length ? "Add / remove" : "Add link"}
            </button>
            {list.length === 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setNotNeeded(true);
                }}
                disabled={busy}
                title="This slip needs no picture: it will not count in Slip without picture"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-input-border px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                Not needed
              </button>
            )}
          </>
        )
      ) : (
        list.length === 0 && !marked && <span className="text-muted-foreground">—</span>
      )}
      {error && <span className="max-w-[12rem] whitespace-normal text-[11px] text-danger">{error}</span>}
      {open && <PicturesDialog slipId={slipId} label={label} links={list} onClose={() => setOpen(false)} />}
    </span>
  );
}

/**
 * Several slips' pictures, read-only: what Dispatch and the Orders page show.
 * Each set is named by its slip once more than one slip has pictures (or none needed).
 */
export function SlipsPictures({ slips }: { slips: Record<string, unknown>[] }) {
  const withLinks = slips.filter((s) => ((s.picture_links as PictureLink[] | undefined) ?? []).length > 0 || s.picture_not_needed === true);
  if (withLinks.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-col items-start gap-2">
      {withLinks.map((s) => (
        <span key={String(s.id)} className="flex flex-col items-start gap-1">
          {withLinks.length > 1 && (
            <span className="whitespace-nowrap text-[11px] text-muted">Slip {String(s.packing_slip_no ?? "").trim() || "—"}</span>
          )}
          <SlipPictures
            slipId={String(s.id)}
            label=""
            links={s.picture_links as PictureLink[]}
            notNeeded={s.picture_not_needed === true}
            canEdit={false}
          />
        </span>
      ))}
    </span>
  );
}

function PicturesDialog({
  slipId,
  label,
  links,
  onClose,
}: {
  slipId: string;
  label: string;
  links: PictureLink[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await addSlipPicturesAction(slipId, text);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setText("");
    router.refresh();
  }

  async function remove(l: PictureLink, n: number) {
    if (!window.confirm(`Remove Picture ${n}?`)) return;
    setBusy(true);
    setError(null);
    const res = await removeSlipPictureAction(l.id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Order pictures"
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/40 sm:items-center sm:p-6"
      onClick={(e) => {
        e.stopPropagation();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={add}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface p-5 text-left shadow-xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">Order pictures</h2>
            <p className="text-xs text-muted">{label}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-background hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-3 rounded-[10px] border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger">{error}</div>
        )}

        {links.length > 0 && (
          <ul className="mb-4 space-y-2">
            {links.map((l, i) => (
              <li key={l.id} className="flex items-center gap-2 rounded-lg border border-card-border px-3 py-2 text-sm">
                <a href={l.link} target="_blank" rel="noopener noreferrer" title={l.link} className="min-w-0 flex-1 truncate font-medium text-primary hover:underline">
                  Picture {i + 1} · {l.link}
                </a>
                <button
                  type="button"
                  onClick={() => remove(l, i + 1)}
                  disabled={busy}
                  aria-label={`Remove Picture ${i + 1}`}
                  className="shrink-0 rounded-md p-1 text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">SharePoint links, one on each line</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder="https://…sharepoint.com/…"
            className="w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20"
          />
        </label>
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg border border-input-border px-3 text-sm font-medium text-foreground hover:bg-background"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Add
          </button>
        </div>
      </form>
    </div>
  );
}

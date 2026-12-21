"use client";

import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Power, RotateCw, Search, Send } from "lucide-react";
import {
  resendWebhookOrderAction,
  retryWebhookEventAction,
  setWebhookSwitchAction,
} from "@/app/risansi/webhooks/actions";
import type { WebhookEventRow, WebhookEventStatus, WebhookOverview, WebhookReceiver } from "@/lib/webhook";
import { WEBHOOK_ENV, WEBHOOK_TARGETS, WEBHOOK_TARGET_LABELS, type WebhookTarget } from "@/lib/webhook-fields";

function when(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const STATUS_STYLE: Record<WebhookEventStatus, string> = {
  pending: "bg-amber-50 text-amber-800 border-amber-200",
  sending: "bg-sky-50 text-sky-800 border-sky-200",
  delivered: "bg-emerald-50 text-emerald-800 border-emerald-200",
  failed: "bg-rose-50 text-rose-800 border-rose-200",
  superseded: "bg-slate-50 text-slate-600 border-slate-200",
};
const STATUS_LABEL: Record<WebhookEventStatus, string> = {
  pending: "Waiting",
  sending: "Sending",
  delivered: "Delivered",
  failed: "Failed",
  superseded: "Skipped",
};

function Badge({ status }: { status: WebhookEventStatus }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function TargetTag({ target }: { target: WebhookTarget }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
        target === "test" ? "border-violet-200 bg-violet-50 text-violet-800" : "border-sky-200 bg-sky-50 text-sky-800"
      }`}
    >
      {target === "test" ? "Test" : "Live"}
    </span>
  );
}

/** One receiver: where it sends, its switch and its counts. */
function ReceiverCard({
  target,
  r,
  readOnly,
  busy,
  onSwitch,
  filterHref,
}: {
  target: WebhookTarget;
  r: WebhookReceiver;
  readOnly: boolean;
  busy: boolean;
  onSwitch: (on: boolean) => void;
  filterHref: (status: WebhookEventStatus | null) => string;
}) {
  const env = WEBHOOK_ENV[target];
  return (
    <Card
      title={WEBHOOK_TARGET_LABELS[target]}
      right={
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
            r.on ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${r.on ? "bg-emerald-500" : "bg-slate-400"}`} />
          {r.on ? "On" : "Off"}
        </span>
      }
    >
      <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm">
        <dt className="text-muted-foreground">Sends</dt>
        <dd className="text-foreground">
          {target === "test" ? "Test SOs only (made by 360° View)" : "Real SOs only (every SO except test SOs)"}
        </dd>
        <dt className="text-muted-foreground">Receiver</dt>
        <dd className="min-w-0 break-all font-mono text-[12.5px] text-foreground">
          {r.address ?? (
            <span className="font-sans text-amber-800">
              Not set on this server: add {env.url} and {env.secret} to its environment. Until then this server sends
              nothing to it.
            </span>
          )}
        </dd>
        {r.address && (
          <>
            <dt className="text-muted-foreground">Authorization</dt>
            <dd className="text-foreground">
              {r.authorization ? `Sent (${env.authorization})` : <span className="text-muted-foreground">Not set</span>}
            </dd>
          </>
        )}
      </dl>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "Waiting", n: r.counts.pending + r.counts.sending, status: "pending" as const },
          { label: "Delivered", n: r.counts.delivered, status: "delivered" as const },
          { label: "Failed", n: r.counts.failed, status: "failed" as const, bad: r.counts.failed > 0 },
          { label: "SOs sent", n: r.sentSos, status: null },
        ].map((c) => (
          <Link key={c.label} href={filterHref(c.status)} className="rounded-lg border border-card-border p-2.5 hover:bg-muted">
            <div className="text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{c.label}</div>
            <div className={`mt-0.5 font-display text-lg font-semibold ${c.bad ? "text-rose-700" : "text-foreground"}`}>{c.n}</div>
          </Link>
        ))}
      </div>
      {!readOnly && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onSwitch(!r.on)}
          className={`mt-4 inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${
            r.on ? "border border-card-border bg-surface text-foreground hover:bg-muted" : "bg-primary text-white hover:opacity-90"
          } disabled:opacity-60`}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />}
          {r.on ? "Switch off" : "Switch on"}
        </button>
      )}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {r.on
          ? `Changes to ${target === "test" ? "test" : "real"} SOs are recorded and sent here.`
          : `Off: changes to ${target === "test" ? "test" : "real"} SOs are not recorded, and nothing waiting is sent here.`}
      </p>
    </Card>
  );
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-card-border bg-surface p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-foreground">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export function WebhooksView({
  overview,
  readOnly,
  filter,
}: {
  overview: WebhookOverview;
  readOnly: boolean;
  filter: { status: WebhookEventStatus | null; soNo: string; target: WebhookTarget | null };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [soNo, setSoNo] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { settings } = overview;

  function run(fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) {
    setNote(null);
    start(async () => {
      const r = await fn();
      setNote(r.ok ? (r.message ? { ok: true, text: r.message } : null) : { ok: false, text: r.error });
      router.refresh();
    });
  }

  const filterHref = (status: WebhookEventStatus | null, target: WebhookTarget | null = filter.target) => {
    const p = new URLSearchParams();
    if (target) p.set("to", target);
    if (status) p.set("status", status);
    if (filter.soNo) p.set("so", filter.soNo);
    const q = p.toString();
    return `/risansi/webhooks${q ? `?${q}` : ""}`;
  };

  return (
    <div className="space-y-5">
      {note && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            note.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {note.text}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {WEBHOOK_TARGETS.map((t) => (
          <ReceiverCard
            key={t}
            target={t}
            r={overview.receivers[t]}
            readOnly={readOnly}
            busy={pending}
            onSwitch={(on) => run(() => setWebhookSwitchAction(t, on))}
            filterHref={(status) => filterHref(status, t)}
          />
        ))}
      </div>

      <Card title="Activity">
        <dl className="grid grid-cols-[13rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm">
          <dt className="text-muted-foreground">SOs changed, not yet processed</dt>
          <dd className="font-semibold text-foreground">{overview.pendingSos}</dd>
          <dt className="text-muted-foreground">Switches last changed</dt>
          <dd className="text-foreground">
            {when(settings.updatedAt)}
            {settings.updatedBy ? ` by ${settings.updatedBy}` : ""}
          </dd>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          A test SO (made by 360° View) goes to the Test receiver only; every other SO to the Live receiver only. Each
          sends a new SO No., order details, terms, payment terms, ECs (with BOI items, packing accessories and part
          details), amendments and deletes; department work is not sent. Existing SOs are sent only once they change,
          or with Resend.
        </p>
        {overview.drift.length > 0 && (
          <div className="mt-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              Payload fields the database does not watch, so changing only them sends no event (the trigger needs
              updating in a migration):
              <ul className="mt-1 list-disc pl-4">
                {overview.drift.map((d) => (
                  <li key={d} className="font-mono">
                    {d}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {!readOnly && (
          <form
            className="mt-5"
            onSubmit={(e) => {
              e.preventDefault();
              const v = soNo.trim();
              if (v) run(() => resendWebhookOrderAction(v));
            }}
          >
            <label className="text-xs font-semibold text-muted-foreground">
              Resend an SO (its current snapshot, as a new event, to its receiver)
            </label>
            <div className="mt-1.5 flex max-w-xl gap-2">
              <input
                value={soNo}
                onChange={(e) => setSoNo(e.target.value)}
                placeholder="SO No., e.g. SO26/1/2067"
                className="h-9 min-w-0 flex-1 rounded-lg border border-card-border bg-surface px-3 text-sm"
              />
              <button
                type="submit"
                disabled={pending || !soNo.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                Resend
              </button>
            </div>
          </form>
        )}
      </Card>

      <Card
        title="Events"
        right={
          <form action="/risansi/webhooks" className="flex items-center gap-2">
            {filter.status && <input type="hidden" name="status" value={filter.status} />}
            {filter.target && <input type="hidden" name="to" value={filter.target} />}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                name="so"
                defaultValue={filter.soNo}
                placeholder="SO No."
                className="h-9 w-44 rounded-lg border border-card-border bg-surface pl-8 pr-2 text-sm"
              />
            </div>
          </form>
        }
      >
        <div className="mb-2 flex flex-wrap gap-1.5">
          {([null, ...WEBHOOK_TARGETS] as (WebhookTarget | null)[]).map((t) => (
            <Link
              key={t ?? "both"}
              href={filterHref(filter.status, t)}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                filter.target === t ? "border-primary bg-primary text-white" : "border-card-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {t ? WEBHOOK_TARGET_LABELS[t] : "Both receivers"}
            </Link>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {([null, "pending", "delivered", "failed", "superseded"] as (WebhookEventStatus | null)[]).map((s) => (
            <Link
              key={s ?? "all"}
              href={filterHref(s)}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                filter.status === s ? "border-primary bg-primary text-white" : "border-card-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {s ? STATUS_LABEL[s] : "All"}
            </Link>
          ))}
        </div>
        {overview.events.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">No events yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-card-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="w-6 py-2" />
                  <th className="py-2 pr-3 font-semibold">Made</th>
                  <th className="py-2 pr-3 font-semibold">To</th>
                  <th className="py-2 pr-3 font-semibold">SO No.</th>
                  <th className="py-2 pr-3 font-semibold">Event</th>
                  <th className="py-2 pr-3 text-right font-semibold">Rev</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 text-right font-semibold">Tries</th>
                  <th className="py-2 pr-3 font-semibold">Last answer</th>
                  <th className="py-2 pr-3 font-semibold">Delivered / next try</th>
                </tr>
              </thead>
              <tbody>
                {overview.events.map((e) => (
                  <EventRow
                    key={e.eventId}
                    e={e}
                    open={open === e.eventId}
                    onToggle={() => setOpen(open === e.eventId ? null : e.eventId)}
                    canRetry={!readOnly && e.status === "failed"}
                    busy={pending}
                    onRetry={() => run(() => retryWebhookEventAction(e.eventId))}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function EventRow({
  e,
  open,
  onToggle,
  canRetry,
  busy,
  onRetry,
}: {
  e: WebhookEventRow;
  open: boolean;
  onToggle: () => void;
  canRetry: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  const answer = e.lastStatus ? `HTTP ${e.lastStatus}` : e.lastError ? "No answer" : "—";
  return (
    <Fragment>
      <tr className="cursor-pointer border-b border-card-border/60 hover:bg-muted/50" onClick={onToggle}>
        <td className="py-2 text-muted-foreground">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </td>
        <td className="whitespace-nowrap py-2 pr-3 text-muted-foreground">{when(e.createdAt)}</td>
        <td className="py-2 pr-3">
          <TargetTag target={e.target} />
        </td>
        <td className="whitespace-nowrap py-2 pr-3 font-semibold text-foreground">{e.soNo ?? "—"}</td>
        <td className="whitespace-nowrap py-2 pr-3">
          {e.eventType}
          {e.resentBy && <span className="ml-1.5 text-[11px] text-muted-foreground">(resent)</span>}
        </td>
        <td className="py-2 pr-3 text-right tabular-nums">{e.revision}</td>
        <td className="py-2 pr-3">
          <Badge status={e.status} />
        </td>
        <td className="py-2 pr-3 text-right tabular-nums">{e.attempts}</td>
        <td className="max-w-[16rem] truncate py-2 pr-3 text-muted-foreground" title={e.lastError ?? undefined}>
          {answer}
          {e.lastError && e.status !== "delivered" ? ` · ${e.lastError}` : ""}
        </td>
        <td className="whitespace-nowrap py-2 pr-3 text-muted-foreground">
          {e.deliveredAt ? when(e.deliveredAt) : e.nextAttemptAt ? `next ${when(e.nextAttemptAt)}` : "—"}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-card-border bg-muted/30">
          <td />
          <td colSpan={9} className="py-3 pr-3">
            <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span className="font-mono">{e.eventId}</span>
              {e.resentBy && <span>Resent by {e.resentBy}</span>}
              {canRetry && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onRetry();
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-card-border bg-surface px-2 text-[11px] font-semibold text-foreground disabled:opacity-50"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              )}
            </div>
            {e.tries.length > 0 && (
              <table className="mb-3 text-xs">
                <tbody>
                  {e.tries.map((t, i) => (
                    <tr key={i}>
                      <td className="py-0.5 pr-4 text-muted-foreground">{when(t.at)}</td>
                      <td className={`py-0.5 pr-4 font-semibold ${t.httpStatus && t.httpStatus < 300 ? "text-emerald-700" : "text-rose-700"}`}>
                        {t.httpStatus ? `HTTP ${t.httpStatus}` : "No answer"}
                      </td>
                      <td className="py-0.5 pr-4 text-muted-foreground">{t.ms != null ? `${t.ms} ms` : ""}</td>
                      <td className="py-0.5 text-muted-foreground">{t.error ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <pre className="max-h-80 overflow-auto rounded-lg bg-slate-900 p-3 text-[11.5px] leading-relaxed text-slate-100">
              {JSON.stringify(JSON.parse(e.body), null, 2)}
            </pre>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

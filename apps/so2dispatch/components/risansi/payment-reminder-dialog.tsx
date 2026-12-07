"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BellRing, Check, Loader2, Search, X } from "lucide-react";
import type { PaymentReminder } from "@/lib/payment-reminders";
import { savePaymentReminderRemarksAction } from "@/app/risansi/departments/billing/actions";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const SEEN_KEY = "risansi.pi-payment-reminder.seen";
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const stamp = (d: string) => {
  const [date, time] = d.split("T");
  return `${day(date)}${time ? `, ${time}` : ""}`;
};
const money = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: 2 }));

const AGES = [
  { key: "all", label: "All", test: () => true },
  { key: "7", label: "7–15 days", test: (d: number) => d <= 15 },
  { key: "16", label: "16–30 days", test: (d: number) => d > 15 && d <= 30 },
  { key: "30", label: "Over 30 days", test: (d: number) => d > 30 },
] as const;
type AgeKey = (typeof AGES)[number]["key"];

/**
 * Proforma Invoice's payment reminder: the PIs whose payment has not come in
 * within 7 days of the PI date, each with a follow-up remark. Opens by itself
 * once a day while any are listed; the button opens it again.
 */
export function PaymentReminderButton({ reminders, canEdit }: { reminders: PaymentReminder[]; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const count = reminders.length;

  useEffect(() => {
    if (!count) return;
    try {
      if (localStorage.getItem(SEEN_KEY) === todayIst()) return;
      localStorage.setItem(SEEN_KEY, todayIst());
    } catch {
      // No storage: open every visit.
    }
    // Opening on mount is the point of the reminder.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(true);
  }, [count]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold shadow-sm transition-colors ${
          count ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100" : "border-border bg-surface text-muted-foreground hover:bg-muted"
        }`}
      >
        <BellRing className="h-4 w-4" />
        Payment reminders
        <span className={`rounded-full px-1.5 py-px text-xs ${count ? "bg-red-600 text-white" : "bg-muted text-muted-foreground"}`}>{count}</span>
      </button>
      {open && <PaymentReminderDialog reminders={reminders} canEdit={canEdit} onClose={() => setOpen(false)} />}
    </>
  );
}

function PaymentReminderDialog({ reminders, canEdit, onClose }: { reminders: PaymentReminder[]; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [age, setAge] = useState<AgeKey>("all");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const test = AGES.find((a) => a.key === age)!.test;
    return reminders.filter(
      (r) =>
        test(r.days) &&
        (!term || [r.so_no, r.client_name, r.pi_no, r.reps, r.payment_status, r.remarks].some((v) => v.toLowerCase().includes(term)))
    );
  }, [reminders, q, age]);

  const pending = (list: PaymentReminder[]) => list.reduce((t, r) => t + Math.max(0, (r.pi_value ?? 0) - (r.amount_received ?? 0)), 0);
  const over30 = reminders.filter((r) => r.days > 30).length;
  const noRemark = reminders.filter((r) => !r.remarks).length;

  const openSo = (orderId: string) => {
    const s = new URLSearchParams(window.location.search);
    s.set("focus", orderId);
    s.delete("page");
    onClose();
    router.push(`${pathname}?${s.toString()}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Payment reminders" className="flex max-h-full w-full max-w-7xl flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start gap-3 bg-gradient-to-r from-red-700 to-orange-600 px-5 py-4 text-white">
          <BellRing className="mt-0.5 h-6 w-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">Payment reminder</h2>
            <p className="text-sm text-white/85">PIs whose payment is not received within 7 days of the PI date. Follow up and note the remarks.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 hover:bg-white/15">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-border px-5 py-3 sm:grid-cols-4">
          <Tile label="PIs overdue" value={String(reminders.length)} tone="text-red-700" />
          <Tile label="Amount pending" value={`₹ ${money(pending(reminders))}`} tone="text-foreground" />
          <Tile label="Over 30 days" value={String(over30)} tone="text-orange-700" />
          <Tile label="No remarks yet" value={String(noRemark)} tone="text-muted-foreground" />
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <div className="flex rounded-lg border border-border p-0.5">
            {AGES.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={() => setAge(a.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${age === a.key ? "bg-[#1F3864] text-white" : "text-muted-foreground hover:bg-muted"}`}
              >
                {a.label}
              </button>
            ))}
          </div>
          <label className="relative ml-auto">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search SO, client, PI, remarks"
              className="h-8 w-64 rounded-md border border-border bg-surface pl-8 pr-2 text-sm"
            />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-5 pb-4">
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{reminders.length ? "No PI matches." : "Every PI is paid within 7 days. Nothing to follow up."}</p>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-10 bg-surface text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  {["SO No.", "Client", "PI No.", "PI Date", "Days", "PI Value", "Received", "Payment Status", "SO Status", "Remarks"].map((h) => (
                    <th key={h} className={`border-b border-border px-2 py-2 font-semibold ${["Days", "PI Value", "Received"].includes(h) ? "text-right" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.pi_id} className="align-top hover:bg-muted/40">
                    <td className="border-b border-border px-2 py-2">
                      <button type="button" onClick={() => openSo(r.order_id)} className="font-semibold text-[#2F5496] hover:underline">
                        {r.so_no || "—"}
                      </button>
                      {r.reps && <div className="text-xs text-muted-foreground">{r.reps}</div>}
                    </td>
                    <td className="max-w-[14rem] border-b border-border px-2 py-2">{r.client_name || "—"}</td>
                    <td className="border-b border-border px-2 py-2 font-medium">{r.pi_no}</td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2">{day(r.pi_date)}</td>
                    <td className="border-b border-border px-2 py-2 text-right">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.days > 30 ? "bg-red-600 text-white" : r.days > 15 ? "bg-orange-100 text-orange-800" : "bg-amber-100 text-amber-800"}`}>
                        {r.days}
                      </span>
                    </td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2 text-right tabular-nums">{money(r.pi_value)}</td>
                    <td className="whitespace-nowrap border-b border-border px-2 py-2 text-right tabular-nums">{money(r.amount_received)}</td>
                    <td className="border-b border-border px-2 py-2">{r.payment_status || <span className="text-muted-foreground">Not set</span>}</td>
                    <td className="border-b border-border px-2 py-2 text-xs">{r.order_status || "—"}</td>
                    <td className="w-72 border-b border-border px-2 py-2">
                      <RemarksCell reminder={r} canEdit={canEdit} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
          <span>
            Showing {rows.length} of {reminders.length} · pending ₹ {money(pending(rows))}
          </span>
          <span>Listed until Accounts marks the PI Payment Rcvd / Advance Rcvd, or the amount received reaches the PI value.</span>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-xl border border-border px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

function RemarksCell({ reminder, canEdit }: { reminder: PaymentReminder; canEdit: boolean }) {
  const [saved, setSaved] = useState({ text: reminder.remarks, by: reminder.remarks_by, at: reminder.remarks_at });
  const [text, setText] = useState(reminder.remarks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = text.trim() !== saved.text;

  const save = async () => {
    if (!dirty || busy) return;
    setBusy(true);
    setError("");
    const r = await savePaymentReminderRemarksAction(reminder.pi_id, text);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setSaved({ text: text.trim(), by: r.remarks_by, at: r.remarks_at || null });
    setText(text.trim());
  };

  const meta = saved.text && saved.by ? `${saved.by}${saved.at ? ` · ${stamp(saved.at)}` : ""}` : "";
  if (!canEdit) {
    return saved.text ? (
      <div>
        <div className="whitespace-pre-wrap">{saved.text}</div>
        {meta && <div className="mt-0.5 text-[11px] text-muted-foreground">{meta}</div>}
      </div>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }
  return (
    <div>
      <div className="flex items-start gap-1">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void save();
            }
          }}
          rows={2}
          maxLength={1000}
          placeholder="Follow-up remarks"
          className="min-h-[2.25rem] flex-1 resize-y rounded-md border border-border bg-surface px-2 py-1 text-sm"
        />
        <button
          type="button"
          onClick={save}
          disabled={!dirty || busy}
          aria-label="Save remarks"
          className="rounded-md bg-[#1F3864] p-1.5 text-white disabled:bg-muted disabled:text-muted-foreground"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        </button>
      </div>
      {error ? <div className="mt-0.5 text-[11px] text-red-600">{error}</div> : meta && <div className="mt-0.5 text-[11px] text-muted-foreground">{meta}</div>}
    </div>
  );
}

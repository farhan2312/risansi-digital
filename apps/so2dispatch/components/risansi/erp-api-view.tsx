"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Loader2, Search, ShieldOff } from "lucide-react";
import { createApiKeyAction, previewErpOrderAction, revokeApiKeyAction } from "@/app/risansi/erp-api/actions";
import type { ApiKeyRow } from "@/lib/api-keys";
import type { ErpField } from "@/lib/erp-fields";

type Fields = { order: ErpField[]; payment_terms: ErpField[]; ecs: ErpField[]; boi_items: ErpField[] };

function when(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="inline-flex h-7 items-center gap-1 rounded-md border border-card-border bg-surface px-2 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? "Copied" : label}
    </button>
  );
}

function Code({ children, copy = true }: { children: string; copy?: boolean }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 pr-20 text-[12px] leading-relaxed text-slate-100">
        <code>{children}</code>
      </pre>
      {copy && (
        <span className="absolute right-2 top-2">
          <CopyButton text={children} />
        </span>
      )}
    </div>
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

const input =
  "h-9 rounded-lg border border-input-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20";
const button =
  "inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50";

function Keys({ keys }: { keys: ApiKeyRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);

  async function create() {
    setBusy(true);
    setError("");
    const r = await createApiKeyAction(name);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setFresh({ name, key: r.key });
    setName("");
    router.refresh();
  }

  async function revoke(k: ApiKeyRow) {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it stops working at once. This cannot be undone.`)) return;
    const r = await revokeApiKeyAction(k.id);
    if (!r.ok) window.alert(r.error);
    router.refresh();
  }

  return (
    <Card title="API keys">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && !busy && create()}
          placeholder="Who uses it, e.g. ERP production"
          maxLength={80}
          className={`${input} w-72`}
        />
        <button type="button" onClick={create} disabled={busy || !name.trim()} className={button}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
          Create key
        </button>
        {error && <span className="text-sm text-rose-600">{error}</span>}
      </div>

      {fresh && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <p className="mb-2 text-sm font-semibold text-amber-900">
            Key for “{fresh.name}” — copy it now. It is not shown again; if lost, revoke it and make a new one.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded-md bg-white px-3 py-1.5 font-mono text-sm text-foreground ring-1 ring-amber-200">{fresh.key}</code>
            <CopyButton text={fresh.key} label="Copy key" />
            <button type="button" onClick={() => setFresh(null)} className="text-xs font-semibold text-amber-900 underline">
              Done
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-card-border text-left text-xs font-semibold uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Key</th>
              <th className="px-3 py-2">Made</th>
              <th className="px-3 py-2">Last used</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-card-border">
            {keys.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-sm text-muted">
                  No keys yet. Make one for the ERP team.
                </td>
              </tr>
            ) : (
              keys.map((k) => (
                <tr key={k.id} className={k.revoked_at ? "text-muted" : ""}>
                  <td className="px-3 py-2 font-medium">{k.name}</td>
                  <td className="px-3 py-2 font-mono text-xs">{k.key_prefix}…</td>
                  <td className="px-3 py-2 text-xs">
                    {when(k.created_at)}
                    {k.created_by_name && <span className="block text-muted">{k.created_by_name}</span>}
                  </td>
                  <td className="px-3 py-2 text-xs">{k.last_used_at ? when(k.last_used_at) : "Never"}</td>
                  <td className="px-3 py-2 text-xs">
                    {k.revoked_at ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600">
                        Revoked {when(k.revoked_at)}
                        {k.revoked_by_name ? ` · ${k.revoked_by_name}` : ""}
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">Active</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!k.revoked_at && (
                      <button
                        type="button"
                        onClick={() => revoke(k)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        <ShieldOff className="h-3.5 w-3.5" /> Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function TryIt() {
  const [kind, setKind] = useState<"so" | "ec" | "created" | "updated">("so");
  const [value, setValue] = useState("");
  const [page, setPage] = useState("1");
  const byDay = kind === "created" || kind === "updated";
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  async function run() {
    setBusy(true);
    const r = await previewErpOrderAction(
      kind === "so" ? { soNo: value } : kind === "ec" ? { ecNo: value } : kind === "created" ? { createdOn: value, page } : { updatedOn: value, page }
    );
    setBusy(false);
    setOut(r.ok ? { ok: true, text: r.json } : { ok: false, text: r.error });
  }
  return (
    <Card title="Try it — see what the ERP gets">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as typeof kind;
            if ((next === "created" || next === "updated") !== byDay) setValue("");
            setKind(next);
          }}
          className={input}
        >
          <option value="so">SO No.</option>
          <option value="ec">EC No.</option>
          <option value="created">Created on</option>
          <option value="updated">Updated on</option>
        </select>
        {byDay ? (
          <>
            <input type="date" value={value} onChange={(e) => setValue(e.target.value)} className={input} />
            <label className="flex items-center gap-1 text-xs text-muted">
              Page
              <input
                type="number"
                min={1}
                value={page}
                onChange={(e) => setPage(e.target.value)}
                className={`${input} w-20`}
              />
            </label>
          </>
        ) : (
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && value.trim() && !busy && run()}
            placeholder={kind === "so" ? "SO26/1/2067" : "EC/26/1/2067/40001"}
            className={`${input} w-64`}
          />
        )}
        <button type="button" onClick={run} disabled={busy || !value.trim()} className={button}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Show
        </button>
        <span className="text-xs text-muted">Uses your sign-in, not a key — the same answer the API gives.</span>
      </div>
      {out && (out.ok ? <Code>{out.text}</Code> : <p className="text-sm text-rose-600">{out.text}</p>)}
    </Card>
  );
}

function FieldTable({ title, fields }: { title: string; fields: ErpField[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-foreground">
        {title} <span className="font-normal text-muted">· {fields.length} fields</span>
      </h3>
      <div className="overflow-x-auto rounded-lg border border-card-border">
        <table className="w-full min-w-[760px] text-xs">
          <thead className="bg-background">
            <tr className="text-left font-semibold uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Field</th>
              <th className="px-3 py-2">In the portal</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Allowed values / notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-card-border">
            {fields.map((f) => (
              <tr key={f.name} className="align-top">
                <td className="whitespace-nowrap px-3 py-1.5 font-mono text-foreground">{f.name}</td>
                <td className="px-3 py-1.5">
                  {f.label}
                  {f.group && <span className="block text-muted">{f.group}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5">{f.type}</td>
                <td className="px-3 py-1.5 text-muted">
                  {f.options?.length ? f.options.join(" · ") : null}
                  {f.note && <span className="block">{f.note}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ErpApiView({ keys, baseUrl, version, fields }: { keys: ApiKeyRow[]; baseUrl: string; version: string; fields: Fields }) {
  const base = `${baseUrl || "https://<portal address>"}/api/erp/${version}`;
  const sample = `{
  "api_version": "${version}",
  "order": {
    "id": "6f1c…",
    "sl_no": 2067,
    "version_no": 0,
    "created_at": "2026-12-01T05:10:00.000Z",
    "updated_at": "2026-12-08T06:30:00.000Z",
    "client_name": "…",
    "so_no": "SO26/1/2067",
    "so_date": "2026-12-01",
    "order_value": 1250000,
    "qc_documents": ["MTC", "IIR"],
    "delivery_date_as_per_so": "2026-12-22",
    …every SO field, blank ones as null…
    "payment_terms": [
      { "seq": 1, "term": "Advance", "percent": 30, "days": null, "documents": null },
      …
    ],
    "ecs": [
      {
        "id": "a93e…",
        "seq": 1,
        "ec_no": "EC/26/1/2067/40001",
        "item_type": "Pump",
        "model_no": "…",
        "quantity": 2,
        …every EC field…
        "boi_items": [
          { "id": "c41d…", "seq": 1, "boi_item": "Motor", "boi_item_other": null, "boi_make": "…", "boi_qty": 2, "boi_description": "…" }
        ]
      }
    ]
  }
}`;
  const daySample = `{
  "api_version": "${version}",
  "updated_on": "2026-12-07",
  "page": 1,
  "per_page": 50,
  "total": 89,
  "next_page": 2,
  "orders": [
    { "id": "6f1c…", "so_no": "SO26/1/2067", …the SO as above, with payment_terms and ecs… },
    …
  ]
}`;
  return (
    <div className="space-y-5">
      <Keys keys={keys} />

      <Card title="How the ERP uses it">
        <div className="space-y-5 text-sm text-foreground">
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Read only: the ERP can read an SO, never change it.</li>
            <li>
              One SO by its SO No. or EC No., or a day&apos;s SOs — each with everything in its Order details pop-up, its payment terms
              and all its ECs with their BOI items. No department&apos;s own data (drawing, quality, Purchase&apos;s vendor orders,
              dispatch…).
            </li>
            <li>Every field is always there (blank ones as null); the ERP picks the ones it needs. New fields may be added; none is removed or renamed within {version}.</li>
          </ul>

          <div>
            <h3 className="mb-1 font-semibold">1 · Base address</h3>
            <Code>{base}</Code>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">2 · The key</h3>
            <p className="mb-2 text-muted-foreground">
              Make a key above and give it to the ERP team privately. Send it on every request in the Authorization header. Keep it on
              the ERP server — never in a browser or a shared file. Revoke it here if it leaks or is no longer needed.
            </p>
            <Code>{"Authorization: Bearer rsk_…"}</Code>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">3 · Get an SO</h3>
            <p className="mb-2 text-muted-foreground">
              <span className="font-mono text-foreground">GET /orders?so_no=…</span> by SO No., or{" "}
              <span className="font-mono text-foreground">GET /orders?ec_no=…</span> by any of its EC Nos. Type the number as it
              is, slashes and all; case and outer spaces do not matter.
            </p>
            <div className="space-y-2">
              <Code>{`curl -H "Authorization: Bearer <key>" "${base}/orders?so_no=SO26/1/2067"`}</Code>
              <Code>{`Invoke-RestMethod -Uri "${base}/orders?ec_no=EC/26/1/2067/40001" -Headers @{ Authorization = "Bearer <key>" }`}</Code>
            </div>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">4 · Get a day&apos;s SOs</h3>
            <p className="mb-2 text-muted-foreground">
              <span className="font-mono text-foreground">GET /orders?created_on=YYYY-MM-DD</span> — SOs made in the portal that day.{" "}
              <span className="font-mono text-foreground">GET /orders?updated_on=YYYY-MM-DD</span> — SOs changed that day in a field
              this API gives: the SO&apos;s, an EC&apos;s, a payment term&apos;s or a BOI item&apos;s, or an EC / term / BOI item added
              or removed. A new SO counts as changed the day it is made, so this one call covers both. Department work (drawing,
              quality, dispatch…) does not count. Days are India time.
            </p>
            <div className="space-y-2">
              <Code>{`curl -H "Authorization: Bearer <key>" "${base}/orders?updated_on=2026-12-07"`}</Code>
              <Code>{`Invoke-RestMethod -Uri "${base}/orders?created_on=2026-12-07&page=2" -Headers @{ Authorization = "Bearer <key>" }`}</Code>
            </div>
            <div className="mt-2">
              <Code copy={false}>{daySample}</Code>
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                50 SOs a page, by Sl. No. While <span className="font-mono">next_page</span> is not null, ask again with{" "}
                <span className="font-mono">&amp;page=</span> that number.
              </li>
              <li>
                Each SO in <span className="font-mono">orders</span> is in full, the same as asking for it by SO No.
              </li>
              <li>
                Daily: just after midnight, ask for yesterday&apos;s <span className="font-mono">updated_on</span>. For each SO, update
                the ERP&apos;s record with that <span className="font-mono">id</span>, or make one if there is none.
              </li>
              <li>
                An SO is listed under the day of its latest change (and the day it was made): ask for each day as it ends, not weeks
                later.
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">5 · What comes back</h3>
            <Code copy={false}>{sample}</Code>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                Dates: YYYY-MM-DD. <span className="font-mono">created_at</span> / <span className="font-mono">updated_at</span>: ISO 8601
                in UTC; <span className="font-mono">updated_at</span> is the last change to a field given here, not department work.
              </li>
              <li>Numbers are numbers; amounts are without GST unless the field says otherwise, in the SO&apos;s currency (order_currency).</li>
              <li>A “choices” field is a list, e.g. qc_documents: [&quot;MTC&quot;, &quot;IIR&quot;].</li>
              <li>
                <span className="font-mono">id</span> on the SO and on each EC never changes — key your records on it; SO No. and EC No.
                can be corrected.
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">6 · The field list, as data</h3>
            <p className="mb-2 text-muted-foreground">Every field with its label, type and allowed values — the same as the tables below.</p>
            <Code>{`curl -H "Authorization: Bearer <key>" "${base}/fields"`}</Code>
          </div>

          <div>
            <h3 className="mb-1 font-semibold">7 · Errors</h3>
            <div className="overflow-x-auto rounded-lg border border-card-border">
              <table className="w-full text-xs">
                <tbody className="divide-y divide-card-border">
                  {[
                    ["400", "None of so_no, ec_no, created_on, updated_on given, more than one, or a bad date / page."],
                    ["401", "No key, a wrong key, or a revoked one."],
                    ["404", "No SO with that SO No. / no EC with that EC No."],
                    ["409", "More than one SO matches — the portal team corrects the duplicate."],
                    ["500", "Something went wrong on the portal; try again later."],
                  ].map(([code, what]) => (
                    <tr key={code}>
                      <td className="w-16 px-3 py-1.5 font-mono font-semibold">{code}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-muted-foreground">
              Every error is JSON: <span className="font-mono">{`{ "error": "…" }`}</span>.
            </p>
          </div>
        </div>
      </Card>

      <TryIt />

      <Card title="Field reference">
        <div className="space-y-6">
          <FieldTable title="order — the SO" fields={fields.order} />
          <FieldTable title="order.payment_terms[] — each payment term line" fields={fields.payment_terms} />
          <FieldTable title="order.ecs[] — each EC" fields={fields.ecs} />
          <FieldTable title="order.ecs[].boi_items[] — each BOI item on the EC" fields={fields.boi_items} />
        </div>
      </Card>
    </div>
  );
}

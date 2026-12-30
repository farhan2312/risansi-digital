"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EyeOff, Pencil, Plus, RotateCcw, Search } from "lucide-react";

import PageHeader from "../../components/ui/PageHeader";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { SETTINGS_LISTS, type SettingsListDef, type SettingsRow } from "../../lib/settings-lists";
import { addSettingsRow, listSettingsRows, updateSettingsRow } from "../../services/settingsListsService";

// Admin > Settings (user, 2026-12-31): every dropdown list users can add options to,
// with who added each one. A system admin can add, edit, hide (and restore). Hidden
// options leave the dropdowns only; saved enquiries keep the value they have.

const inputCls =
  "h-8 w-full rounded-md border border-input bg-card px-2.5 text-[12.5px] text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25";

const errText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: string; detail?: string } } })?.response?.data?.error ||
  (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
  fallback;

const dateText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const emptyValues = (def: SettingsListDef) =>
  Object.fromEntries(def.fields.map((f) => [f.key, f.choices ? f.choices[0] : ""])) as Record<string, string>;

export default function SettingsPage() {
  const [listKey, setListKey] = useState(SETTINGS_LISTS[0].key);
  const def = SETTINGS_LISTS.find((l) => l.key === listKey) ?? SETTINGS_LISTS[0];
  const groups = useMemo(() => {
    const out: { group: string; lists: SettingsListDef[] }[] = [];
    for (const l of SETTINGS_LISTS) {
      const g = out.find((x) => x.group === l.group);
      if (g) g.lists.push(l);
      else out.push({ group: l.group, lists: [l] });
    }
    return out;
  }, []);

  return (
    <div className="min-h-full bg-background">
      <div className="flex w-full flex-col gap-4 px-4 pt-4 pb-10 sm:px-6 min-[1101px]:px-0">
        <PageHeader title="Settings" subtitle="The dropdown lists users can add to: check, add, edit or hide options" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[230px_1fr]">
          <nav className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-3" aria-label="Lists">
            {groups.map((g) => (
              <div key={g.group}>
                <p className="mb-1 px-2 text-[10.5px] font-semibold tracking-wide text-muted-foreground uppercase">{g.group}</p>
                <div className="flex flex-col">
                  {g.lists.map((l) => (
                    <button
                      key={l.key}
                      type="button"
                      onClick={() => setListKey(l.key)}
                      aria-current={l.key === listKey ? "page" : undefined}
                      className={`rounded-md px-2 py-1 text-left text-[12.5px] transition-colors ${
                        l.key === listKey ? "bg-primary/10 font-semibold text-primary" : "text-foreground hover:bg-muted"
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <ListPanel key={def.key} def={def} />
        </div>
      </div>
    </div>
  );
}

function ListPanel({ def }: { def: SettingsListDef }) {
  const [rows, setRows] = useState<SettingsRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [q, setQ] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [adding, setAdding] = useState<Record<string, string>>(() => emptyValues(def));
  const [addError, setAddError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; values: Record<string, string>; error: string } | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await listSettingsRows(def.key));
      setLoadError("");
    } catch (e) {
      setLoadError(errText(e, "Couldn't load the list."));
    }
  }, [def.key]);
  useEffect(() => {
    void load();
  }, [load]);

  const hiddenCount = rows?.filter((r) => !r.active).length ?? 0;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) =>
        (showHidden || r.active) &&
        (!t || Object.values(r.values).some((v) => v.toLowerCase().includes(t)) || (r.addedBy ?? "").toLowerCase().includes(t)),
    );
  }, [rows, q, showHidden]);

  const add = async () => {
    setBusy(true);
    setAddError("");
    try {
      await addSettingsRow(def.key, adding);
      setAdding(emptyValues(def));
      await load();
    } catch (e) {
      setAddError(errText(e, "Couldn't add it."));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await updateSettingsRow(def.key, editing.id, editing.values);
      setEditing(null);
      await load();
    } catch (e) {
      setEditing((ed) => (ed ? { ...ed, error: errText(e, "Couldn't save it.") } : ed));
    } finally {
      setBusy(false);
    }
  };

  const setActive = async (row: SettingsRow, active: boolean) => {
    setBusy(true);
    setRowError(null);
    try {
      await updateSettingsRow(def.key, row.id, { active });
      await load();
    } catch (e) {
      setRowError({ id: row.id, text: errText(e, active ? "Couldn't restore it." : "Couldn't hide it.") });
    } finally {
      setBusy(false);
    }
  };

  const canAdd = def.fields.some((f) => !f.choices && adding[f.key]?.trim());
  const cols = def.fields.length + (def.extra ? 1 : 0) + 4;

  return (
    <section className="min-w-0 rounded-xl border border-line bg-paper">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-foreground">
            {def.group} · {def.label}
          </h3>
          <p className="text-[12px] text-muted-foreground">
            Users add to it on: {def.where}.{" "}
            {rows && (
              <span>
                {rows.length - hiddenCount} in the list{hiddenCount ? `, ${hiddenCount} hidden` : ""}.
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input className={`${inputCls} w-[200px] pl-7`} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the list" />
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-foreground">
            <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="size-3.5 accent-[var(--sc-primary)]" />
            Show hidden{hiddenCount ? ` (${hiddenCount})` : ""}
          </label>
        </div>
      </header>

      {/* Add */}
      <div className="flex flex-wrap items-end gap-2 border-b border-line bg-muted/40 px-4 py-3">
        {def.fields.map((f) => (
          <label key={f.key} className={`flex flex-col gap-1 ${f.choices ? "w-[140px]" : f.max > 60 ? "min-w-[220px] flex-1" : "w-[180px]"}`}>
            <span className="text-[11.5px] font-medium text-foreground">{f.label}</span>
            <FieldInput field={f} value={adding[f.key] ?? ""} onChange={(v) => setAdding((a) => ({ ...a, [f.key]: v }))} onEnter={() => canAdd && !busy && void add()} />
          </label>
        ))}
        <Button onClick={() => void add()} disabled={!canAdd || busy}>
          <Plus /> Add
        </Button>
        {addError && <span className="w-full text-[12px] font-medium text-destructive">{addError}</span>}
      </div>

      {loadError && <p className="px-4 py-3 text-[12.5px] font-medium text-destructive">{loadError}</p>}
      {!rows && !loadError && <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Loading…</p>}

      {rows && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-line bg-sunk text-left text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
                {def.fields.map((f) => (
                  <th key={f.key} className="px-3 py-2">
                    {f.label}
                  </th>
                ))}
                {def.extra && <th className="px-3 py-2">{def.extra}</th>}
                <th className="px-3 py-2">{def.byLabel ?? "Added by"}</th>
                <th className="px-3 py-2">{def.byLabel ? "On" : "Added on"}</th>
                <th className="px-3 py-2">Status</th>
                <th className="w-[150px] px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={cols} className="px-3 py-6 text-center text-muted-foreground">
                    {q ? "Nothing matches the search." : "No options."}
                  </td>
                </tr>
              )}
              {shown.map((r) => {
                const isEditing = editing?.id === r.id;
                return (
                  <tr key={r.id} className={`border-b border-line align-top last:border-b-0 ${r.active ? "" : "bg-sunk/60 text-muted-foreground"}`}>
                    {def.fields.map((f) => (
                      <td key={f.key} className="px-3 py-1.5">
                        {isEditing ? (
                          <FieldInput
                            field={f}
                            value={editing.values[f.key] ?? ""}
                            onChange={(v) => setEditing((ed) => (ed ? { ...ed, values: { ...ed.values, [f.key]: v }, error: "" } : ed))}
                            onEnter={() => !busy && void save()}
                          />
                        ) : (
                          <span className={f.upper ? "font-mono" : ""}>{r.values[f.key] || "—"}</span>
                        )}
                      </td>
                    ))}
                    {def.extra && <td className="px-3 py-1.5 text-muted-foreground">{r.extra || "—"}</td>}
                    <td className="px-3 py-1.5">{r.addedBy ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">{dateText(r.addedAt)}</td>
                    <td className="px-3 py-1.5">
                      {r.active ? <Badge tone="success">In the list</Badge> : <Badge tone="neutral">Hidden</Badge>}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {r.locked ? (
                        <span className="text-[11.5px] text-muted-foreground" title={r.locked}>
                          Fixed
                        </span>
                      ) : isEditing ? (
                        <span className="inline-flex gap-1">
                          <Button size="sm" onClick={() => void save()} disabled={busy}>
                            Save
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setEditing({ id: r.id, values: { ...r.values }, error: "" })} disabled={busy}>
                            <Pencil /> Edit
                          </Button>
                          {r.active ? (
                            <Button size="sm" variant="ghost-destructive" onClick={() => void setActive(r, false)} disabled={busy} title="Take it out of the dropdowns (can be restored)">
                              <EyeOff /> Hide
                            </Button>
                          ) : (
                            <Button size="sm" variant="ghost" onClick={() => void setActive(r, true)} disabled={busy}>
                              <RotateCcw /> Restore
                            </Button>
                          )}
                        </span>
                      )}
                      {isEditing && editing.error && <span className="mt-1 block text-left text-[11.5px] font-medium text-destructive">{editing.error}</span>}
                      {rowError?.id === r.id && <span className="mt-1 block text-left text-[11.5px] font-medium text-destructive">{rowError.text}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-line px-4 py-2 text-[11.5px] text-muted-foreground">
        Hidden options leave the dropdowns; saved enquiries keep the value they have. An edit changes the list from now on only. If a user adds a hidden option again, it comes back.
      </p>
    </section>
  );
}

function FieldInput({
  field,
  value,
  onChange,
  onEnter,
}: {
  field: SettingsListDef["fields"][number];
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
}) {
  if (field.choices) {
    return (
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} aria-label={field.label}>
        {field.choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      className={`${inputCls} ${field.upper ? "font-mono uppercase" : ""}`}
      value={value}
      maxLength={field.max}
      onChange={(e) => onChange(field.upper ? e.target.value.toUpperCase().replace(/\s+/g, "") : e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter();
        }
      }}
      aria-label={field.label}
    />
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import ProductCodeSelect from "../../components/pump-selection/ProductCodeSelect";
import PageHeader from "../../components/ui/PageHeader";
import { SPARE_GROUP, formatInr, formatUsdCents, quoteFxOf, versionText, type CommercialSummary, type QuoteFx, type QuotationInfo, type TsmOption } from "../../lib/commercial";
import { setQuoteCurrency } from "../../services/commercialService";
import { getUsdInrSetting } from "../../services/settingsService";
import UsdToggle from "./UsdToggle";
import { printHtml } from "../../lib/enquiry-print";
import { OTHER_PART_SECTION, type SparePart, type SparePumpKind } from "../../lib/spare-parts";
import { canEditSpareParts, isView360Role } from "../../lib/roles";
import { useCurrentUser } from "../../contexts/CurrentUserContext";
import { addSparePart, deleteSparePart, listSpareParts, updateSparePart } from "../../services/sparePartsService";
import { SPARE_ADDED_KEY, SPARE_PACKING_LABEL, isNaPrice, lineAmount, orderedSpareTerms, packingOn, quoteDiscount, quotePacking, quoteSubtotal, shareSamePo, spareQuoteProblem, type SpareDocEdits, type SpareLine, type SpareModel, type SpareQuote } from "../../lib/spare-quote";
import {
  buildSpareQuoteHtml,
  spareLayoutColumns,
  downloadSpareQuoteExcel,
  spareDiscountAuto,
  spareDocModels,
  spareDocTerms,
  spareMergedPoKeys,
  type SpareDocTerm,
  type SpareQuoteSheet,
} from "../../lib/spare-quote-doc";
import { SPARE_TERMS, SPARE_WARRANTY, SPARE_WARRANTY_HEADING, TERMS_MARKETS, WARRANTY_TERM, type SpareTerm, type TermsMarket } from "../../lib/spare-terms";
import { dotDate } from "../../lib/tech-doc";
import { setPricesReviewed } from "../../services/commercialService";
import { createQuotation, getQuotation, listTsmOptions } from "../../services/quotationService";
import { getSpareQuote, saveSpareDocEdits, saveSpareQuote } from "../../services/spareQuoteService";
import QuotationPanel from "./QuotationPanel";
import RichTextButtons from "../../components/reports/RichTextButtons";
import DocLayoutEditor from "../../components/reports/DocLayoutEditor";
import ClientPriceRefModal from "./ClientPriceRefModal";
// shadcn/ui (user, 2026-11-13: the spare quotation in the new look, branch select-shadcn).
import { ArrowLeft, Check, Eye, FileSpreadsheet, GripVertical, ListChecks, Loader2, Pencil, Plus, Printer, RotateCcw, Save, Trash2, X } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { ConfirmDialog } from "@/components/shadcn/alert-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { Alert } from "@/components/shadcn/field";
import { Tabs, TabsList, TabsTrigger } from "@/components/shadcn/tabs";

// A spare order's Commercial page (lib/spare-quote.ts): no tags, no technical step
// and no scope of supply. Reference PO and the quotation first; then pump models,
// (code picked from the list or typed) and per model the parts quoted with quantity
// and unit price.

const btn = buttonVariants({ variant: "outline" });
const btnPrimary = buttonVariants();
const inputCls =
  "w-full rounded-md border border-input bg-card px-2.5 py-1.5 text-[12.5px] text-foreground shadow-xs outline-none transition-[box-shadow,border-color] placeholder:text-muted-foreground/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-60";
const labelCls = "text-[12px] font-medium text-foreground";
/** A section card, as on the other new-look pages. */
const cardCls = "rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]";
const checkCls = "size-3.5 cursor-pointer accent-[var(--sc-primary)]";

type LineDraft = { partNo: string; partName: string; poNo: string; poDate: string; poSame: boolean; qty: string; unitPrice: string };
type ModelDraft = { id: string; code: string; pumpKind: SparePumpKind; lines: LineDraft[] };
type Draft = { hasPo: boolean; discountPct: string; packing: boolean; note: string; termsMarket: TermsMarket; termsOff: string[]; priceCurrency: "INR" | "USD"; models: ModelDraft[] };

const numText = (n: number | null) => (n === null ? "" : String(n));

const toDraft = (q: SpareQuote): Draft => ({
  hasPo: q.hasPo,
  discountPct: numText(q.discountPct),
  packing: q.packing === true,
  note: q.note,
  termsMarket: q.termsMarket,
  termsOff: q.termsOff,
  priceCurrency: q.priceCurrency ?? "INR",
  models: q.models.map((m) => ({
    id: m.id,
    code: m.productCode,
    pumpKind: m.pumpKind,
    lines: m.lines.map((l) => ({ partNo: l.partNo, partName: l.partName, poNo: l.poNo, poDate: l.poDate, poSame: l.poSame, qty: numText(l.qty), unitPrice: l.priceNa ? "NA" : numText(l.unitPrice) })),
  })),
});

const parseAmount = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const toQuote = (d: Draft): SpareQuote => ({
  hasPo: d.hasPo,
  discountPct: parseAmount(d.discountPct),
  ...(d.packing ? { packing: true as const } : {}),
  note: d.note.trim(),
  termsMarket: d.termsMarket,
  termsOff: [...d.termsOff].sort(),
  ...(d.priceCurrency === "USD" ? { priceCurrency: "USD" as const } : {}),
  // "Same as above" parts take the PO of the part above.
  models: shareSamePo(d.models.map(
    (m): SpareModel => ({
      id: m.id,
      productCode: m.code.trim(),
      pumpKind: m.pumpKind,
      lines: m.lines.map((l) => ({
        partNo: l.partNo,
        partName: l.partName,
        poNo: d.hasPo ? l.poNo.trim() : "",
        poDate: d.hasPo ? l.poDate : "",
        poSame: d.hasPo && l.poSame,
        qty: parseAmount(l.qty),
        // NA: no price, the amount NA and out of the totals.
        unitPrice: isNaPrice(l.unitPrice) ? null : parseAmount(l.unitPrice),
        ...(isNaPrice(l.unitPrice) ? { priceNa: true } : {}),
      })),
    }),
  )),
});

const partKey = (p: { partNo: string; partName: string }) => `${p.partNo}|${p.partName}`;

export default function SpareCommercial({
  projectId,
  project,
  onReviewedChange,
}: {
  projectId: string;
  project: CommercialSummary["project"];
  onReviewedChange: (at: string | null) => void;
}) {
  const olderVersion = !project.isLatest;
  // 360° View: every part of it, nothing changed.
  const { user: me } = useCurrentUser();
  const viewOnly = isView360Role(me?.role);
  const [loadError, setLoadError] = useState("");
  const [head, setHead] = useState<{ enquiryNo: string; enquiryDate: string | null; clientName: string | null } | null>(null);
  const [saved, setSaved] = useState<SpareQuote | null>(null);
  const [docEdits, setDocEdits] = useState<SpareDocEdits>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [pricesVersion, setPricesVersion] = useState(0);

  // The quotation, and what generating it needs.
  const [quotation, setQuotation] = useState<QuotationInfo | null>(null);
  const [quoteLoaded, setQuoteLoaded] = useState(false);
  const [clientTsm, setClientTsm] = useState<TsmOption | null>(null);
  const [tsmOptions, setTsmOptions] = useState<TsmOption[]>([]);
  const [tsmId, setTsmId] = useState("");
  const [erpSerial, setErpSerial] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");

  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [preview, setPreview] = useState<SpareQuoteSheet | null>(null);

  // Quote in USD (user, 2026-11-12): prices stay in INR; the totals and the document
  // also show USD at the rate fixed on the enquiry when it was switched on.
  const [fx, setFx] = useState<QuoteFx | undefined>(() => quoteFxOf(project));
  const [rateNow, setRateNow] = useState<number | null | undefined>(undefined);
  const [fxBusy, setFxBusy] = useState(false);
  const [fxError, setFxError] = useState("");
  useEffect(() => {
    getUsdInrSetting()
      .then((s) => setRateNow(s.rate))
      .catch(() => setRateNow(null));
  }, []);
  const changeCurrency = async (currency: "INR" | "USD", refreshRate = false) => {
    setFxBusy(true);
    setFxError("");
    try {
      const r = await setQuoteCurrency(projectId, currency, refreshRate);
      setFx(quoteFxOf(r));
      if (r.usdInrRate !== null) setRateNow((n) => n ?? r.usdInrRate);
      // The saved version compares against it: refresh "changed since saved".
      setPricesVersion((n) => n + 1);
    } catch (e) {
      setFxError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't change the currency.");
    } finally {
      setFxBusy(false);
    }
  };
  const inUsd = (inr: number) => (fx ? formatUsdCents(inr / fx.rate) : "");
  const [reviewBusy, setReviewBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSpareQuote(projectId)
      .then((d) => {
        if (cancelled) return;
        setHead({ enquiryNo: d.enquiryNo, enquiryDate: d.enquiryDate, clientName: d.clientName });
        setSaved(d.quote);
        setDraft(toDraft(d.quote));
        setDocEdits(d.docEdits);
      })
      .catch(() => !cancelled && setLoadError("Couldn't load the spare quotation."));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const loadQuotation = useCallback(async () => {
    const q = await getQuotation(projectId, SPARE_GROUP);
    setQuotation(q.quotation);
    setClientTsm(q.clientTsm);
    if (!q.clientTsm && !q.quotation) setTsmOptions(await listTsmOptions().catch(() => []));
    setQuoteLoaded(true);
    return q.quotation;
  }, [projectId]);
  useEffect(() => {
    loadQuotation().catch(() => setLoadError("Couldn't load the quotation."));
  }, [loadQuotation]);

  const dirty = useMemo(() => Boolean(draft && saved && JSON.stringify(toQuote(draft)) !== JSON.stringify(saved)), [draft, saved]);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setJustSaved(false);
  };
  const updateModel = (id: string, patch: Partial<ModelDraft>) => {
    setDraft((d) => (d ? { ...d, models: d.models.map((m) => (m.id === id ? { ...m, ...patch } : m)) } : d));
    setJustSaved(false);
  };
  const updateLine = (id: string, i: number, patch: Partial<LineDraft>) => {
    setDraft((d) =>
      d ? { ...d, models: d.models.map((m) => (m.id === id ? { ...m, lines: m.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) } : m)) } : d,
    );
    setJustSaved(false);
  };

  const save = async (): Promise<boolean> => {
    if (!draft) return false;
    if (draft.models.some((m) => !m.code.trim())) {
      setShowErrors(true);
      setSaveError("Every model needs its code before saving.");
      return false;
    }
    if ((parseAmount(draft.discountPct) ?? 0) > 100) {
      setSaveError("The discount can't be more than 100%.");
      return false;
    }
    setSaving(true);
    setSaveError("");
    try {
      const q = await saveSpareQuote(projectId, toQuote(draft));
      setSaved(q);
      setDraft(toDraft(q));
      setJustSaved(true);
      setShowErrors(false);
      setPricesVersion((n) => n + 1);
      return true;
    } catch (e) {
      setSaveError((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Leaving with unsaved changes (user, 2026-11-21): a link to another page in the portal
  // asks first - Save and leave, Leave without saving, or Stay. Closing or reloading the
  // tab gets the browser's own warning (beforeunload above).
  const router = useRouter();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!dirty || olderVersion) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      // Captured before the link's own handler: it doesn't navigate.
      e.preventDefault();
      e.stopPropagation();
      setSaveError("");
      setLeaveTo(url.pathname + url.search + url.hash);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [dirty, olderVersion]);
  const leave = async (saveFirst: boolean) => {
    if (!leaveTo) return;
    if (saveFirst) {
      setLeaving(true);
      const ok = await save();
      setLeaving(false);
      if (!ok) return;
    }
    const to = leaveTo;
    setLeaveTo(null);
    router.push(to);
  };

  const generate = async () => {
    if (!draft) return;
    setGenerating(true);
    setGenerateError("");
    try {
      await saveSpareQuote(projectId, toQuote(draft)).then((q) => {
        setSaved(q);
        setDraft(toDraft(q));
      });
      await createQuotation(projectId, SPARE_GROUP, clientTsm ? undefined : Number(tsmId), erpSerial.trim());
      await loadQuotation();
    } catch (e) {
      setGenerateError((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't generate the quotation. Try again.");
    } finally {
      setGenerating(false);
    }
  };

  // A ticked term's wording, typed on the Terms card: kept with the document's edits
  // (the same as editing it on the document), saved as you type.
  const termTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [termSave, setTermSave] = useState<"" | "saving" | "saved" | "error">("");
  const editTermWording = (id: string, text: string | null) => {
    const terms = { ...docEdits.terms };
    if (text === null) delete terms[id];
    else terms[id] = text;
    const next: SpareDocEdits = { ...docEdits, terms };
    if (!Object.keys(terms).length) delete next.terms;
    saveTermEdits(next);
  };
  // Terms added by hand and their dragged order go the same way (user, 2026-12-04).
  const saveTermEdits = (next: SpareDocEdits) => {
    for (const k of ["terms", "termsAdded", "termsOrder"] as const) if (next[k] === undefined) delete next[k];
    setDocEdits(next);
    setTermSave("saving");
    if (termTimer.current) clearTimeout(termTimer.current);
    termTimer.current = setTimeout(() => {
      saveSpareDocEdits(projectId, next)
        .then(() => {
          setTermSave("saved");
          setPricesVersion((n) => n + 1);
        })
        .catch(() => setTermSave("error"));
    }, 600);
  };

  const toggleReviewed = async (reviewed: boolean) => {
    setReviewBusy(true);
    try {
      const res = await setPricesReviewed(projectId, reviewed);
      onReviewedChange(res.pricesReviewedAt);
    } finally {
      setReviewBusy(false);
    }
  };

  const openPreview = async () => {
    if (!saved || !head) return;
    const q = await loadQuotation().catch(() => quotation);
    setPreview({
      ...(fx ? { fx } : {}),
      projectCode: head.enquiryNo,
      quote: saved,
      edits: docEdits,
      header: {
        clientName: head.clientName ?? "",
        enquiry: [head.enquiryNo, head.enquiryDate ? `Dt. ${dotDate(head.enquiryDate)}` : ""].filter(Boolean).join(", "),
        // The same no. on every version; the version in its own block (user, 2026-12-18).
        quotation: q ? `${q.erpNumber ?? q.number}, Dt. ${dotDate(q.quoteDate)}` : "",
        version: q ? versionText(q.nextClientVersion) : undefined,
        hidden: [],
      },
    });
  };

  // Stays editable after Save Version: Save again replaces the saved copy (user, 2026-11-11).
  const readOnly = olderVersion || viewOnly;
  const current = draft ? toQuote(draft) : null;
  const subtotal = current ? quoteSubtotal(current) : 0;
  const discount = current ? quoteDiscount(current) : 0;
  const packing = current ? quotePacking(current) : 0;
  // Priced in USD (user, 2026-11-25): typed and shown in USD, no conversion, so the
  // Quote in USD conversion is off for it.
  const usdTyped = draft?.priceCurrency === "USD";
  const shownFx = usdTyped ? undefined : fx;
  const money = usdTyped ? formatUsdCents : formatInr;
  const sendBlock = saved
    ? (spareQuoteProblem(saved) ?? (project.versionNo > 0 && !project.pricesReviewedAt ? "Tick Prices reviewed first." : null))
    : null;

  // The client's old spare price sheets on SharePoint (user, 2026-11-16).
  const [showSpareRef, setShowSpareRef] = useState(false);
  const header = (
    <>
    <PageHeader
      icon={<PartsIcon />}
      title="Spare Quotation"
      subtitle={[project.code, project.name].filter(Boolean).join(" · ")}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <Badge tone="warning" dot>Unsaved changes</Badge>}
          {termSave && (
            <span className={`text-[12.5px] font-medium ${termSave === "error" ? "text-destructive" : "text-muted-foreground"}`}>
              {termSave === "saving" ? "Saving terms…" : termSave === "saved" ? "Terms saved" : "Couldn't save the terms"}
            </span>
          )}
          {justSaved && !dirty && <Badge tone="success" dot>Saved</Badge>}
          {quotation && (
            <button type="button" className={btn} onClick={() => void openPreview()} disabled={dirty || !saved?.models.length} title={dirty ? "Save your changes first" : undefined}>
              <Eye /> Quotation document
            </button>
          )}
          {quotation && !readOnly && (
            <button type="button" className={btnPrimary} onClick={() => void save()} disabled={saving || !dirty}>
              <Save /> {saving ? "Saving…" : "Save"}
            </button>
          )}
          <button type="button" className={btn} onClick={() => setShowSpareRef(true)} title="The client's past spare price sheets on SharePoint">
            <FileSpreadsheet /> Client Spare Ref
          </button>
          <Link href="/projects" className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft /> Back to Enquiries
          </Link>
        </div>
      }
    />
    {showSpareRef && <ClientPriceRefModal kind="spare" clientCode={project.clientCode} clientName={project.name} onClose={() => setShowSpareRef(false)} />}
    </>
  );

  if (loadError || !draft || !quoteLoaded) {
    return (
      <div className="min-h-full bg-background">
      <div className="flex w-full flex-col gap-5 px-4 py-5 sm:px-6 min-[1101px]:px-0">
        {header}
        <div className={`${cardCls} p-6 text-center text-[13px] ${loadError ? "text-destructive" : "text-muted-foreground"}`}>
          {loadError || "Loading…"}
        </div>
      </div>
      </div>
    );
  }

  const poFields = (
    <>
    <label className="flex w-fit cursor-pointer items-center gap-2 text-[13px] font-medium text-foreground">
      <input type="checkbox" className={checkCls} checked={draft.hasPo} onChange={(e) => update({ hasPo: e.target.checked })} />
      Reference PO
    </label>
    {draft.hasPo && (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-[12.5px] text-muted-foreground">
          Each part&apos;s reference PO No. and date go in its row below. Tick <b className="font-medium text-foreground">Same as above</b> on a part to use the PO of the part above it - the documents print them as one PO cell.
        </p>
        {draft.models.reduce((n, m) => n + m.lines.length, 0) > 1 && (
          <button
            type="button"
            className={buttonVariants({ variant: "outline", size: "sm" })}
            onClick={() => {
              let first = true;
              update({
                models: draft.models.map((m) => ({
                  ...m,
                  lines: m.lines.map((l) => {
                    const poSame = !first;
                    first = false;
                    return { ...l, poSame };
                  }),
                })),
              });
            }}
          >
            Same PO for all parts
          </button>
        )}
      </div>
    )}
    </>
  );

  return (
    <div className="min-h-full bg-background">
    <div className="flex w-full flex-col gap-5 px-4 py-5 sm:px-6 min-[1101px]:px-0">
      {header}

      {olderVersion && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-info/25 bg-info/8 px-3.5 py-2.5 text-[12.5px] text-foreground">
          <Badge tone="info">View only</Badge>
          This is an older version of the enquiry - nothing here can be changed. Work on the latest version from the Enquiries list.
        </p>
      )}

      {!quotation ? (
        <fieldset disabled={readOnly} className={`m-0 flex min-w-0 flex-col gap-4 p-4 ${cardCls}`}>
          <div>
            <h2 className="text-[13px] font-semibold text-foreground">Generate the quotation</h2>
            <p className="text-[12px] text-muted-foreground">The TSM and serial are needed to generate. Models and parts come next (with each part&apos;s reference PO if you tick it).</p>
          </div>
          {poFields}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className={labelCls}>TSM <span className="text-destructive">*</span></span>
              {clientTsm ? (
                <span className="py-1.5 text-[13px] font-medium text-foreground">
                  {clientTsm.name} ({clientTsm.initials})<span className="ml-1.5 font-normal text-muted-foreground">· the client&apos;s rep in sales</span>
                </span>
              ) : (
                <select className={inputCls} value={tsmId} aria-label="TSM" onChange={(e) => setTsmId(e.target.value)}>
                  <option value="">Pick the TSM</option>
                  {tsmOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.initials}){o.zone ? ` · ${o.zone}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>Quotation No. serial (ERP) <span className="text-destructive">*</span></span>
              <input className={`${inputCls} font-mono uppercase`} value={erpSerial} maxLength={30} inputMode="numeric" onChange={(e) => setErpSerial(e.target.value.replace(/\D/g, ""))} />
            </label>
          </div>
          {generateError && <Alert>{generateError}</Alert>}
          <div>
            <button type="button" className={btnPrimary} onClick={() => void generate()} disabled={generating || (!clientTsm && !tsmId) || !erpSerial.trim()}>
              <ListChecks /> {generating ? "Generating…" : "Generate quotation"}
            </button>
          </div>
        </fieldset>
      ) : (
        <>
          <QuotationPanel
            projectId={projectId}
            group={SPARE_GROUP}
            hasUnsavedPrices={dirty}
            pricesVersion={pricesVersion}
            onGenerate={() => {}}
            readOnly={readOnly}
            sendBlock={sendBlock}
            onChanged={setQuotation}
          />

          <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            {project.versionNo > 0 && (
              <label className={`flex cursor-pointer flex-wrap items-center gap-2.5 px-4 py-3 text-[13px] text-foreground/85 ${cardCls}`}>
                <input
                  type="checkbox"
                  className={checkCls}
                  checked={Boolean(project.pricesReviewedAt)}
                  disabled={reviewBusy}
                  onChange={(e) => void toggleReviewed(e.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <b className="font-medium text-foreground">Prices reviewed</b> - I have checked the parts and prices copied from V{project.versionNo - 1}. Needed before Save Version.
                </span>
              </label>
            )}

            <section className={`flex flex-col gap-2 p-4 ${cardCls}`}>
              {poFields}
            </section>

            {draft.models.map((m, index) => (
              <ModelCard
                key={m.id}
                index={index}
                model={m}
                showErrors={showErrors}
                hasPo={draft.hasPo}
                resolved={current?.models[index]?.lines ?? []}
                partAbove={draft.models.slice(0, index).some((x) => x.lines.length > 0)}
                fx={shownFx}
                usd={usdTyped}
                onChange={(patch) => updateModel(m.id, patch)}
                onLineChange={(i, patch) => updateLine(m.id, i, patch)}
                onPickParts={() => setPickingFor(m.id)}
                onRemove={() => setRemoving(m.id)}
              />
            ))}

            <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${cardCls}`}>
              <button
                type="button"
                className={btn}
                onClick={() =>
                  update({
                    models: [...draft.models, { id: crypto.randomUUID(), code: "", pumpKind: "PCP", lines: [] }],
                  })
                }
              >
                <Plus /> Add model
              </button>
              <span className="text-[13px] text-muted-foreground">
                Total <b className="ml-1 font-mono font-semibold text-foreground tabular-nums">{money(subtotal)}</b>
                {shownFx && <span className="ml-1.5 font-mono text-[12.5px] text-primary tabular-nums">{inUsd(subtotal)}</span>}
              </span>
            </div>

            <section className={`flex flex-col gap-3 p-4 ${cardCls}`}>
              <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2">
                <div className="flex items-center gap-2" title="USD: type every price in USD; the quotation prints them as they are, nothing converted.">
                  <span className="text-[12px] text-muted-foreground">Prices in</span>
                  <div className="inline-flex h-7 items-center rounded-md bg-muted p-0.5 ring-1 ring-border ring-inset" role="radiogroup" aria-label="Prices typed in">
                    {(["INR", "USD"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={draft.priceCurrency === c}
                        onClick={() => update({ priceCurrency: c })}
                        className={`h-full rounded-[5px] px-2.5 text-[12px] font-medium transition-[color,background-color,box-shadow] ${draft.priceCurrency === c ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.1)]" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        {c === "INR" ? "INR (₹)" : "USD ($)"}
                      </button>
                    ))}
                  </div>
                </div>
                {usdTyped ? (
                  <span className="text-[12px] text-muted-foreground">Typed in USD and quoted as they are - nothing converted.</span>
                ) : (
                  <UsdToggle fx={fx} rateNow={rateNow} busy={fxBusy} onChange={(c, r) => void changeCurrency(c, r)} />
                )}
                {fxError && <Alert className="py-1.5">{fxError}</Alert>}
              </div>
              <div className="flex flex-wrap items-end justify-end gap-x-6 gap-y-3">
                <label className="flex w-[130px] flex-col gap-1">
                  <span className={labelCls}>Discount %</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    inputMode="decimal"
                    className={`${inputCls} text-right font-mono tabular-nums`}
                    value={draft.discountPct}
                    onChange={(e) => update({ discountPct: e.target.value })}
                  />
                </label>
                {discount > 0 && (
                  <span className="pb-2 text-[13px] text-muted-foreground">
                    Discount <b className="font-mono font-semibold text-foreground tabular-nums">-{money(discount)}</b>
                    {shownFx && <span className="ml-1.5 font-mono text-[12px] text-primary tabular-nums">-{inUsd(discount)}</span>}
                  </span>
                )}
                {/* After the discount; ticked, it is added to the Grand Total (user, 2026-12-04). */}
                <label className="flex items-center gap-2 pb-2 text-[13px] text-foreground">
                  <input type="checkbox" className={checkCls} checked={draft.packing} onChange={(e) => update({ packing: e.target.checked })} />
                  {SPARE_PACKING_LABEL}
                  {packing > 0 && (
                    <>
                      <b className="font-mono font-semibold tabular-nums">+{money(packing)}</b>
                      {shownFx && <span className="font-mono text-[12px] text-primary tabular-nums">+{inUsd(packing)}</span>}
                    </>
                  )}
                </label>
                <span className="pb-1.5 text-[13px] font-medium text-foreground">
                  Grand total <b className="ml-1 font-mono text-[16px] font-semibold text-foreground tabular-nums">{money(subtotal - discount + packing)}</b>
                  {shownFx && <span className="ml-1.5 font-mono text-[13px] font-semibold text-primary tabular-nums">{inUsd(subtotal - discount + packing)}</span>}
                </span>
              </div>
              <label className="flex flex-col gap-1">
                <span className={labelCls}>Note</span>
                <textarea className={inputCls} rows={2} maxLength={2000} value={draft.note} onChange={(e) => update({ note: e.target.value })} />
              </label>
            </section>

            <TermsSection market={draft.termsMarket} off={draft.termsOff} packing={draft.packing} edits={docEdits} readOnly={readOnly} onChange={update} onWording={editTermWording} onEdits={saveTermEdits} />
            {saveError && <Alert>{saveError}</Alert>}
          </fieldset>
        </>
      )}

      {pickingFor &&
        (() => {
          const m = draft.models.find((x) => x.id === pickingFor);
          return m ? (
            <PartPicker
              model={m}
              onClose={() => setPickingFor(null)}
              onSave={(lines) => {
                updateModel(m.id, { lines });
                setPickingFor(null);
              }}
            />
          ) : null;
        })()}

      <ConfirmDialog
        open={removing !== null}
        title="Remove this model?"
        description="The model and its parts leave the quotation when you save."
        confirmLabel="Remove model"
        tone="danger"
        onConfirm={() => {
          update({ models: draft.models.filter((m) => m.id !== removing) });
          setRemoving(null);
        }}
        onClose={() => setRemoving(null)}
      />

      {preview && <QuotePreview projectId={projectId} sheet={preview} readOnly={readOnly} onClose={() => setPreview(null)} onEdited={setDocEdits} />}

      <Dialog open={leaveTo !== null} onOpenChange={(o) => !o && !leaving && setLeaveTo(null)}>
        <DialogContent className="max-w-[460px]">
          <DialogHeader>
            <DialogTitle>Save the spare quotation?</DialogTitle>
            <DialogDescription>You have changes that aren&apos;t saved. Save them before leaving this page?</DialogDescription>
          </DialogHeader>
          {saveError && (
            <DialogBody>
              <Alert>{saveError}</Alert>
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={leaving} onClick={() => setLeaveTo(null)}>
              Stay
            </Button>
            <button type="button" className={buttonVariants({ variant: "ghost-destructive" })} disabled={leaving} onClick={() => void leave(false)}>
              Leave without saving
            </button>
            <Button disabled={leaving} onClick={() => void leave(true)}>
              <Save /> {leaving ? "Saving…" : "Save and leave"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </div>
  );
}

function ModelCard({
  index,
  model,
  hasPo,
  resolved,
  partAbove,
  fx,
  usd,
  showErrors,
  onChange,
  onLineChange,
  onPickParts,
  onRemove,
}: {
  index: number;
  model: ModelDraft;
  /** Reference PO ticked: each part has its PO No. and date. */
  hasPo: boolean;
  /** The lines as saved: a "same as above" part's PO resolved from the part above. */
  resolved: SpareLine[];
  /** An earlier model has parts: this model's first part can be "same as above". */
  partAbove: boolean;
  /** Quoted in USD: amounts also in USD. */
  fx: QuoteFx | undefined;
  /** Priced in USD: prices typed and shown in USD. */
  usd: boolean;
  showErrors: boolean;
  onChange: (patch: Partial<ModelDraft>) => void;
  onLineChange: (i: number, patch: Partial<LineDraft>) => void;
  onPickParts: () => void;
  onRemove: () => void;
}) {
  const subtotal = model.lines.reduce((s, l) => s + lineAmount({ qty: parseAmount(l.qty), unitPrice: parseAmount(l.unitPrice) }), 0);
  const money = usd ? formatUsdCents : formatInr;

  return (
    <section className={`overflow-hidden ${cardCls}`}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2.5">
        <p className="text-[13px] font-semibold text-foreground">Model {index + 1}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">
            Sub-total <b className="font-mono font-semibold text-foreground tabular-nums">{money(subtotal)}</b>
            {fx && <span className="ml-1.5 font-mono text-[12px] text-primary tabular-nums">{formatUsdCents(subtotal / fx.rate)}</span>}
          </span>
          <button type="button" className={buttonVariants({ variant: "ghost-destructive", size: "sm" })} onClick={onRemove}>
            <Trash2 /> Remove
          </button>
        </div>
      </header>

      <div className="flex max-w-[620px] flex-col gap-1 px-4 pt-3">
        <span className={labelCls}>Model code</span>
        <ProductCodeSelect freeText value={model.code} invalid={showErrors && !model.code.trim()} onChange={(code) => onChange({ code })} />
        {showErrors && !model.code.trim() && <span className="text-[11.5px] font-medium text-destructive">Pick or type the model code.</span>}
      </div>

      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <label className="flex items-center gap-2">
          <span className={labelCls}>Parts list</span>
          <select
            className={`${inputCls} w-auto`}
            value={model.pumpKind}
            onChange={(e) => onChange({ pumpKind: e.target.value === "MMP" || e.target.value === "OTHER" ? e.target.value : "PCP" })}
          >
            <option value="PCP">Screw Pump (PCP)</option>
            <option value="MMP">Rota Pump (MMP)</option>
            <option value="OTHER">Others (type the parts)</option>
          </select>
        </label>
        <button type="button" className={btn} onClick={onPickParts}>
          <ListChecks />
          {model.pumpKind === "OTHER" ? (model.lines.length ? `Add parts (${model.lines.length})` : "Add parts") : model.lines.length ? `Select parts (${model.lines.length})` : "Select parts"}
        </button>
      </div>

      {model.lines.length > 0 && (
        <div className="overflow-x-auto border-t border-border">
          <table className={`w-full text-[13px] ${hasPo ? "min-w-[1040px]" : "min-w-[640px]"}`}>
            <thead>
              <tr className="border-b border-border bg-muted/60 text-left text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                <th className="px-4 py-2">Part No.</th>
                <th className="px-4 py-2">Description (editable)</th>
                {hasPo && <th className="w-[80px] px-2 py-2 text-center" title="Same reference PO No. / date as the part above">Same as above</th>}
                {hasPo && <th className="w-[160px] px-2 py-2">Ref. PO No.</th>}
                {hasPo && <th className="w-[150px] px-2 py-2">PO date</th>}
                <th className="w-[110px] px-2 py-2 text-right">Qty</th>
                <th className="w-[150px] px-2 py-2 text-right">Unit price ({usd ? "$" : "₹"})</th>
                <th className="w-[140px] px-4 py-2 text-right">Amount</th>
                <th className="w-[44px]" aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {model.lines.map((l, i) => {
                const qty = parseAmount(l.qty);
                const price = parseAmount(l.unitPrice);
                const na = isNaPrice(l.unitPrice);
                // "Same as above": the PO of the part above, shown but not editable here.
                const canSame = i > 0 || partAbove;
                const same = hasPo && canSame && l.poSame;
                const po = same ? (resolved[i] ?? l) : l;
                return (
                  <tr key={i} className="border-b border-border transition-colors last:border-b-0 hover:bg-muted/50">
                    <td className="px-4 py-1.5 font-mono text-[12.5px] text-muted-foreground">{l.partNo || "—"}</td>
                    <td className="px-2 py-1.5">
                      <input
                        className={`${inputCls} py-1.5`}
                        value={l.partName}
                        maxLength={200}
                        aria-label={`Description of part ${l.partNo || i + 1}`}
                        onChange={(e) => onLineChange(i, { partName: e.target.value })}
                      />
                    </td>
                    {hasPo && (
                      <td className="px-2 py-1.5 text-center">
                        {canSame && (
                          <input
                            type="checkbox"
                            className={checkCls}
                            checked={same}
                            title="Same reference PO No. / date as the part above"
                            aria-label={`${l.partName}: same reference PO as the part above`}
                            onChange={(e) =>
                              // Unticked: starts from the shared PO, to edit.
                              onLineChange(i, e.target.checked ? { poSame: true } : { poSame: false, poNo: po.poNo, poDate: po.poDate })
                            }
                          />
                        )}
                      </td>
                    )}
                    {hasPo && (
                      <td className="px-2 py-1.5">
                        <input
                          className={`${inputCls} py-1.5 ${!same && showErrors && !l.poNo.trim() && l.poDate ? "border-destructive" : ""}`}
                          value={po.poNo}
                          disabled={same}
                          maxLength={120}
                          placeholder="e.g. 2025-26/106"
                          aria-label={`Reference PO No. of ${l.partName}`}
                          onChange={(e) => onLineChange(i, { poNo: e.target.value })}
                        />
                      </td>
                    )}
                    {hasPo && (
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          className={`${inputCls} py-1.5 ${!same && showErrors && l.poNo.trim() && !l.poDate ? "border-destructive" : ""}`}
                          value={po.poDate}
                          disabled={same}
                          aria-label={`Reference PO date of ${l.partName}`}
                          onChange={(e) => onLineChange(i, { poDate: e.target.value })}
                        />
                      </td>
                    )}
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        className={`${inputCls} py-1.5 text-right font-mono tabular-nums`}
                        value={l.qty}
                        aria-label={`Quantity of ${l.partName}`}
                        onChange={(e) => onLineChange(i, { qty: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      {/* A price, or NA (the amount NA, out of the totals). */}
                      <input
                        type="text"
                        className={`${inputCls} py-1.5 text-right font-mono tabular-nums`}
                        value={l.unitPrice}
                        title="A price, or NA"
                        aria-label={`Unit price of ${l.partName}`}
                        onChange={(e) => onLineChange(i, { unitPrice: e.target.value })}
                      />
                    </td>
                    <td className="px-4 py-1.5 text-right font-mono text-foreground tabular-nums">
                      {na ? "NA" : money(lineAmount({ qty, unitPrice: price }))}
                      {fx && !na && <span className="block text-[11.5px] text-primary">{formatUsdCents(lineAmount({ qty, unitPrice: price }) / fx.rate)}</span>}
                    </td>
                    <td className="pr-3 text-right">
                      <button
                        type="button"
                        className={buttonVariants({ variant: "ghost-destructive", size: "icon-sm" })}
                        aria-label={`Remove ${l.partName}`}
                        onClick={() => onChange({ lines: model.lines.filter((_, j) => j !== i) })}
                      >
                        <X />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Domestic or Export, and which of its terms the document shows. Terms can be added
 *  (Add term) and dragged into any place by their grip (user, 2026-12-04). */
function TermsSection({
  market,
  off,
  packing,
  edits,
  readOnly,
  onChange,
  onWording,
  onEdits,
}: {
  market: TermsMarket;
  off: string[];
  /** Exportworthy Packing Charges ticked: its term joins the list when none says so. */
  packing: boolean;
  edits: SpareDocEdits;
  readOnly: boolean;
  onChange: (patch: { termsMarket?: TermsMarket; termsOff?: string[] }) => void;
  /** A ticked term's wording typed here; null = back to the standard wording. */
  onWording: (id: string, text: string | null) => void;
  /** The terms added by hand and their order (kept with the document's edits). */
  onEdits: (next: SpareDocEdits) => void;
}) {
  const list = orderedSpareTerms(market, edits, { packing, termsOff: off });
  // Dragging: the row whose grip is held, the row being dragged and the row it is over.
  const [armed, setArmed] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const endDrag = () => {
    setArmed(null);
    setDragId(null);
    setOverId(null);
  };
  /** Puts `from` where `to` is (after it going down, before it going up). */
  const move = (from: string, to: string) => {
    if (from === to) return;
    const ids = list.map((t) => t.id);
    const toIndex = ids.indexOf(to);
    if (toIndex < 0 || !ids.includes(from)) return;
    const next = ids.filter((id) => id !== from);
    next.splice(toIndex, 0, from);
    onEdits({ ...edits, termsOrder: { ...edits.termsOrder, [market]: next } });
  };
  const added = edits.termsAdded?.[market] ?? [];
  const setAdded = (rows: SpareTerm[], extra: Partial<SpareDocEdits> = {}) => {
    const termsAdded = { ...edits.termsAdded, [market]: rows };
    if (!rows.length) delete termsAdded[market];
    onEdits({ ...edits, ...extra, termsAdded: Object.keys(termsAdded).length ? termsAdded : undefined });
  };
  const [focusId, setFocusId] = useState<string | null>(null);
  const addTerm = () => {
    const id = `x${crypto.randomUUID().slice(0, 8)}`;
    setFocusId(id);
    setAdded([...added, { id, text: "" }]);
  };
  const setAddedText = (id: string, text: string) => {
    const terms = { ...edits.terms };
    delete terms[id];
    setAdded(
      added.map((t) => (t.id === id ? { ...t, text } : t)),
      { terms: Object.keys(terms).length ? terms : undefined },
    );
  };
  const deleteAdded = (id: string) => {
    const terms = { ...edits.terms };
    delete terms[id];
    const order = edits.termsOrder?.[market]?.filter((x) => x !== id);
    const termsOrder = { ...edits.termsOrder, [market]: order };
    if (!order?.length) delete termsOrder[market];
    setAdded(
      added.filter((t) => t.id !== id),
      { terms: Object.keys(terms).length ? terms : undefined, termsOrder: Object.keys(termsOrder).length ? termsOrder : undefined },
    );
  };

  const row = (t: SpareTerm & { added?: true }, n: number, disabled = false, handle?: ReactNode) => {
    const wording = edits.terms?.[t.id] ?? t.text;
    const ticked = t.added || !off.includes(t.id);
    const edited = !t.added && edits.terms?.[t.id] !== undefined && edits.terms[t.id] !== t.text;
    return (
      <div className={`flex items-start gap-2.5 rounded-md px-2 py-1.5 text-[12.5px] ${disabled ? "opacity-50" : "hover:bg-muted/60"}`}>
        {handle}
        {t.added ? (
          <span className="mt-1 w-4 shrink-0" aria-hidden />
        ) : (
          <input
            type="checkbox"
            className={`mt-1 ${checkCls}`}
            checked={ticked}
            disabled={disabled}
            aria-label={`Show term ${n}`}
            onChange={() => onChange({ termsOff: ticked ? [...off, t.id] : off.filter((x) => x !== t.id) })}
          />
        )}
        <span className="mt-0.5 w-5 shrink-0 text-right font-mono text-muted-foreground">{n}</span>
        {ticked && !disabled ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <textarea
              className="w-full rounded-md border border-input bg-card px-2 py-1 text-[12.5px] text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:bg-transparent"
              rows={Math.min(8, Math.max(1, Math.ceil(wording.length / 120) + wording.split("\n").length - 1))}
              value={wording}
              placeholder={t.added ? "Type the term, e.g. Inspection : At our works" : undefined}
              autoFocus={focusId === t.id}
              aria-label={`Term ${n} wording`}
              onChange={(e) => (t.added ? setAddedText(t.id, e.target.value) : onWording(t.id, e.target.value))}
            />
            {edited && (
              <button type="button" className="inline-flex items-center gap-1 self-start text-[11.5px] font-medium text-primary hover:underline" onClick={() => onWording(t.id, null)}>
                <RotateCcw className="size-3" /> Reset to the standard wording
              </button>
            )}
          </div>
        ) : (
          <span className="line-clamp-3 min-w-0 flex-1 whitespace-pre-line text-foreground" title={wording}>
            {wording}
          </span>
        )}
        {t.added && !readOnly && (
          <button
            type="button"
            className="mt-0.5 shrink-0 rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            title="Delete this term"
            aria-label={`Delete term ${n}`}
            onClick={() => deleteAdded(t.id)}
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    );
  };
  const refTicked = !off.includes(WARRANTY_TERM[market]);
  const noClause = refTicked && SPARE_WARRANTY.every((t) => off.includes(t.id));
  const dragIndex = dragId ? list.findIndex((t) => t.id === dragId) : -1;

  return (
    <section className={`flex flex-col overflow-hidden ${cardCls}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-[13px] font-semibold text-foreground">Terms and conditions</h2>
          <p className="text-[12px] text-muted-foreground">
            Tick what shows on the quotation document. The wording of a ticked term can be edited here; drag a term by its grip to move it.
          </p>
        </div>
        <Tabs value={market} onValueChange={(v) => { const m = TERMS_MARKETS.find((x) => x.value === v); if (m) onChange({ termsMarket: m.value }); }}>
          <TabsList aria-label="Terms market">
            {TERMS_MARKETS.map((m) => (
              <TabsTrigger key={m.value} value={m.value}>
                {m.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="flex flex-col p-2" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOverId(null)}>
        {list.map((t, i) => {
          const over = overId === t.id && dragId !== null && dragId !== t.id;
          // The line shows where the term will land: below the row going down, above it going up.
          const mark = over ? (dragIndex < i ? "shadow-[inset_0_-2px_0_var(--color-primary)]" : "shadow-[inset_0_2px_0_var(--color-primary)]") : "";
          const handle = readOnly ? (
            <span className="mt-0.5 w-4 shrink-0" aria-hidden />
          ) : (
            <button
              type="button"
              className="mt-0.5 shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
              title="Drag to move (or use the arrow keys)"
              aria-label={`Move term ${i + 1}`}
              onMouseDown={() => setArmed(t.id)}
              onMouseUp={() => !dragId && setArmed(null)}
              onKeyDown={(e) => {
                const to = e.key === "ArrowUp" ? list[i - 1] : e.key === "ArrowDown" ? list[i + 1] : undefined;
                if (!to) return;
                e.preventDefault();
                move(t.id, to.id);
              }}
            >
              <GripVertical className="size-3.5" />
            </button>
          );
          return (
            <div
              key={t.id}
              draggable={!readOnly && armed === t.id}
              onDragStart={(e) => {
                setDragId(t.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", t.id);
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overId !== t.id) setOverId(t.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId) move(dragId, t.id);
                endDrag();
              }}
              onDragEnd={endDrag}
              className={`rounded-md transition-opacity ${dragId === t.id ? "opacity-40" : ""} ${mark}`}
            >
              {row(t, i + 1, false, handle)}
            </div>
          );
        })}
        {!readOnly && (
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-1.5 self-start rounded-md px-2 py-1.5 text-[12.5px] font-medium text-primary hover:bg-primary/8"
            onClick={addTerm}
          >
            <Plus className="size-3.5" /> Add term
          </button>
        )}
      </div>
      <div className="flex flex-col border-t border-border p-2 pt-3">
        <p className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{SPARE_WARRANTY_HEADING}</p>
        {!refTicked && <p className="px-2 pb-1 text-[12px] text-muted-foreground">Not printed: the Warranty Clause term above is unticked.</p>}
        {noClause && <p className="px-2 pb-1 text-[12px] text-warning">The Warranty Clause term says &ldquo;As attached&rdquo;, but no clause is ticked.</p>}
        {SPARE_WARRANTY.map((t, i) => (
          <div key={t.id}>{row(t, i + 1, !refTicked)}</div>
        ))}
      </div>
    </section>
  );
}

/** Tick the parts of this model from its parts list, or name others. */
/** Picks a model's parts from its parts list (spare_part_list_items). A part named under
 *  Others joins that list for next time; a part of the list can be corrected or deleted
 *  (pencil / bin), as on SO to Dispatch's part drawings. Quotations keep their parts as
 *  they were named. */
function PartPicker({ model, onClose, onSave }: { model: ModelDraft; onClose: () => void; onSave: (lines: LineDraft[]) => void }) {
  const { user } = useCurrentUser();
  const canEdit = canEditSpareParts(user?.role);
  const [list, setList] = useState<SparePart[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const listKeys = useMemo(() => new Set((list ?? []).map((p) => partKey({ partNo: p.part_no, partName: p.part_name }))), [list]);
  const [picked, setPicked] = useState<LineDraft[]>(model.lines);
  const [find, setFind] = useState("");
  const [otherNo, setOtherNo] = useState("");
  const [otherName, setOtherName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; partNo: string; partName: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SparePart | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let cancelled = false;
    listSpareParts(model.pumpKind)
      .then((parts) => !cancelled && setList(parts))
      .catch(() => !cancelled && setLoadError("Couldn't load the parts list."));
    return () => {
      cancelled = true;
    };
  }, [model.pumpKind]);

  const errorText = (e: unknown, fallback: string) => (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? fallback;
  const q = find.trim().toLowerCase();
  const matches = (p: { part_no: string; part_name: string }) => !q || p.part_no.toLowerCase().includes(q) || p.part_name.toLowerCase().includes(q);
  const parts = list ?? [];
  const sections = [...new Set(parts.map((p) => p.section))];
  // Picked but not in the list (deleted from it, or quoted before it was kept).
  const others = picked.filter((l) => !listKeys.has(partKey(l)));
  const newLine = (partNo: string, partName: string): LineDraft => ({ partNo, partName, poNo: "", poDate: "", poSame: false, qty: "", unitPrice: "" });

  const toggle = (partNo: string, partName: string) => {
    const key = partKey({ partNo, partName });
    setPicked((cur) => (cur.some((l) => partKey(l) === key) ? cur.filter((l) => partKey(l) !== key) : [...cur, newLine(partNo, partName)]));
  };
  // A part named here joins the list for next time, and is ticked now.
  const addOther = async () => {
    const partName = otherName.trim();
    if (!partName || adding) return;
    const partNo = otherNo.trim();
    setActionError("");
    let item = { part_no: partNo, part_name: partName };
    if (canEdit) {
      setAdding(true);
      try {
        const saved = await addSparePart(model.pumpKind, partNo, partName);
        item = saved;
        setList((cur) => (cur && !cur.some((p) => p.id === saved.id) ? [...cur, saved] : cur));
      } catch (e) {
        setActionError(errorText(e, "Couldn't add the part to the list."));
        setAdding(false);
        return;
      }
      setAdding(false);
    }
    if (!picked.some((l) => partKey(l) === partKey({ partNo: item.part_no, partName: item.part_name }))) setPicked((cur) => [...cur, newLine(item.part_no, item.part_name)]);
    setOtherNo("");
    setOtherName("");
  };
  // Corrected: ticked, it stays ticked under its new name (its qty and price kept).
  const saveEdit = async () => {
    if (!editing) return;
    const was = parts.find((p) => p.id === editing.id);
    setBusyId(editing.id);
    setActionError("");
    try {
      const saved = await updateSparePart(editing.id, editing.partNo.trim(), editing.partName.trim());
      setList((cur) => cur && cur.map((p) => (p.id === saved.id ? saved : p)));
      if (was) {
        const oldKey = partKey({ partNo: was.part_no, partName: was.part_name });
        setPicked((cur) => cur.map((l) => (partKey(l) === oldKey ? { ...l, partNo: saved.part_no, partName: saved.part_name } : l)));
      }
      setEditing(null);
    } catch (e) {
      setActionError(errorText(e, "Couldn't save the part."));
    } finally {
      setBusyId(null);
    }
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    const part = deleting;
    setDeleting(null);
    setBusyId(part.id);
    setActionError("");
    try {
      await deleteSparePart(part.id);
      setList((cur) => cur && cur.filter((p) => p.id !== part.id));
    } catch (e) {
      setActionError(errorText(e, "Couldn't delete the part."));
    } finally {
      setBusyId(null);
    }
  };

  const smallInput = "h-7 rounded-md border border-input bg-card px-2 text-[12.5px] text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25";
  const iconBtn = "rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" className="max-w-[720px]">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle>{parts.length ? "Select parts" : "Add parts"}</DialogTitle>
              <DialogDescription className="font-mono break-all">{model.code || "No code yet"}</DialogDescription>
            </div>
            <Badge tone={picked.length ? "primary" : "neutral"} className="mt-0.5 shrink-0">
              {picked.length} picked
            </Badge>
          </div>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {loadError && <Alert>{loadError}</Alert>}
          {actionError && <Alert>{actionError}</Alert>}
          {!list && !loadError && <p className="py-4 text-center text-[13px] text-muted-foreground">Loading the parts list…</p>}
          {parts.length > 0 && (
            <>
              <input className={inputCls} type="search" value={find} placeholder="Find a part by name or number…" aria-label="Find a part" onChange={(e) => setFind(e.target.value)} />
              <section className="rounded-md border border-border p-3">
                {sections.map((sec) => {
                  const shown = parts.filter((p) => p.section === sec && matches(p));
                  if (shown.length === 0) return null;
                  return (
                    <div key={sec} className="mb-3 last:mb-0">
                      <p className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{sec}</p>
                      <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                        {shown.map((p) => {
                          if (editing?.id === p.id) {
                            return (
                              <div key={p.id} className="flex items-center gap-1.5 rounded-md border border-primary/40 px-2 py-1">
                                <input
                                  className={`${smallInput} w-[64px] font-mono`}
                                  value={editing.partNo}
                                  maxLength={40}
                                  placeholder="No."
                                  aria-label="Part No."
                                  onChange={(e) => setEditing({ ...editing, partNo: e.target.value })}
                                />
                                <input
                                  className={`${smallInput} min-w-0 flex-1`}
                                  value={editing.partName}
                                  maxLength={200}
                                  aria-label="Part name"
                                  autoFocus
                                  onChange={(e) => setEditing({ ...editing, partName: e.target.value })}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void saveEdit();
                                    } else if (e.key === "Escape") {
                                      e.stopPropagation();
                                      setEditing(null);
                                    }
                                  }}
                                />
                                <button type="button" className={`${iconBtn} text-success hover:text-success`} onClick={() => void saveEdit()} disabled={busyId === p.id || !editing.partName.trim()} aria-label="Save part">
                                  {busyId === p.id ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                                </button>
                                <button type="button" className={iconBtn} onClick={() => setEditing(null)} aria-label="Cancel">
                                  <X className="size-4" />
                                </button>
                              </div>
                            );
                          }
                          const on = picked.some((l) => partKey(l) === partKey({ partNo: p.part_no, partName: p.part_name }));
                          return (
                            <label key={p.id} className={`group flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[12.5px] transition-colors ${on ? "bg-primary/6" : "hover:bg-muted"}`}>
                              <input type="checkbox" className={checkCls} checked={on} onChange={() => toggle(p.part_no, p.part_name)} />
                              <span className="w-[46px] shrink-0 font-mono text-[12px] text-muted-foreground">{p.part_no || "—"}</span>
                              <span className="min-w-0 flex-1 text-foreground">{p.part_name}</span>
                              {canEdit && (
                                <span className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    className={iconBtn}
                                    aria-label={`Edit ${p.part_name}`}
                                    title="Edit this part in the list"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setEditing({ id: p.id, partNo: p.part_no, partName: p.part_name });
                                    }}
                                  >
                                    <Pencil className="size-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    className={`${iconBtn} hover:text-destructive`}
                                    aria-label={`Delete ${p.part_name}`}
                                    title="Delete this part from the list"
                                    disabled={busyId === p.id}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setDeleting(p);
                                    }}
                                  >
                                    {busyId === p.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                                  </button>
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </section>
            </>
          )}
          <section className="flex flex-col gap-2 rounded-md border border-border p-3">
            <h4 className="text-[12.5px] font-semibold text-foreground">{parts.length ? OTHER_PART_SECTION : "Add parts - part name, part no. if there is one"}</h4>
            {canEdit && <p className="text-[11.5px] text-muted-foreground">A part added here joins this parts list, ready to tick next time.</p>}
            {others.map((l) => (
              <label key={partKey(l)} className="flex cursor-pointer items-center gap-2.5 rounded-md bg-primary/6 px-2 py-1 text-[12.5px]">
                <input type="checkbox" className={checkCls} checked onChange={() => toggle(l.partNo, l.partName)} />
                <span className="w-[46px] shrink-0 font-mono text-[12px] text-muted-foreground">{l.partNo || "—"}</span>
                <span className="min-w-0 text-foreground">{l.partName}</span>
              </label>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${inputCls} w-[130px]`} value={otherNo} maxLength={40} placeholder="Part No. (optional)" aria-label="Other part number (optional)" onChange={(e) => setOtherNo(e.target.value)} />
              <input
                className={`${inputCls} min-w-[180px] flex-1`}
                value={otherName}
                maxLength={200}
                placeholder="Part name"
                aria-label="Other part name"
                onChange={(e) => setOtherName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addOther();
                  }
                }}
              />
              <button type="button" className={btn} onClick={() => void addOther()} disabled={!otherName.trim() || adding}>
                {adding ? <Loader2 className="animate-spin" /> : <Plus />} Add
              </button>
            </div>
          </section>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onSave(picked)}>Done</Button>
        </DialogFooter>
        <ConfirmDialog
          open={deleting !== null}
          title="Delete this part from the list?"
          description={`"${deleting?.part_name ?? ""}" leaves the parts list for everyone. Quotations that already have it keep it.`}
          confirmLabel="Delete part"
          tone="danger"
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleting(null)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The quotation document: preview, print, Excel, and every row editable for the
 *  document (saved as you type; the quote itself doesn't change). */
function QuotePreview({
  projectId,
  sheet,
  readOnly,
  onClose,
  onEdited,
}: {
  projectId: string;
  sheet: SpareQuoteSheet;
  readOnly: boolean;
  onClose: () => void;
  onEdited: (edits: SpareDocEdits) => void;
}) {
  const [edits, setEdits] = useState<SpareDocEdits>(sheet.edits);
  const money = sheet.quote.priceCurrency === "USD" ? formatUsdCents : formatInr;
  // Layout (user, 2026-12-22): the sliders above the live sheet.
  const [mode, setMode] = useState<"preview" | "edit" | "layout">("preview");
  const [saveState, setSaveState] = useState<"" | "saving" | "saved" | "error">("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useMemo(() => ({ ...sheet, edits }), [sheet, edits]);
  const layoutColumns = useMemo(() => spareLayoutColumns(current), [current]);
  const html = useMemo(() => buildSpareQuoteHtml(current, `${window.location.origin}/logo.png`), [current]);
  const models = useMemo(() => spareDocModels(sheet.quote, edits), [sheet.quote, edits]);
  const docTerms = useMemo(() => spareDocTerms(sheet.quote, edits), [sheet.quote, edits]);
  // Rows that print in the PO cell of the row above.
  const mergedPo = useMemo(() => spareMergedPoKeys(models), [models]);

  const change = (next: SpareDocEdits) => {
    setEdits(next);
    onEdited(next);
    setSaveState("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      saveSpareDocEdits(projectId, next)
        .then(() => setSaveState("saved"))
        .catch(() => setSaveState("error"));
    }, 500);
  };
  // A row added on the document is kept whole in edits.added; a part's cells in edits.lines.
  const setLine = (key: string, patch: Record<string, string>) => {
    if (key.startsWith(SPARE_ADDED_KEY)) {
      const id = key.slice(SPARE_ADDED_KEY.length);
      const added = Object.fromEntries(Object.entries(edits.added ?? {}).map(([mid, rows]) => [mid, rows.map((r) => (r.id === id ? { ...r, ...patch } : r))]));
      change({ ...edits, added });
      return;
    }
    change({ ...edits, lines: { ...edits.lines, [key]: { ...edits.lines?.[key], ...patch } } });
  };
  const addRow = (modelId: string) =>
    change({ ...edits, added: { ...edits.added, [modelId]: [...(edits.added?.[modelId] ?? []), { id: crypto.randomUUID(), partNo: "", name: "", po: "", qty: "", unit: "" }] } });
  const deleteRow = (key: string) => {
    const id = key.slice(SPARE_ADDED_KEY.length);
    const added = Object.fromEntries(
      Object.entries(edits.added ?? {})
        .map(([mid, rows]) => [mid, rows.filter((r) => r.id !== id)] as const)
        .filter(([, rows]) => rows.length > 0),
    );
    change({ ...edits, added: Object.keys(added).length ? added : undefined });
  };
  // The document's totals, as printed (removed rows left out).
  const docSubtotal = models.reduce((s, m) => s + m.lines.reduce((x, l) => x + (l.removed ? 0 : (l.amount ?? 0)), 0), 0);
  const docDiscountPct = Number.parseFloat(edits.discount ?? spareDiscountAuto(sheet.quote)) || 0;
  const docDiscount = (docSubtotal * docDiscountPct) / 100;
  const docPacking = packingOn(docSubtotal - docDiscount, sheet.quote.packing);
  // Rows after the Grand Total (text only).
  const after = edits.after ?? [];
  const setAfter = (id: string, patch: { label?: string; value?: string }) => change({ ...edits, after: after.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const addAfter = () => change({ ...edits, after: [...after, { id: crypto.randomUUID(), label: "", value: "" }] });
  const deleteAfter = (id: string) => {
    const rest = after.filter((r) => r.id !== id);
    change({ ...edits, after: rest.length ? rest : undefined });
  };
  const toggleRemoved = (key: string) => {
    const removed = edits.removed ?? [];
    change({ ...edits, removed: removed.includes(key) ? removed.filter((k) => k !== key) : [...removed, key] });
  };

  const headerFields: { key: "client" | "enquiry" | "quotation" | "discount" | "note"; label: string; auto: string }[] = [
    { key: "client", label: "Client Name", auto: sheet.header.clientName },
    { key: "enquiry", label: "Enquiry No. & Date", auto: sheet.header.enquiry },
    { key: "quotation", label: "Quotation No. & Date", auto: sheet.header.quotation },
    { key: "discount", label: "Discount %", auto: spareDiscountAuto(sheet.quote) },
    { key: "note", label: "Note", auto: sheet.quote.note },
  ];
  const cell = "w-full rounded-md border border-input bg-card px-2 py-1 text-[12.5px] text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25";
  const termEditors = (heading: string, list: SpareDocTerm[]) =>
    list.length > 0 && (
      <section className="flex flex-col divide-y divide-border overflow-hidden rounded-md border border-border">
        <h4 className="bg-muted/60 px-3 py-2 text-[12.5px] font-semibold text-foreground">{heading}</h4>
        {list.map((t, i) => (
          <label key={t.id} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-2 px-3 py-2">
            <span className="pt-1 text-right font-mono text-[12.5px] text-muted-foreground">{i + 1}</span>
            <textarea
              className={cell}
              rows={Math.min(10, Math.max(1, Math.ceil(t.text.length / 110) + t.text.split("\n").length - 1))}
              value={t.text}
              aria-label={`${heading} ${i + 1}`}
              onChange={(e) => change({ ...edits, terms: { ...edits.terms, [t.id]: e.target.value } })}
            />
          </label>
        ))}
      </section>
    );

  return (
    // A plain overlay, not a Radix Dialog: Print goes through printHtml's hidden iframe,
    // which a Radix focus / pointer lock could block (as EnquiryReviewModal).
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Quotation for Spares" onClick={onClose}>
      <div className="flex h-[92vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-lg border border-border bg-card shadow-[0_24px_64px_rgba(15,23,42,0.25)]" onClick={(e) => e.stopPropagation()}>
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-[15px] font-semibold text-foreground">Quotation for Spares</h3>
            {!readOnly && (
              <div className="inline-flex h-8 items-center rounded-md bg-muted p-0.5 ring-1 ring-border ring-inset" role="tablist">
                {(["preview", "edit", "layout"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => setMode(m)}
                    className={`inline-flex h-7 items-center rounded-[5px] px-3 text-[12.5px] font-medium transition-[color,background-color,box-shadow] ${mode === m ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.1)]" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {m === "preview" ? "Preview" : m === "edit" ? "Edit rows" : "Layout"}
                  </button>
                ))}
              </div>
            )}
            {!readOnly && mode === "edit" && <RichTextButtons />}
            <span className={`text-[12px] ${saveState === "error" ? "text-destructive" : "text-muted-foreground"}`}>
              {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "error" ? "Couldn't save. Try again." : ""}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {/* The layout has its own Reset (on Layout). */}
            {!readOnly && Object.keys(edits).some((k) => k !== "layout") && (
              <button
                type="button"
                className={buttonVariants({ variant: "ghost-destructive" })}
                onClick={() => change(edits.layout ? { layout: edits.layout } : {})}
                title="Undo every edit on this document"
              >
                <RotateCcw /> Reset edits
              </button>
            )}
            <button type="button" className={btnPrimary} onClick={() => void printHtml(html)}>
              <Printer /> Print / PDF
            </button>
            <button type="button" className={btn} onClick={() => downloadSpareQuoteExcel(current)}>
              <FileSpreadsheet /> Excel
            </button>
            <button type="button" className={buttonVariants({ variant: "ghost", size: "icon" })} onClick={onClose} aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
        </header>
        {mode !== "edit" || readOnly ? (
          <>
            {mode === "layout" && !readOnly && (
              <div className="max-h-[45%] shrink-0 overflow-y-auto border-b border-border bg-muted/30 p-3">
                <DocLayoutEditor layout={edits.layout} columns={layoutColumns} onChange={(l) => change({ ...edits, layout: l })} />
              </div>
            )}
            <iframe title="Quotation for Spares" srcDoc={html} className="w-full flex-1 border-0 bg-white" />
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-muted/30 p-4 [&>*]:shrink-0">
            <p className="text-[12.5px] text-muted-foreground">These edits are for this document only. The parts and prices on the quotation page, and the quotation total, don&apos;t change.</p>
            <section className="flex flex-col divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
              {headerFields.map((f) => (
                <label key={f.key} className="grid grid-cols-1 items-center gap-2 px-3 py-2 sm:grid-cols-[190px_minmax(0,1fr)]">
                  <span className="text-[12px] font-medium text-foreground">{f.label}</span>
                  {/* The quotation no. is not editable (user, 2026-12-31). */}
                  {f.key === "quotation" ? (
                    <span className="px-2 text-[12.5px] text-muted-foreground" title="Not editable - the quotation no. comes from the quotation">{f.auto || "—"}</span>
                  ) : (
                    <input className={cell} value={edits[f.key] ?? f.auto} onChange={(e) => change({ ...edits, [f.key]: e.target.value })} aria-label={f.label} />
                  )}
                </label>
              ))}
            </section>
            {models.map((m) => (
              <section key={m.id} className="overflow-hidden rounded-md border border-border bg-card">
                <label className="grid grid-cols-1 items-center gap-2 border-b border-border bg-muted/60 px-3 py-2 sm:grid-cols-[190px_minmax(0,1fr)]">
                  <span className="text-[12px] font-medium text-foreground">Model</span>
                  <input className={`${cell} font-mono`} value={m.model} aria-label="Model" onChange={(e) => change({ ...edits, models: { ...edits.models, [m.id]: e.target.value } })} />
                </label>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-[12.5px]">
                    <thead>
                      <tr className="border-b border-border text-left text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                        <th className="w-[90px] px-2 py-1.5">Part No.</th>
                        <th className="px-2 py-1.5">Description</th>
                        {sheet.quote.hasPo && <th className="w-[170px] px-2 py-1.5">Ref. PO No. / Date</th>}
                        <th className="w-[80px] px-2 py-1.5">Qty</th>
                        <th className="w-[110px] px-2 py-1.5">Unit cost</th>
                        <th className="w-[110px] px-2 py-1.5 text-right">Amount</th>
                        <th className="w-[76px]" aria-label="Remove" />
                      </tr>
                    </thead>
                    <tbody>
                      {m.lines.map((l) => (
                        <tr key={l.key} className={`border-b border-border last:border-b-0 ${l.removed ? "bg-muted text-muted-foreground/70 line-through" : "hover:bg-muted/50"}`}>
                          {l.removed ? (
                            <td colSpan={sheet.quote.hasPo ? 6 : 5} className="px-2 py-1.5">
                              {[l.partNo, l.name].filter(Boolean).join(" · ")}
                            </td>
                          ) : (
                            <>
                              <td className="px-2 py-1"><input className={`${cell} font-mono`} value={l.partNo} aria-label="Part No." onChange={(e) => setLine(l.key, { partNo: e.target.value })} /></td>
                              <td className="px-2 py-1"><input className={cell} value={l.name} aria-label="Description" onChange={(e) => setLine(l.key, { name: e.target.value })} /></td>
                              {sheet.quote.hasPo && (
                                <td className="px-2 py-1">
                                  {mergedPo.has(l.key) ? (
                                    <span className="px-1 text-[12px] text-muted-foreground">Same as above</span>
                                  ) : (
                                    <input className={cell} value={l.po} aria-label="Reference PO No. / Date" onChange={(e) => setLine(l.key, { po: e.target.value })} />
                                  )}
                                </td>
                              )}
                              <td className="px-2 py-1"><input className={`${cell} text-right font-mono`} value={l.qty} aria-label="Quantity" onChange={(e) => setLine(l.key, { qty: e.target.value })} /></td>
                              <td className="px-2 py-1"><input className={`${cell} text-right font-mono`} value={l.unit} aria-label="Unit cost" onChange={(e) => setLine(l.key, { unit: e.target.value })} /></td>
                              <td className="px-2 py-1 text-right font-mono tabular-nums">{l.na ? "NA" : money(l.amount)}</td>
                            </>
                          )}
                          <td className="px-2 text-right">
                            {l.added ? (
                              <button type="button" className="rounded px-1 text-[11.5px] font-medium text-destructive no-underline hover:underline" onClick={() => deleteRow(l.key)} title="Delete this added row">
                                Delete
                              </button>
                            ) : (
                              <button type="button" className={`rounded px-1 text-[11.5px] font-medium no-underline hover:underline ${l.removed ? "text-primary" : "text-destructive"}`} onClick={() => toggleRemoved(l.key)}>
                                {l.removed ? "Restore" : "Remove"}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!readOnly && (
                  <div className="border-t border-border px-3 py-2">
                    <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => addRow(m.id)}>
                      <Plus /> Add row
                    </button>
                  </div>
                )}
              </section>
            ))}
            <section className="overflow-hidden rounded-md border border-border bg-card">
              <h4 className="border-b border-border bg-muted/60 px-3 py-2 text-[12.5px] font-semibold text-foreground">
                Rows after Grand Total <span className="font-normal text-muted-foreground">(text only, the Grand Total doesn&apos;t change)</span>
              </h4>
              <div className="flex flex-col divide-y divide-border bg-muted/30 text-[12.5px]">
                {(docDiscountPct > 0 || docPacking > 0) && (
                  <div className="grid grid-cols-[minmax(0,1fr)_200px_76px] items-center gap-2 px-3 py-1.5">
                    <span className="text-right font-medium text-foreground">Total</span>
                    <span className="text-right font-mono tabular-nums">{money(docSubtotal)}</span>
                  </div>
                )}
                {docDiscountPct > 0 && (
                  <div className="grid grid-cols-[minmax(0,1fr)_200px_76px] items-center gap-2 px-3 py-1.5">
                    <span className="text-right font-medium text-foreground">Discount ({docDiscountPct}%)</span>
                    <span className="text-right font-mono tabular-nums">-{money(docDiscount)}</span>
                  </div>
                )}
                {docPacking > 0 && (
                  <div className="grid grid-cols-[minmax(0,1fr)_200px_76px] items-center gap-2 px-3 py-1.5">
                    <span className="text-right font-medium text-foreground">{SPARE_PACKING_LABEL}</span>
                    <span className="text-right font-mono tabular-nums">{money(docPacking)}</span>
                  </div>
                )}
                <div className="grid grid-cols-[minmax(0,1fr)_200px_76px] items-center gap-2 px-3 py-1.5">
                  <span className="text-right font-semibold text-foreground">Grand Total</span>
                  <span className="text-right font-mono font-semibold tabular-nums">{money(docSubtotal - docDiscount + docPacking)}</span>
                  <span className="text-[11px] text-muted-foreground">From the rows</span>
                </div>
              </div>
              {after.length > 0 && (
                <div className="flex flex-col divide-y divide-border border-t border-border">
                  {after.map((r) => (
                    <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_200px_76px] items-center gap-2 px-3 py-1.5">
                      <input className={cell} value={r.label} placeholder="Label, e.g. Freight" aria-label="Row label" onChange={(e) => setAfter(r.id, { label: e.target.value })} />
                      <input className={`${cell} text-right font-mono`} value={r.value} placeholder="Value" aria-label="Row value" onChange={(e) => setAfter(r.id, { value: e.target.value })} />
                      <button type="button" className="rounded px-1 text-right text-[11.5px] font-medium text-destructive no-underline hover:underline" onClick={() => deleteAfter(r.id)} title="Delete this row">
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {!readOnly && (
                <div className={`px-3 py-2 ${after.length > 0 ? "border-t border-border" : ""}`}>
                  <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={addAfter}>
                    <Plus /> Add row
                  </button>
                </div>
              )}
            </section>
            {termEditors(`Terms and conditions (${TERMS_MARKETS.find((m) => m.value === sheet.quote.termsMarket)?.label})`, docTerms.terms)}
            {termEditors(SPARE_WARRANTY_HEADING, docTerms.warranty)}
          </div>
        )}
      </div>
    </div>
  );
}

const PartsIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
  </svg>
);

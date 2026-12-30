"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import PageHeader from "../../components/ui/PageHeader";
import QuotationPanel from "./QuotationPanel";
import ClientPriceRefModal from "./ClientPriceRefModal";
import CommercialOfferModal from "./CommercialOfferModal";
import TechnoCommercialModal from "./TechnoCommercialModal";
import ScopeControls, { ScopeLines } from "./ScopeControls";
import { EMPTY_OFFER_CONFIG, discountFields, discountOf, isGearedGroup, type OfferConfig } from "../../lib/commercial-offer";
import { getCommercialOffer, saveCommercialOfferConfig, saveOfferDiscount } from "../../services/commercialOfferService";
import {
  isStandardMechSeal,
  paBasisText,
  paInputsFor,
  paPrice,
  paSuggestion,
  sealAmountFromBasis,
  amountFromBasis,
  type PaAdjustment,
  type PaAmounts,
  type PaLevel,
  type PaPriceData,
} from "../../lib/pa-price";
import { getPaPriceList } from "../../services/paPriceService";
import {
  BOI_ITEMS,
  DEFAULT_MARKUP_PCT,
  MAX_DISCOUNT_PCT,
  MAX_MARKUP_PCT,
  boiNet,
  otherNet,
  parsePct,
  type BoiKey,
  type CommercialPrices,
  type CommercialReference,
  type CommercialSummary,
  type CommercialTag,
  MAX_OTHER_ITEMS,
  boiTotal,
  formatInr,
  formatUsd,
  parsePrice,
  quoteFxOf,
  rupees,
  scalePrices,
  subTotal,
  unitTotal,
  finalBoi,
  finalPa,
  finalSub,
  finalUnit,
  hasDiscount,
  NO_DISCOUNT,
  type QuoteDiscount,
  DRIVE_GROUP_LABEL,
  groupsIn,
  type DriveGroup,
  type VfdOption,
  type DrpOption,
} from "../../lib/commercial";
import { sendToClientBlock, type ReviewedLineKey } from "../../lib/commercial";
import {
  getCommercialSummary,
  saveCommercialPrices,
  saveCommercialRemarks,
  setQuoteCurrency,
  answerPriceChange,
  removeFlaggedPrice,
  dismissRemovedBoi,
  setPricesReviewed,
} from "../../services/commercialService";
import { getUsdInrSetting } from "../../services/settingsService";
import { getEnquiryQuotations } from "../../services/quotationService";
import QuotationStepModal from "../../components/projects/QuotationStepModal";
import SpareCommercial from "./SpareCommercial";
import { usePageTitle } from "../../components/layout/PageTitle";
import { useViewOnly } from "../../hooks/useViewOnly";
import { buttonVariants } from "@/components/shadcn/button";
import { ArrowLeft, FileSpreadsheet, FileText, Lock, Save } from "lucide-react";

// Commercial Summary (pricing v1, manual). Every tag of one enquiry on one
// page: Pump & Accessories + BOI items typed in per unit, quantity pulled from
// the wizard's Pump & Qty step, sub-total = unit price × qty, grand total
// = sum of sub-totals. The wizard's motor / gearbox pick is shown beside those
// rows as a reference the user can copy in — never applied on its own. The
// VFD row lists the BOI Master drives covering the motor kW (one per duty) to
// pick from, for every tag; the DRP row offers the BOI Master
// probe + panel for the tag's model (every tag).

type PriceKey = "paPrice" | BoiKey;

/** Form state keeps the raw text the user typed; parsed only for totals/save. */
type Draft = {
  paPrice: string;
  /** Picked BOI Master VFD ("" = none). */
  vfdModel: string;
  /** Used BOI Master DRP kit ("" = none). */
  drpModel: string;
  /** Used BOI Master mechanical seal ("" = none). */
  mechSealModel: string;
  /** Basis of a used L1–L4 P&A suggestion ("" = typed by hand). */
  paBasis: string;
  others: OtherDraft[];
  /** Per BOI row: vendor discount % and markup % as typed. */
  adjust: Record<BoiKey, PctDraft>;
  remarks: string;
} & Record<BoiKey, string>;

type PctDraft = { discountPct: string; markupPct: string };
type OtherDraft = { name: string; price: string } & PctDraft;

/** A saved % as text; markup falls back to the 25 % default, discount to "". */
const pctDraft = (discountPct: number | null | undefined, markupPct: number | null | undefined): PctDraft => ({
  discountPct: discountPct === null || discountPct === undefined || discountPct === 0 ? "" : String(discountPct),
  markupPct: markupPct === null || markupPct === undefined ? String(DEFAULT_MARKUP_PCT) : String(markupPct),
});
const newOther = (): OtherDraft => ({ name: "", price: "", ...pctDraft(null, null) });

const priceText = (n: number | null) => (n === null ? "" : String(rupees(n)));

const toDraft = (p: CommercialPrices): Draft => ({
  paPrice: priceText(p.paPrice),
  motorPrice: priceText(p.motorPrice),
  gearboxPrice: priceText(p.gearboxPrice),
  vfdPrice: priceText(p.vfdPrice),
  mechSealPrice: priceText(p.mechSealPrice),
  mechSealModel: p.mechSealModel ?? "",
  vfdModel: p.vfdModel ?? "",
  drpModel: p.drpModel ?? "",
  paBasis: p.paBasis ?? "",
  strainerPrice: priceText(p.strainerPrice),
  prvPrice: priceText(p.prvPrice),
  drpPrice: priceText(p.drpPrice),
  others: p.others.map((o) => ({ name: o.name, price: priceText(o.price), ...pctDraft(o.discountPct, o.markupPct) })),
  adjust: Object.fromEntries(
    BOI_ITEMS.map((it) => [it.key, pctDraft(p.adjust?.[it.key]?.discountPct, p.adjust?.[it.key]?.markupPct)]),
  ) as Record<BoiKey, PctDraft>,
  remarks: p.remarks,
});

/** Parsed prices for the live totals — an invalid entry counts as 0 here and
 *  is flagged on its field instead. */
const parseDraft = (d: Draft): CommercialPrices => {
  const val = (s: string) => parsePrice(s) ?? null;
  const pct = (s: string, max: number) => parsePct(s, max) ?? 0;
  const vfdPrice = val(d.vfdPrice);
  const drpPrice = val(d.drpPrice);
  return {
    paPrice: val(d.paPrice),
    motorPrice: val(d.motorPrice),
    gearboxPrice: val(d.gearboxPrice),
    vfdPrice,
    mechSealPrice: val(d.mechSealPrice),
    mechSealModel: val(d.mechSealPrice) !== null && d.mechSealModel ? d.mechSealModel : null,
    // A picked model only means something alongside a VFD price (the API
    // applies the same rule).
    vfdModel: vfdPrice !== null && d.vfdModel ? d.vfdModel : null,
    drpModel: drpPrice !== null && d.drpModel ? d.drpModel : null,
    paBasis: val(d.paPrice) !== null && d.paBasis ? d.paBasis : null,
    strainerPrice: val(d.strainerPrice),
    prvPrice: val(d.prvPrice),
    drpPrice,
    others: d.others.map((o) => ({
      name: o.name.trim(),
      price: val(o.price),
      discountPct: pct(o.discountPct, MAX_DISCOUNT_PCT),
      markupPct: pct(o.markupPct, MAX_MARKUP_PCT),
    })),
    // Blank = 0 (the page pre-fills the 25 % markup).
    adjust: Object.fromEntries(
      BOI_ITEMS.map((it) => [
        it.key,
        { discountPct: pct(d.adjust[it.key].discountPct, MAX_DISCOUNT_PCT), markupPct: pct(d.adjust[it.key].markupPct, MAX_MARKUP_PCT) },
      ]),
    ),
    remarks: d.remarks.trim(),
  };
};

const PCT_ERROR = "Discount 0–99 %, markup 0–999 %.";
const badPct = (p: PctDraft) =>
  parsePct(p.discountPct, MAX_DISCOUNT_PCT) === undefined || parsePct(p.markupPct, MAX_MARKUP_PCT) === undefined;

/** Field-level problems that would make the save fail. */
const draftErrors = (d: Draft): Record<string, string> => {
  const errs: Record<string, string> = {};
  const bad = (s: string) => parsePrice(s) === undefined;
  (["paPrice", ...BOI_ITEMS.map((b) => b.key)] as PriceKey[]).forEach((k) => {
    if (bad(d[k])) errs[k] = "Enter a valid amount.";
  });
  d.others.forEach((o, i) => {
    if (bad(o.price)) errs[`other-${i}`] = "Enter a valid amount.";
    else if (!o.name.trim() && o.price.trim()) errs[`other-${i}`] = "Name this item.";
    if (badPct(o)) errs[`other-${i}-pct`] = PCT_ERROR;
  });
  BOI_ITEMS.forEach((it) => {
    if (badPct(d.adjust[it.key])) errs[`${it.key}-pct`] = PCT_ERROR;
  });
  return errs;
};

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

// shadcn look (user, 2026-11-13, branch select-shadcn): the Input / Button styles.
const inputCls =
  "w-full rounded-md border border-input bg-card px-2.5 py-1.5 text-[12.5px] text-foreground shadow-xs outline-none transition-[box-shadow,border-color] placeholder:text-muted-foreground/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50";
const moneyCls = `${inputCls} text-right font-mono`;
const btnSm = buttonVariants({ variant: "outline" });
const btnPrimarySm = buttonVariants({ variant: "default" });

export default function CommercialSummaryPage() {
  const projectId = useSearchParams().get("projectId") ?? "";
  const [data, setData] = useState<CommercialSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Saved (server) and working copies per tag.
  const [saved, setSaved] = useState<Record<string, Draft>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [saveError, setSaveError] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState<Record<string, boolean>>({});
  const [justSaved, setJustSaved] = useState<Record<string, boolean>>({});
  // Tag cards folded to their one-line summary (per tag; Collapse/Expand all).
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleTag = (id: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Bumped after each price or document save so the quotation panel refreshes.
  const [pricesVersion, setPricesVersion] = useState(0);
  // "Client Price Ref" viewer (the client's old price sheets on SharePoint).
  const [showPriceRef, setShowPriceRef] = useState(false);
  // L1–L4 P&A price lists for the P&A suggestion (null while loading).
  const [paData, setPaData] = useState<PaPriceData | "error" | null>(null);
  useEffect(() => {
    let cancelled = false;
    getPaPriceList()
      .then((d) => !cancelled && setPaData(d))
      .catch(() => !cancelled && setPaData("error"));
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!projectId) {
      setLoadError("No enquiry selected. Open the Commercial Summary from the Enquiries page.");
      return;
    }
    setLoadError(null);
    try {
      const res = await getCommercialSummary(projectId);
      const d = Object.fromEntries(res.tags.map((t) => [t.tagId, toDraft(t.prices)]));
      setData(res);
      setSaved(d);
      setDrafts(d);
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      setLoadError(status === 404 ? "This enquiry no longer exists." : "Couldn't load the Commercial Summary. Try again.");
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  // Commercial is locked until the enquiry's Quotation step has generated a
  // quotation (null = still checking). The step can also be opened from here.
  const [quoteCount, setQuoteCount] = useState<number | null>(null);
  const [showQuotationStep, setShowQuotationStep] = useState(false);
  // Bumped after the Quotation step closes so each QuotationPanel re-reads.
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    getEnquiryQuotations(projectId)
      .then((d) => !cancelled && setQuoteCount(d.groups.filter((g) => g.quotation).length))
      // If the check itself fails, don't lock the page over it.
      .catch(() => !cancelled && setQuoteCount((c) => c ?? 1));
    return () => {
      cancelled = true;
    };
  }, [projectId, quoteRefresh]);

  const dirtyIds = useMemo(
    () => Object.keys(drafts).filter((id) => saved[id] && !sameDraft(drafts[id], saved[id])),
    [drafts, saved],
  );

  // Warn before leaving with unsaved prices.
  useEffect(() => {
    if (dirtyIds.length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirtyIds.length]);

  const updateDraft = (tagId: string, patch: Partial<Draft>) => {
    setDrafts((m) => ({ ...m, [tagId]: { ...m[tagId], ...patch } }));
    setJustSaved((m) => ({ ...m, [tagId]: false }));
  };

  const saveTag = async (tagId: string): Promise<boolean> => {
    const draft = drafts[tagId];
    if (Object.keys(draftErrors(draft)).length > 0) {
      setShowErrors((m) => ({ ...m, [tagId]: true }));
      return false;
    }
    setSaving((m) => ({ ...m, [tagId]: true }));
    setSaveError((m) => ({ ...m, [tagId]: "" }));
    try {
      const prices = parseDraft(draft);
      // Drop rows the user added but never filled.
      prices.others = prices.others.filter((o) => o.name || o.price !== null);
      await saveCommercialPrices(tagId, prices);
      const clean = toDraft(prices);
      setSaved((m) => ({ ...m, [tagId]: clean }));
      setDrafts((m) => ({ ...m, [tagId]: clean }));
      setShowErrors((m) => ({ ...m, [tagId]: false }));
      setJustSaved((m) => ({ ...m, [tagId]: true }));
      setPricesVersion((n) => n + 1);
      void refreshReview();
      return true;
    } catch (e) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setSaveError((m) => ({ ...m, [tagId]: msg || "Couldn't save. Try again." }));
      return false;
    } finally {
      setSaving((m) => ({ ...m, [tagId]: false }));
    }
  };

  // A saved price can settle a flagged line: re-read the flags, not the drafts.
  const refreshReview = useCallback(async () => {
    if (!projectId) return;
    const res = await getCommercialSummary(projectId).catch(() => null);
    if (res) setData(res);
  }, [projectId]);

  const [reviewError, setReviewError] = useState<Record<string, string>>({});
  const removeFlagged = async (tagId: string, key: ReviewedLineKey) => {
    setReviewError((m) => ({ ...m, [tagId]: "" }));
    try {
      await removeFlaggedPrice(tagId, key);
      const patch: Partial<Draft> = { [key]: "" };
      if (key === "mechSealPrice") patch.mechSealModel = "";
      if (key === "drpPrice") patch.drpModel = "";
      if (key === "vfdPrice") patch.vfdModel = "";
      setSaved((m) => ({ ...m, [tagId]: { ...m[tagId], ...patch } }));
      setDrafts((m) => ({ ...m, [tagId]: { ...m[tagId], ...patch } }));
      setPricesVersion((n) => n + 1);
      await refreshReview();
    } catch (e) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setReviewError((m) => ({ ...m, [tagId]: msg || "Couldn't remove the price. Try again." }));
    }
  };
  const answerChange = async (tagId: string, key: ReviewedLineKey, useNew: boolean) => {
    setReviewError((m) => ({ ...m, [tagId]: "" }));
    try {
      const res = await answerPriceChange(tagId, key, useNew);
      if (useNew) {
        const patch: Partial<Draft> = { [key]: priceText(res.price) };
        if (key === "mechSealPrice") patch.mechSealModel = res.model ?? "";
        if (key === "drpPrice") patch.drpModel = res.model ?? "";
        setSaved((m) => ({ ...m, [tagId]: { ...m[tagId], ...patch } }));
        setDrafts((m) => ({ ...m, [tagId]: { ...m[tagId], ...patch } }));
        setPricesVersion((n) => n + 1);
      }
      await refreshReview();
    } catch (e) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setReviewError((m) => ({ ...m, [tagId]: msg || "Couldn't save your answer. Try again." }));
    }
  };

  const saveAll = async () => {
    for (const id of dirtyIds) await saveTag(id);
  };

  // Each group's Commercial Offer edits — the page sets its scope lists and the
  // discount; the modal edits the rest. Re-read after the modal closes so the two
  // never overwrite each other with a stale copy.
  const [offerConfigs, setOfferConfigs] = useState<Record<string, OfferConfig> | null>(null);
  // unit / sub are what is quoted: after the tag's drive group discount (Summary
  // table headings), when it has one; baseUnit / baseSub before it.
  const rows = useMemo(
    () =>
      (data?.tags ?? []).map((t) => {
        const p = drafts[t.tagId] ? parseDraft(drafts[t.tagId]) : t.prices;
        const discount = t.driveGroup ? discountOf(offerConfigs?.[t.driveGroup]) : NO_DISCOUNT;
        return {
          tag: t,
          prices: p,
          discount,
          unit: finalUnit(p, discount),
          sub: finalSub(p, t.quantity, discount),
          baseUnit: unitTotal(p),
          baseSub: subTotal(p, t.quantity),
        };
      }),
    [data, drafts, offerConfigs],
  );
  // Quoted per drive system: one tab (quotation, summary, grand total) per
  // group, plus one for tags whose drive isn't chosen yet.
  const groups = groupsIn(rows.map((r) => r.tag.driveGroup));
  const hasNoDrive = rows.some((r) => r.tag.driveGroup === null);
  const tabs: (DriveGroup | "NONE")[] = [...groups, ...(hasNoDrive ? (["NONE"] as const) : [])];
  const mixed = groups.length > 1;
  const [activeTab, setActiveTab] = useState<DriveGroup | "NONE" | null>(null);
  const tab = activeTab && tabs.includes(activeTab) ? activeTab : (tabs[0] ?? null);
  const groupRows = rows.filter((r) => (r.tag.driveGroup ?? "NONE") === tab);
  const groupDirty = groupRows.some((r) => dirtyIds.includes(r.tag.tagId));
  const tabLabel = (t: DriveGroup | "NONE") => (t === "NONE" ? "No drive yet" : DRIVE_GROUP_LABEL[t]);
  const grand = groupRows.reduce((s, r) => s + r.sub, 0);
  // The open drive group's discount (none on the No drive yet tab).
  const discount = tab && tab !== "NONE" ? discountOf(offerConfigs?.[tab]) : NO_DISCOUNT;
  const discounted = hasDiscount(discount);
  const missingQty = groupRows.filter((r) => r.tag.quantity === null).length;

  const project = data?.project;
  // An older version of the enquiry, or 360° View: everything can be viewed, nothing changed.
  const viewOnly = useViewOnly();
  const olderVersion = project?.isLatest === false;
  const readOnly = olderVersion || viewOnly;
  // What stops this tab's quotation being sent.
  const sendBlock = data && tab && tab !== "NONE" ? sendToClientBlock(data, tab) : null;
  const [reviewBusy, setReviewBusy] = useState(false);
  const toggleReviewed = async (reviewed: boolean) => {
    setReviewBusy(true);
    try {
      const res = await setPricesReviewed(projectId, reviewed);
      setData((d) => (d ? { ...d, project: { ...d.project, pricesReviewedAt: res.pricesReviewedAt } } : d));
    } finally {
      setReviewBusy(false);
    }
  };

  // Quote in USD: prices stay in INR; the totals and the Commercial Offer
  // also show USD at the rate fixed on the enquiry when it was switched on.
  const fx = project ? quoteFxOf(project) : undefined;
  // The current USD to INR rate (sidebar page) (undefined while loading).
  const [rateNow, setRateNow] = useState<number | null | undefined>(undefined);
  const [fxBusy, setFxBusy] = useState(false);
  const [fxError, setFxError] = useState("");
  useEffect(() => {
    getUsdInrSetting()
      .then((s) => setRateNow(s.rate))
      .catch(() => setRateNow(null));
  }, []);
  const changeCurrency = async (currency: "INR" | "USD", refreshRate = false) => {
    if (!projectId) return;
    setFxBusy(true);
    setFxError("");
    try {
      const r = await setQuoteCurrency(projectId, currency, refreshRate);
      setData((d) => (d ? { ...d, project: { ...d.project, quoteCurrency: r.quoteCurrency, usdInrRate: r.usdInrRate } } : d));
      if (r.usdInrRate !== null) setRateNow((n) => n ?? r.usdInrRate);
      setPricesVersion((n) => n + 1);
    } catch (e) {
      setFxError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't change the currency.");
    } finally {
      setFxBusy(false);
    }
  };
  const usd = (p: CommercialPrices) => scalePrices(p, fx?.rate ?? 1);

  // Commercial Offer sheet of the open drive group — from the SAVED prices.
  const [showOffer, setShowOffer] = useState(false);
  // Technical Data Sheet + Commercial Offer of the open drive group as one sheet.
  const [showTechno, setShowTechno] = useState(false);
  const [scopeSave, setScopeSave] = useState<"" | "saving" | "saved" | "error">("");
  const loadOfferConfigs = useCallback(() => {
    if (!projectId) return;
    getCommercialOffer(projectId)
      .then((d) => setOfferConfigs(d.configs))
      .catch(() => setOfferConfigs((c) => c ?? {}));
  }, [projectId]);
  useEffect(() => {
    loadOfferConfigs();
  }, [loadOfferConfigs]);
  const saveScope = (group: DriveGroup, next: OfferConfig) => {
    setOfferConfigs((m) => ({ ...(m ?? {}), [group]: next }));
    setScopeSave("saving");
    saveCommercialOfferConfig(projectId, group, next)
      .then(() => {
        setScopeSave("saved");
        setPricesVersion((n) => n + 1);
      })
      .catch(() => setScopeSave("error"));
  };
  // The discount typed in the P&A / BOI Items headings: every tag of the group.
  const [discountError, setDiscountError] = useState("");
  const saveDiscount = async (group: DriveGroup, next: QuoteDiscount) => {
    setDiscountError("");
    try {
      const r = await saveOfferDiscount(projectId, group, next);
      setOfferConfigs((m) => {
        const { paDiscountPct: _pa, boiDiscountPct: _boi, ...rest } = m?.[group] ?? EMPTY_OFFER_CONFIG;
        return { ...(m ?? {}), [group]: { ...rest, ...discountFields(r) } };
      });
      setPricesVersion((n) => n + 1);
    } catch (e) {
      setDiscountError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't save the discount.");
      throw e;
    }
  };

  // `saved` holds each tag's last-saved prices (data.tags is only the first
  // load), so a Save shows up in the sheet straight away.
  const offerTags = useMemo(
    () =>
      (data?.tags ?? [])
        .filter((t) => (t.driveGroup ?? "NONE") === tab)
        .map((t) => {
          const prices = saved[t.tagId] ? parseDraft(saved[t.tagId]) : t.prices;
          const d = t.driveGroup ? discountOf(offerConfigs?.[t.driveGroup]) : NO_DISCOUNT;
          return {
            tagId: t.tagId,
            tagName: t.tagName,
            tech: t.tech,
            pumpModel: t.productCode ?? t.model,
            prices,
            quantity: t.quantity,
            unit: finalUnit(prices, d),
            sub: finalSub(prices, t.quantity, d),
          };
        }),
    [data, saved, tab, offerConfigs],
  );

  // Until the enquiry is read it isn't known to be a pump or a spare: show neither page's
  // heading and buttons, so a spare doesn't open on the pump Commercial Summary first
  // (user, 2026-11-13).
  if (!data && !loadError) return <CommercialLoading />;

  if (project?.orderType === "spare") {
    return (
      <SpareCommercial
        projectId={projectId}
        project={project}
        onReviewedChange={(at) => setData((d) => (d ? { ...d, project: { ...d.project, pricesReviewedAt: at } } : d))}
      />
    );
  }

  return (
    <div className="min-h-full bg-background">
    <div className="flex w-full flex-col gap-5 px-4 py-5 sm:px-6 min-[1101px]:px-0">
      <PageHeader
        icon={<RupeeIcon />}
        title="Commercial Summary"
        subtitle={
          project
            ? [project.code, project.name, project.customerName].filter(Boolean).join(" · ")
            : "Pump & Accessories and BOI prices for every tag of the enquiry"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {dirtyIds.length > 0 && (
              <span className="inline-flex items-center rounded-md bg-warning/10 px-1.5 py-px text-[11.5px] font-medium text-warning ring-1 ring-warning/25 ring-inset">
                {dirtyIds.length} tag{dirtyIds.length === 1 ? "" : "s"} with unsaved changes
              </span>
            )}
            <button
              type="button"
              className={`${btnPrimarySm} ${readOnly ? "hidden" : ""}`}
              onClick={saveAll}
              disabled={dirtyIds.length === 0 || dirtyIds.some((id) => saving[id])}
            >
              <Save /> Save all
            </button>
            <button
              type="button"
              className={btnSm}
              onClick={() => setShowPriceRef(true)}
              disabled={!data}
              title="View this client's past price reference sheets (SharePoint)"
            >
              <FileSpreadsheet /> Client Price Ref
            </button>
            <button
              type="button"
              className={btnSm}
              onClick={() => setShowOffer(true)}
              disabled={!data || !tab || tab === "NONE" || !quoteCount}
              title={
                mixed && tab && tab !== "NONE"
                  ? `Commercial Offer sheet for ${tabLabel(tab)} (the open drive-system tab)`
                  : "Preview, edit, print or download the Commercial Offer sheet"
              }
            >
              <FileText /> Commercial Offer
            </button>
            <button
              type="button"
              className={btnSm}
              onClick={() => setShowTechno(true)}
              disabled={!data || !tab || tab === "NONE" || !quoteCount}
              title={
                mixed && tab && tab !== "NONE"
                  ? `Technical Data Sheet + Commercial Offer of ${tabLabel(tab)} as one sheet`
                  : "Technical Data Sheet + Commercial Offer as one sheet — preview, print or download"
              }
            >
              <FileText /> Techno-Commercial
            </button>
            <Link href="/projects" className={buttonVariants({ variant: "ghost" })}>
              <ArrowLeft /> Back to Enquiries
            </Link>
          </div>
        }
      />

      {readOnly && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-info/25 bg-info/8 px-3.5 py-2.5 text-[12.5px] text-foreground">
          <span className="rounded-md bg-primary px-2 py-0.5 text-[11.5px] font-semibold text-primary-foreground">View only</span>
          {olderVersion
            ? "This is an older version of the enquiry - nothing here can be changed. Work on the latest version from the Enquiries list."
            : "360° View - you can see everything here, but not change it."}
        </p>
      )}

      {loadError && (
        <div className="rounded-lg border border-border bg-card p-5 text-[13.5px] text-destructive">
          {loadError}{" "}
          {projectId && (
            <button type="button" className="font-semibold text-primary underline" onClick={load}>
              Retry
            </button>
          )}
        </div>
      )}

      {!data && !loadError && (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-[13.5px] text-muted-foreground">
          Loading Commercial Summary…
        </div>
      )}

      {data && data.tags.length === 0 && (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-[13.5px] text-muted-foreground">
          This enquiry has no tags yet.
        </div>
      )}

      {data && data.tags.some((t) => !t.productCode || t.quantity === null) && (() => {
        const missing = data.tags.filter((t) => !t.productCode || t.quantity === null);
        return (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-2.5 text-[12.5px] text-foreground">
            <b className="text-warning">
              {missing.length} tag{missing.length === 1 ? "" : "s"} without a product code or quantity
            </b>{" "}
            ({missing.map((t) => t.tagName).join(", ")}) — set them on the <b>Pump &amp; Qty</b> step of the pump selection
            wizard (after Drive).
          </p>
        );
      })()}

      {data && data.tags.length > 0 && quoteCount === 0 && (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card px-6 py-10 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-warning/10 text-warning" aria-hidden="true">
            <Lock className="size-5" />
          </span>
          <h2 className="text-[16px] font-semibold text-foreground">Generate the quotation first</h2>
          <p className="max-w-[520px] text-[13px] text-muted-foreground">
            Commercial opens once the enquiry&apos;s quotation is generated — one per drive system, with the TSM and the
            quotation no. (ERP). It&apos;s the Quotation step, between Technical and Commercial on the Enquiries list.
          </p>
          <button
            type="button"
            className={buttonVariants({ variant: "default", size: "lg" })}
            disabled={readOnly}
            onClick={() => setShowQuotationStep(true)}
          >
            Generate quotation
          </button>
        </section>
      )}

      {showQuotationStep && data && (
        <QuotationStepModal
          project={{ id: projectId, project_code: data.project.code, name: data.project.name }}
          onClose={() => {
            setShowQuotationStep(false);
            setQuoteRefresh((n) => n + 1);
          }}
          onDone={(n) => setQuoteCount(n)}
          onOpenCommercial={() => {
            setShowQuotationStep(false);
            setQuoteRefresh((n) => n + 1);
          }}
        />
      )}

      {data && data.tags.length > 0 && quoteCount !== null && quoteCount > 0 && (
        <>
          {tabs.length > 1 && (
            <div className="inline-flex w-fit flex-wrap items-center gap-0.5 rounded-md bg-muted p-0.5 ring-1 ring-border ring-inset" role="tablist" aria-label="Drive system">
              {tabs.map((t) => {
                const n = rows.filter((r) => (r.tag.driveGroup ?? "NONE") === t).length;
                return (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={t === tab}
                    onClick={() => setActiveTab(t)}
                    className={`rounded-[5px] px-3 py-1.5 text-[12.5px] font-medium transition-[color,background-color,box-shadow] ${
                      t === tab ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.1)]" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tabLabel(t)}
                    {t !== "NONE" && mixed && <span className="ml-1.5 font-mono text-[11.5px] opacity-75">/{t}</span>}
                    <span className="ml-1.5 text-[12px] font-normal opacity-75">· {n} tag{n === 1 ? "" : "s"}</span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "NONE" ? (
            <div className="rounded-lg border border-border bg-card p-4 text-[13px] text-foreground">
              These tags have no drive system yet, so they can&apos;t be quoted. Choose the drive on the tag&apos;s Drive step —
              the tag then moves to its drive group&apos;s quotation.
            </div>
          ) : (
            tab && (
              <QuotationPanel
                key={`${tab}-${quoteRefresh}`}
                projectId={projectId}
                group={tab}
                groupLabel={mixed ? tabLabel(tab) : undefined}
                hasUnsavedPrices={groupDirty}
                pricesVersion={pricesVersion}
                onGenerate={() => setShowQuotationStep(true)}
                readOnly={readOnly}
                sendBlock={sendBlock}
              />
            )
          )}

          {/* An older version: the prices show, every control below is off. */}
          <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
          {data.project.versionKind === "commercial" && (
            <p className="rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-foreground">
              <b className="font-semibold text-foreground">Commercial only version (V{data.project.commercialVersionNo}).</b> The pump selection is kept as it was and can
              only be viewed. Save Version here also saves the Technical Data Sheet as V{data.project.commercialVersionNo}.
            </p>
          )}
          {data.project.versionKind === "technical" && (
            <p className="rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-foreground">
              <b className="font-semibold text-foreground">Technical only version (V{data.project.commercialVersionNo}).</b> The Commercial side completes by itself: saving the
              Technical Data Sheet saves the Commercial Offer again as V{data.project.commercialVersionNo}, with the prices as they are. Change prices here only if needed; a
              tag whose selection affects a price shows a warning.
            </p>
          )}
          {data.project.commercialVersionNo > 0 && (
            <label className="flex cursor-pointer flex-wrap items-center gap-2.5 rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-foreground">
              <input
                type="checkbox"
                className="accent-[var(--sc-primary)]"
                checked={Boolean(data.project.pricesReviewedAt)}
                disabled={reviewBusy}
                onChange={(e) => void toggleReviewed(e.target.checked)}
              />
              <span className="min-w-0 flex-1">
                <b className="font-semibold text-foreground">Prices reviewed</b> - I have checked the prices copied from V{data.project.commercialVersionNo - 1},
                including Strainer, PRV and Other items. Needed before Save Version.
              </span>
            </label>
          )}
          {tab && tab !== "NONE" && (
            <section className="rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Scope of Supply{mixed ? ` — ${tabLabel(tab)}` : ""}
                </h2>
                <span className="text-[12px] text-muted-foreground">
                  {scopeSave === "saving"
                    ? "Saving…"
                    : scopeSave === "saved"
                      ? "Saved — shown on the Commercial Offer"
                      : scopeSave === "error"
                        ? "Couldn't save — try again"
                        : "Printed on the Commercial Offer"}
                </span>
              </header>
              <div className="flex flex-col gap-3 p-4">
                {offerConfigs === null ? (
                  <p className="text-[12.5px] text-muted-foreground">Loading…</p>
                ) : (
                  <>
                    <ScopeControls
                      config={offerConfigs[tab] ?? EMPTY_OFFER_CONFIG}
                      group={tab}
                      onChange={(next) => saveScope(tab, next)}
                    />
                    <ScopeLines config={offerConfigs[tab] ?? EMPTY_OFFER_CONFIG} group={tab} />
                  </>
                )}
              </div>
            </section>
          )}

          {/* Summary across all tags */}
          <section className="rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 className="text-[14px] font-semibold text-foreground">
                Summary{mixed && tab && tab !== "NONE" ? ` — ${tabLabel(tab)}` : ""}
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[12px] text-muted-foreground">
                  {fx ? (
                    <>
                      Entered in INR · quoted in USD at{" "}
                      <b className="font-mono text-foreground">1 USD = ₹{fx.rate.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</b>
                    </>
                  ) : (
                    "All prices in INR, per unit unless marked"
                  )}
                </span>
                {fx && rateNow && rateNow !== fx.rate && (
                  <button
                    type="button"
                    className="text-[12px] font-semibold text-primary hover:underline disabled:opacity-50"
                    disabled={fxBusy}
                    onClick={() => changeCurrency("USD", true)}
                    title="Fix today's USD to INR rate on this enquiry instead"
                  >
                    Use current rate (₹{rateNow.toLocaleString("en-IN", { maximumFractionDigits: 4 })})
                  </button>
                )}
                <label
                  className={`inline-flex items-center gap-2 text-[12.5px] font-semibold ${fx ? "text-primary" : "text-foreground"} ${
                    fxBusy || (!fx && !rateNow) ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                  }`}
                  title={
                    !fx && rateNow === null
                      ? "Set the USD to INR rate first (sidebar > USD to INR)"
                      : fx
                        ? "Back to INR"
                        : "Show the totals and the Commercial Offer in USD at the current rate (fixed for this enquiry)"
                  }
                >
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!fx}
                    disabled={fxBusy || (!fx && !rateNow)}
                    onClick={() => changeCurrency(fx ? "INR" : "USD")}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed ${
                      fx ? "bg-primary" : "bg-line-strong"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        fx ? "translate-x-4" : ""
                      }`}
                    />
                  </button>
                  Quote in USD
                </label>
                {tab && tab !== "NONE" && (
                  <button
                    type="button"
                    className={btnSm}
                    onClick={() => setShowOffer(true)}
                    title="Preview, edit, print or download this drive group's Commercial Offer sheet"
                  >
                    Commercial Offer
                  </button>
                )}
                {tab && tab !== "NONE" && (
                  <button
                    type="button"
                    className={btnSm}
                    onClick={() => setShowTechno(true)}
                    title="This drive group's Technical Data Sheet + Commercial Offer as one sheet"
                  >
                    Techno-Commercial
                  </button>
                )}
              </div>
            </header>
            {fxError && <p className="border-b border-border px-4 py-2 text-[12.5px] text-destructive">{fxError}</p>}
            {discountError && <p className="border-b border-border px-4 py-2 text-[12.5px] text-destructive">{discountError}</p>}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-left text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                    <th className="px-4 py-2.5 align-top">Tag</th>
                    <th className="px-4 py-2.5 align-top">Pump Model</th>
                    <th className="px-4 py-2.5 text-right align-top">
                      P&amp;A
                      {tab && tab !== "NONE" && (
                        <DiscountInput
                          label="P&A"
                          value={discount.paPct}
                          disabled={readOnly || offerConfigs === null}
                          onCommit={(pct) => saveDiscount(tab, { ...discount, paPct: pct })}
                        />
                      )}
                    </th>
                    <th className="px-4 py-2.5 text-right align-top">
                      BOI Items
                      {tab && tab !== "NONE" && (
                        <DiscountInput
                          label="BOI items"
                          value={discount.boiPct}
                          disabled={readOnly || offerConfigs === null}
                          onCommit={(pct) => saveDiscount(tab, { ...discount, boiPct: pct })}
                        />
                      )}
                    </th>
                    <th className="px-4 py-2.5 text-right align-top">Unit Price</th>
                    <th className="px-4 py-2.5 text-right align-top">Qty</th>
                    <th className="px-4 py-2.5 text-right align-top">Sub-total</th>
                  </tr>
                </thead>
                <tbody>
                  {groupRows.map(({ tag, prices, unit, sub, baseUnit, baseSub }) => (
                    <tr key={tag.tagId} className="border-b border-border transition-colors last:border-b-0 hover:bg-muted/50">
                      <td className="px-4 py-2.5">
                        <a href={`#tag-${tag.tagId}`} className="font-semibold text-primary hover:underline">
                          {tag.tagName}
                        </a>
                        {dirtyIds.includes(tag.tagId) && (
                          <span className="ml-2 text-[11px] font-medium text-warning">unsaved</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-foreground">
                        {tag.productCode ?? tag.model ?? "—"}
                        {tag.productCode && tag.model && (
                          <span className="block text-[11.5px] text-muted-foreground">{tag.model}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <WithBase final={formatInr(finalPa(prices, discount))} base={formatInr(prices.paPrice)} show={discount.paPct > 0 && prices.paPrice !== null} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <WithBase final={formatInr(finalBoi(prices, discount))} base={formatInr(boiTotal(prices))} show={discount.boiPct > 0} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <WithBase final={formatInr(unit)} base={formatInr(baseUnit)} show={discounted} />
                        {fx && <span className="block text-[11.5px] text-primary">{formatUsd(finalUnit(usd(prices), discount))}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {tag.quantity ?? <span className="text-destructive">not set</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-foreground">
                        <WithBase final={formatInr(sub)} base={formatInr(baseSub)} show={discounted} />
                        {fx && (
                          <span className="block text-[11.5px] text-primary">{formatUsd(finalSub(usd(prices), tag.quantity, discount))}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {/* Column sums: P&A, BOI and unit price as listed (per unit), qty, sub-total. */}
                  <tr className="border-t-2 border-input bg-muted">
                    <td colSpan={2} className="px-4 py-3 text-[13px] font-semibold text-foreground">
                      Grand Total
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[13px] font-semibold text-foreground">
                      <WithBase
                        final={formatInr(groupRows.reduce((s, r) => s + (finalPa(r.prices, discount) ?? 0), 0))}
                        base={formatInr(groupRows.reduce((s, r) => s + (r.prices.paPrice ?? 0), 0))}
                        show={discount.paPct > 0}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[13px] font-semibold text-foreground">
                      <WithBase
                        final={formatInr(groupRows.reduce((s, r) => s + finalBoi(r.prices, discount), 0))}
                        base={formatInr(groupRows.reduce((s, r) => s + boiTotal(r.prices), 0))}
                        show={discount.boiPct > 0}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[13px] font-semibold text-foreground">
                      <WithBase
                        final={formatInr(groupRows.reduce((s, r) => s + r.unit, 0))}
                        base={formatInr(groupRows.reduce((s, r) => s + r.baseUnit, 0))}
                        show={discounted}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[13px] font-semibold text-foreground">
                      {groupRows.reduce((s, r) => s + (r.tag.quantity ?? 0), 0)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[15px] font-bold text-foreground">
                      <WithBase final={formatInr(grand)} base={formatInr(groupRows.reduce((s, r) => s + r.baseSub, 0))} show={discounted} />
                    </td>
                  </tr>
                  {fx && (
                    // The same sums in USD, as the Commercial Offer shows them.
                    <tr className="bg-muted text-primary">
                      <td colSpan={2} className="px-4 pb-3 text-[13px] font-semibold">
                        Grand Total (USD)
                      </td>
                      <td className="px-4 pb-3 text-right font-mono text-[13px] font-semibold">
                        {formatUsd(groupRows.reduce((s, r) => s + (finalPa(usd(r.prices), discount) ?? 0), 0))}
                      </td>
                      <td className="px-4 pb-3 text-right font-mono text-[13px] font-semibold">
                        {formatUsd(groupRows.reduce((s, r) => s + finalBoi(usd(r.prices), discount), 0))}
                      </td>
                      <td className="px-4 pb-3 text-right font-mono text-[13px] font-semibold">
                        {formatUsd(groupRows.reduce((s, r) => s + finalUnit(usd(r.prices), discount), 0))}
                      </td>
                      <td />
                      <td className="px-4 pb-3 text-right font-mono text-[15px] font-bold">
                        {formatUsd(groupRows.reduce((s, r) => s + finalSub(usd(r.prices), r.tag.quantity, discount), 0))}
                      </td>
                    </tr>
                  )}
                </tfoot>
              </table>
            </div>
            {missingQty > 0 && (
              <p className="border-t border-border px-4 py-2.5 text-[12px] text-destructive">
                {missingQty} tag{missingQty === 1 ? " has" : "s have"} no quantity, so{" "}
                {missingQty === 1 ? "it counts" : "they count"} as 0. Set Quantity on the wizard&apos;s Pump &amp; Qty step.
              </p>
            )}
          </section>

          {groupRows.length > 1 && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={btnSm}
                onClick={() => setCollapsed((cur) => new Set([...cur, ...groupRows.map((r) => r.tag.tagId)]))}
              >
                Collapse all
              </button>
              <button
                type="button"
                className={btnSm}
                onClick={() =>
                  setCollapsed((cur) => new Set([...cur].filter((id) => !groupRows.some((r) => r.tag.tagId === id))))
                }
              >
                Expand all
              </button>
            </div>
          )}

          {groupRows.map(({ tag, prices, unit, sub }) => (
            <TagCard
              key={tag.tagId}
              tag={tag}
              collapsed={collapsed.has(tag.tagId)}
              onToggle={() => toggleTag(tag.tagId)}
              paData={paData}
              draft={drafts[tag.tagId]}
              otherNames={otherNamesElsewhere(drafts, tag.tagId)}
              prices={prices}
              discount={discount}
              unit={unit}
              sub={sub}
              dirty={dirtyIds.includes(tag.tagId)}
              saving={!!saving[tag.tagId]}
              justSaved={!!justSaved[tag.tagId]}
              error={saveError[tag.tagId] ?? ""}
              errors={showErrors[tag.tagId] ? draftErrors(drafts[tag.tagId]) : {}}
              reviewError={reviewError[tag.tagId] ?? ""}
              onAnswerChange={(key, useNew) => void answerChange(tag.tagId, key, useNew)}
              onRemoveFlagged={(key) => void removeFlagged(tag.tagId, key)}
              onDismissRemoved={() => {
                void dismissRemovedBoi(tag.tagId).then(refreshReview);
              }}
              onChange={(patch) => updateDraft(tag.tagId, patch)}
              onSave={() => saveTag(tag.tagId)}
              onReset={() => {
                setDrafts((m) => ({ ...m, [tag.tagId]: saved[tag.tagId] }));
                setShowErrors((m) => ({ ...m, [tag.tagId]: false }));
              }}
            />
          ))}

          {/* One remarks note for the whole enquiry — last on the page. */}
          <RemarksCard
            projectId={projectId}
            saved={data.project.remarks}
            onSaved={(remarks) => {
              setData((d) => (d ? { ...d, project: { ...d.project, remarks } } : d));
              // The quotation's live version carries the remarks.
              setPricesVersion((n) => n + 1);
            }}
          />
          </fieldset>
        </>
      )}
      {showOffer && tab && tab !== "NONE" && (
        <CommercialOfferModal
          readOnly={readOnly}
          projectId={projectId}
          group={tab}
          tags={offerTags}
          unsavedPrices={groupDirty}
          fx={fx}
          onClose={() => {
            setShowOffer(false);
            loadOfferConfigs();
            setPricesVersion((n) => n + 1);
          }}
        />
      )}
      {showTechno && projectId && tab && tab !== "NONE" && (
        <TechnoCommercialModal
          readOnly={readOnly}
          projectId={projectId}
          group={tab}
          tags={offerTags}
          fx={fx}
          unsavedPrices={groupDirty}
          onClose={() => {
            setShowTechno(false);
            loadOfferConfigs();
            setPricesVersion((n) => n + 1);
          }}
        />
      )}
      {showPriceRef && data && (
        <ClientPriceRefModal
          clientCode={data.project.clientCode}
          clientName={data.project.name}
          onClose={() => setShowPriceRef(false)}
        />
      )}
    </div>
    </div>
  );
}

/** Other item names on the enquiry's other tags, offered while typing: the Commercial
 *  Offer puts one name on one row, so picking it keeps a typo from splitting the row. */
function otherNamesElsewhere(drafts: Record<string, Draft>, tagId: string): string[] {
  const names = new Map<string, string>();
  for (const [id, d] of Object.entries(drafts)) {
    if (id === tagId) continue;
    for (const o of d.others) {
      const name = o.name.trim();
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
  }
  return [...names.values()];
}

/** A value after the discount, with the value before it underneath. */
function WithBase({ final, base, show }: { final: string; base: string; show: boolean }) {
  if (!show) return <>{base}</>;
  return (
    <>
      {final}
      <span className="block text-[11.5px] font-normal text-muted-foreground" title="Before the discount">
        base {base}
      </span>
    </>
  );
}

/** The discount % box in a Summary heading: saved on Enter or leaving the box. */
function DiscountInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onCommit: (pct: number) => Promise<void>;
}) {
  const shown = value > 0 ? String(value) : "";
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(shown), [shown]);
  const commit = async () => {
    const raw = text.replace(/%/g, "").trim();
    const n = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(n) || n < 0 || n >= MAX_DISCOUNT_PCT) {
      setBad(true);
      return;
    }
    setBad(false);
    const pct = Math.round(n * 100) / 100;
    if (pct === value) {
      setText(shown);
      return;
    }
    setBusy(true);
    try {
      await onCommit(pct);
    } catch {
      setBad(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="mt-1 flex items-center justify-end gap-1 font-medium tracking-normal normal-case">
      <span className="text-[11px] text-muted-foreground">Disc.</span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        placeholder="0"
        disabled={disabled || busy}
        aria-label={`${label} discount %, for every tag`}
        title={`${label} discount for every tag of this drive group (below 100%)`}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setText(shown);
            setBad(false);
          }
        }}
        className={`w-14 rounded border bg-card px-1.5 py-0.5 text-right font-mono text-[12px] text-foreground outline-none focus:border-primary disabled:opacity-60 ${
          bad ? "border-destructive" : "border-border"
        }`}
      />
      <span className="text-[11px] text-muted-foreground">%</span>
    </span>
  );
}

function TagCard({
  tag,
  collapsed,
  onToggle,
  paData,
  draft,
  prices,
  discount,
  unit,
  sub,
  dirty,
  saving,
  justSaved,
  error,
  errors,
  reviewError,
  onAnswerChange,
  onRemoveFlagged,
  onDismissRemoved,
  onChange,
  onSave,
  onReset,
  otherNames,
}: {
  tag: CommercialTag;
  /** Folded to the header's one-line summary. */
  collapsed: boolean;
  onToggle: () => void;
  paData: PaPriceData | "error" | null;
  draft: Draft;
  prices: CommercialPrices;
  /** The drive group's discount (Summary table headings). */
  discount: QuoteDiscount;
  /** After the discount. */
  unit: number;
  sub: number;
  dirty: boolean;
  saving: boolean;
  justSaved: boolean;
  error: string;
  errors: Record<string, string>;
  reviewError: string;
  onAnswerChange: (key: ReviewedLineKey, useNew: boolean) => void;
  onRemoveFlagged: (key: ReviewedLineKey) => void;
  onDismissRemoved: () => void;
  onChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
  onReset: () => void;
  /** Other item names on the enquiry's other tags. */
  otherNames: string[];
}) {
  const refs: Partial<Record<BoiKey, CommercialReference | null>> = {
    motorPrice: tag.motorRef,
    gearboxPrice: tag.gearboxRef,
  };
  const setOther = (i: number, patch: Partial<OtherDraft>) =>
    onChange({ others: draft.others.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  // Mechanical seal row opened by "Price anyway" on a non-mechanical sealing.
  const [sealOpen, setSealOpen] = useState(false);

  /** A fixed BOI line's reference (wizard pick / BOI Master suggestion), the
   *  master price it's checked against, and a sub-label under the item name. */
  const boiReference = (key: BoiKey): { node: ReactNode; master: number | null; sub?: string } => {
    switch (key) {
      case "motorPrice":
      case "gearboxPrice": {
        const ref = refs[key];
        if (!ref) return { master: null, node: <span className="text-muted-foreground">Not selected in the wizard</span> };
        const price = ref.price;
        const active = price !== null && draft[key] === priceText(price);
        return {
          master: price,
          node: (
            <RefLine text={ref.label} warn={ref.confirmed ? undefined : "not confirmed"}>
              {price !== null && (
                <UseChip
                  price={price}
                  active={active}
                  onClick={() => onChange({ [key]: active ? "" : priceText(price) } as Partial<Draft>)}
                  title="Copy the master price from the wizard into this field"
                />
              )}
            </RefLine>
          ),
        };
      }
      case "vfdPrice": {
        const picked = tag.vfdOptions.find((o) => o.driveDescription === draft.vfdModel);
        return {
          master: picked?.netPrice ?? null,
          sub: tag.motorKw !== null ? `Motor ${tag.motorKw} kW${tag.vfdRequired ? " · required" : ""}` : undefined,
          node: (
            <VfdOptions
              tag={tag}
              picked={draft.vfdModel}
              pickedPrice={draft.vfdPrice}
              onPick={(o) => onChange({ vfdModel: o.driveDescription, vfdPrice: priceText(o.netPrice) })}
              onClear={() => onChange({ vfdModel: "", vfdPrice: "" })}
            />
          ),
        };
      }
      case "mechSealPrice": {
        const o = tag.mechSealOption;
        const clear = () => onChange({ mechSealModel: "", mechSealPrice: "" });
        // Same seal but the BOI Master price has moved on (a new price list) or
        // was changed here: not "used" any more, so "Use ₹…" takes the current
        // price (user, 2026-12-11).
        const sameItem = !!o && draft.mechSealModel === o.label;
        const active = !!o && sameItem && boiState(draft.mechSealPrice, o.price) !== "diff";
        const stale = draft.mechSealModel && !active && (
          <UsedLine label={sameItem ? "Used at a different price" : "Used"} value={draft.mechSealModel} onClear={clear} />
        );
        if (!o)
          return {
            master: null,
            node: (
              <div className="flex flex-col items-start gap-1">
                {stale}
                <span className="text-warning">{tag.mechSealNote}</span>
              </div>
            ),
          };
        return {
          master: o.price,
          node: (
            <RefLine text={`${o.drawingNo} · ${o.material} · ${o.shaftSizeMm} mm shaft`}>
              <UseChip
                price={o.price}
                active={active}
                onClick={() => (active ? clear() : onChange({ mechSealModel: o.label, mechSealPrice: priceText(o.price) }))}
                title="Copy the BOI Master price into this line's base price"
              />
              {stale}
            </RefLine>
          ),
        };
      }
      case "drpPrice": {
        const o = tag.drpOption;
        const clear = () => onChange({ drpModel: "", drpPrice: "" });
        // Same kit but the BOI Master price has moved on: "Use ₹…" takes the
        // current price (user, 2026-12-11).
        const sameItem = !!o && draft.drpModel === o.label;
        const active = !!o && sameItem && boiState(draft.drpPrice, o.total) !== "diff";
        const stale = draft.drpModel && !active && (
          <UsedLine label={sameItem ? "Used at a different price" : "Used"} value={draft.drpModel} onClear={clear} />
        );
        if (!o)
          return {
            master: null,
            node: (
              <div className="flex flex-col items-start gap-1">
                {stale}
                <span className="text-warning">{tag.drpNote}</span>
              </div>
            ),
          };
        return {
          master: o.total,
          node: (
            <RefLine
              text={
                <>
                  {tag.model} · shaft {o.shaftDia} mm → probe {o.probeSizeMm} mm {formatInr(o.probeRate)}
                  {o.panelRate !== null && <> + panel {formatInr(o.panelRate)}</>}
                </>
              }
              warn={tag.modelConfirmed ? undefined : "model not confirmed"}
            >
              <UseChip
                price={o.total}
                active={active}
                onClick={() => (active ? clear() : onChange({ drpModel: o.label, drpPrice: priceText(o.total) }))}
                title="Copy the BOI Master DRP price (probe + panel) into this field"
              />
              {stale}
            </RefLine>
          ),
        };
      }
      default:
        return { master: null, node: <span className="text-muted-foreground">Manual entry</span> };
    }
  };

  return (
    <section id={`tag-${tag.tagId}`} className="scroll-mt-4 rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <header
        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${collapsed ? "" : "border-b border-border"}`}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
          title={collapsed ? "Expand this tag" : "Collapse this tag"}
        >
          <span className="mt-0.5 shrink-0 text-[13px] text-muted-foreground" aria-hidden="true">
            {collapsed ? "▸" : "▾"}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-foreground">
              {tag.tagName}
              <span className="ml-2 text-[13px] font-normal text-muted-foreground">{tag.model ?? "No pump selected"}</span>
            </span>
            {collapsed ? (
              <span className="mt-0.5 block text-[12px] text-muted-foreground">
                {tag.productCode ?? "No product code"} · Unit <b className="font-mono text-foreground">{formatInr(unit)}</b> ·{" "}
                {tag.quantity === null ? <span className="text-warning">qty not set</span> : `× ${tag.quantity}`} · Sub-total{" "}
                <b className="font-mono text-foreground">{formatInr(sub)}</b>
              </span>
            ) : (
              <span className="mt-0.5 block text-[12px] text-muted-foreground">
                {[tag.media, tag.driveSystem, tag.status].filter(Boolean).join(" · ")}
                {tag.model && !tag.modelConfirmed && <span className="ml-1 text-warning">· model not confirmed</span>}
              </span>
            )}
          </span>
        </button>
        <div className="flex items-center gap-2">
          {dirty && collapsed && <span className="text-[12px] font-medium text-warning">Unsaved changes</span>}
          {justSaved && !dirty && <span className="text-[12px] font-medium text-success">Saved</span>}
          {dirty && (
            <button type="button" className={btnSm} onClick={onReset} disabled={saving}>
              Discard
            </button>
          )}
          <button type="button" className={btnPrimarySm} onClick={onSave} disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </header>

      {(tag.priceChanges.length > 0 || tag.removedBoi.length > 0) && (
        <div className="flex flex-col gap-2 border-b border-border bg-warning/10 px-4 py-3 text-[12.5px] text-foreground">
          {tag.priceChanges.map((c) => (
            <div key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="min-w-0 flex-1">
                <b className="font-semibold text-warning">{c.label} changed</b> from {c.was} to {c.now}. Old price{" "}
                <b className="font-mono">{formatInr(c.price)}</b>
                {c.newPrice !== null ? (
                  <>
                    , new price <b className="font-mono">{formatInr(c.newPrice)}</b>.
                  </>
                ) : (
                  ". Type the new price below and Save, or keep the old one."
                )}
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {c.newPrice !== null && (
                  <button type="button" className={btnPrimarySm} onClick={() => onAnswerChange(c.key, true)}>
                    Use new price
                  </button>
                )}
                {c.now === "nothing selected" && (
                  <button type="button" className={btnSm} onClick={() => onRemoveFlagged(c.key)}>
                    Remove price
                  </button>
                )}
                <button type="button" className={btnSm} onClick={() => onAnswerChange(c.key, false)}>
                  Keep old price
                </button>
              </span>
            </div>
          ))}
          {tag.removedBoi.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="min-w-0 flex-1">
                {tag.removedBoi.map((r) => (
                  <span key={r.key} className="block">
                    <b className="font-semibold text-foreground">{r.label} {formatInr(r.price)} removed</b>: {r.reason}.
                  </span>
                ))}
              </span>
              <button type="button" className={btnSm} onClick={onDismissRemoved}>
                OK
              </button>
            </div>
          )}
          {reviewError && <p className="font-medium text-destructive">{reviewError}</p>}
        </div>
      )}

      <div className={`grid grid-cols-1 gap-5 p-4 lg:grid-cols-[1fr_280px] ${collapsed ? "hidden" : ""}`}>
        <div className="flex min-w-0 flex-col gap-4">
          {/* Pump & Accessories */}
          <div>
            <h3 className="mb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              Pump &amp; Accessories
            </h3>
            <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[1fr_200px]">
              <p className="pt-2 text-[13px] text-foreground">
                {tag.productCode ?? tag.model ?? "Pump"} with accessories
                {!tag.productCode && (
                  <span className="block text-[11.5px] text-warning">Product code not picked on the wizard&apos;s Pump &amp; Qty step</span>
                )}
              </p>
              <MoneyInput
                value={draft.paPrice}
                error={errors.paPrice}
                onChange={(v) => onChange({ paPrice: v })}
                label="Pump & Accessories price per unit"
                strong
              />
            </div>
            <PaSuggestionPanel
              tag={tag}
              data={paData}
              used={draft.paBasis}
              onUse={(price, basis) => onChange({ paPrice: priceText(price), paBasis: basis })}
              onClear={() => onChange({ paBasis: "", paPrice: "" })}
            />
          </div>

          {/* BOI items — one line per item: the wizard / BOI Master suggestion,
              base price, disc %, markup % and the quoted price. The left edge
              shows the line's state (priced / differs from master / not priced). */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">BOI Items (bought-out)</h3>
              <span className="hidden items-center gap-3.5 text-[11.5px] font-medium text-muted-foreground sm:flex">
                {(["ok", "diff", "empty"] as const).map((s) => (
                  <span key={s} className="inline-flex items-center gap-1.5">
                    <i className={`inline-block h-2 w-2 rounded-full ${BOI_DOT[s]}`} />
                    {BOI_STATE_LABEL[s]}
                  </span>
                ))}
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <div
                className={`hidden border-b border-border bg-muted py-2 pr-3 pl-[15px] text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase sm:grid sm:gap-x-2.5 ${BOI_GRID}`}
              >
                <span>Item</span>
                <span>Reference / suggestion</span>
                <span>Base price</span>
                <span className="text-right">Disc %</span>
                <span className="text-right">Markup %</span>
                <span className="text-right">Price</span>
              </div>

              {BOI_ITEMS.map((item) => {
                const key = item.key;
                // Mechanical seal on a non-mechanical sealing - or the standard
                // ACME MSA seal, which is priced in P&A - is one muted line until
                // "Price anyway" (or a price is already there).
                const sealing = tag.codeHints.sealingType;
                const msa = isStandardMechSeal(tag);
                if (
                  key === "mechSealPrice" &&
                  sealing &&
                  (sealing !== "Mechanical Seal" || msa) &&
                  !draft.mechSealPrice &&
                  !draft.mechSealModel &&
                  !sealOpen
                ) {
                  return (
                    <div
                      key={key}
                      className={`grid grid-cols-1 gap-1 border-b border-l-[3px] border-border border-l-[color:var(--sc-border)] bg-muted px-3 py-2 text-muted-foreground/70 sm:items-center sm:gap-x-2.5 ${BOI_GRID}`}
                    >
                      <span className="text-[13px] font-semibold">{item.label}</span>
                      <span className="text-[12px] sm:col-span-4">
                        <span className="mr-2 rounded bg-card px-1.5 py-px text-[11px] font-semibold text-muted-foreground">N/A</span>
                        {msa
                          ? "ACME MSA is the standard mechanical seal - priced in Pump & Accessories (P&A suggestion), not here"
                          : (tag.mechSealNote ?? `${sealing} — no mechanical seal`)}
                        <button
                          type="button"
                          className="ml-2 text-[12px] font-semibold text-primary hover:underline"
                          onClick={() => setSealOpen(true)}
                        >
                          Price anyway
                        </button>
                      </span>
                      <span className="hidden text-right sm:block">—</span>
                    </div>
                  );
                }
                const r = boiReference(key);
                return (
                  <BoiRow
                    key={key}
                    label={item.label}
                    sub={r.sub}
                    state={boiState(draft[key], r.master)}
                    reference={r.node}
                    base={draft[key]}
                    master={r.master}
                    pct={draft.adjust[key]}
                    net={boiNet(prices, key)}
                    error={errors[key] || errors[`${key}-pct`]}
                    onBase={(v) => onChange({ [key]: v } as Partial<Draft>)}
                    onPct={(patch) => onChange({ adjust: { ...draft.adjust, [key]: { ...draft.adjust[key], ...patch } } })}
                  />
                );
              })}

              <datalist id={`other-names-${tag.tagId}`}>
                {otherNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {draft.others.map((o, i) => (
                <BoiRow
                  key={`other-${i}`}
                  label="Other"
                  state={boiState(o.price, null)}
                  reference={
                    <div className="flex items-center gap-2">
                      <input
                        className={`${inputCls} py-1.5`}
                        placeholder="Item name, e.g. Coupling guard"
                        list={`other-names-${tag.tagId}`}
                        value={o.name}
                        maxLength={100}
                        onChange={(e) => setOther(i, { name: e.target.value })}
                        aria-label="Other item name"
                      />
                      <button
                        type="button"
                        className="shrink-0 rounded-md px-2 py-1.5 text-[12px] font-semibold text-destructive hover:bg-destructive/10"
                        onClick={() => onChange({ others: draft.others.filter((_, j) => j !== i) })}
                        aria-label="Remove this item"
                      >
                        Remove
                      </button>
                    </div>
                  }
                  base={o.price}
                  master={null}
                  pct={o}
                  net={prices.others[i] ? otherNet(prices, prices.others[i]) : null}
                  error={errors[`other-${i}`] || errors[`other-${i}-pct`]}
                  onBase={(v) => setOther(i, { price: v })}
                  onPct={(patch) => setOther(i, patch)}
                />
              ))}

              <div className="border-l-[3px] border-l-transparent px-3 py-2">
                <button
                  type="button"
                  className="text-[12.5px] font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground/70 disabled:no-underline"
                  onClick={() => onChange({ others: [...draft.others, newOther()] })}
                  disabled={draft.others.length >= MAX_OTHER_ITEMS}
                >
                  + Add other item
                </button>
              </div>
            </div>
          </div>

          {error && <p className="text-[12.5px] text-destructive">{error}</p>}
          {tag.updatedAt && (
            <p className="text-[11.5px] text-muted-foreground/70">
              Last saved {new Date(tag.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
              {tag.updatedByName ? ` by ${tag.updatedByName}` : ""}
            </p>
          )}
        </div>

        {/* Totals */}
        <aside className="flex h-fit flex-col gap-2 rounded-lg border border-border bg-muted p-4 text-[13px]">
          <TotalRow label="Pump & Accessories" value={formatInr(prices.paPrice ?? 0)} />
          {discount.paPct > 0 && (
            <TotalRow label={`P&A less ${discount.paPct}% discount`} value={formatInr(finalPa(prices, discount) ?? 0)} />
          )}
          <TotalRow label="BOI items" value={formatInr(boiTotal(prices))} />
          {discount.boiPct > 0 && (
            <TotalRow label={`BOI less ${discount.boiPct}% discount`} value={formatInr(finalBoi(prices, discount))} />
          )}
          <div className="my-1 border-t border-border" />
          <TotalRow label="Unit price" value={formatInr(unit)} strong />
          <TotalRow
            label="Quantity"
            value={tag.quantity === null ? "not set" : `× ${tag.quantity}`}
            warn={tag.quantity === null}
          />
          <div className="my-1 border-t border-input" />
          <TotalRow label="Sub-total" value={formatInr(sub)} big />
          <p className="mt-1 text-[11.5px] text-muted-foreground">Quantity comes from the wizard's Pump & Qty step.</p>
        </aside>
      </div>
    </section>
  );
}

// --- BOI table ------------------------------------------------------------------

type BoiState = "ok" | "diff" | "empty";
const BOI_GRID = "sm:grid-cols-[112px_minmax(0,1fr)_132px_68px_68px_96px]";
const BOI_EDGE: Record<BoiState, string> = {
  ok: "border-l-[color:var(--sc-success)]",
  diff: "border-l-[color:var(--sc-warning)]",
  empty: "border-l-[color:var(--sc-border)]",
};
const BOI_DOT: Record<BoiState, string> = { ok: "bg-success", diff: "bg-warning", empty: "bg-muted-foreground/50" };
const BOI_STATE_LABEL: Record<BoiState, string> = { ok: "Priced", diff: "Differs from master", empty: "Not priced" };

/** Not priced (blank or invalid), priced, or priced but not the master price. */
function boiState(base: string, master: number | null): BoiState {
  const n = parsePrice(base);
  if (n === null || n === undefined) return "empty";
  return master !== null && rupees(master) !== n ? "diff" : "ok";
}

/** "Use ₹…" pill; once used it turns green ("✓ Used ₹…  ×") and a click clears it. */
function UseChip({
  price,
  active,
  onClick,
  title,
  verb = "Used",
}: {
  price: number;
  active: boolean;
  onClick: () => void;
  title: string;
  verb?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={active ? "Click to clear this price" : title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-px font-mono text-[11.5px] font-semibold whitespace-nowrap transition-colors ${
        active
          ? "border-success/40 bg-success/10 text-success"
          : "border-primary/25 bg-card text-primary hover:bg-primary/8"
      }`}
    >
      {active ? `✓ ${verb} ${formatInr(price)}` : `Use ${formatInr(price)}`}
      {active && (
        <span aria-hidden className="font-sans opacity-70">
          ×
        </span>
      )}
    </button>
  );
}

/** A BOI line's reference text with its warning and the Use pill below. */
function RefLine({ text, warn, children }: { text: ReactNode; warn?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <span>
        {text}
        {warn && <span className="ml-1 text-warning">({warn})</span>}
      </span>
      {children}
    </div>
  );
}

/** A used BOI Master item that no longer matches today's suggestion. */
function UsedLine({ label = "Used", value, onClear }: { label?: string; value: string; onClear: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-[11.5px]">
      <span className="text-foreground">
        {label}: {value}
      </span>
      <button type="button" className="font-semibold text-muted-foreground hover:text-destructive" onClick={onClear}>
        Clear
      </button>
    </span>
  );
}

const DUTY_SHORT = { Nominal: "N", "Light Duty": "LD", "Heavy Duty": "HD" } as const;

/** The VFD line's reference: the BOI Master drives covering the motor kW (one
 *  per duty), each with its net price (list less discount, plus BOP extra). */
function VfdOptions({
  tag,
  picked,
  pickedPrice,
  onPick,
  onClear,
}: {
  tag: CommercialTag;
  picked: string;
  /** The line's base price now - compared with the picked drive's net price. */
  pickedPrice: string;
  onPick: (o: VfdOption) => void;
  onClear: () => void;
}) {
  const pickedOpt = tag.vfdOptions.find((o) => o.driveDescription === picked);
  // The picked drive's BOI Master price has moved on (a new price list) or was
  // changed here: not "picked" any more, so "Use ₹…" takes the current price
  // (user, 2026-12-11).
  const priceMoved = !!pickedOpt && pickedOpt.netPrice !== null && boiState(pickedPrice, pickedOpt.netPrice) === "diff";
  const stale = picked && (!pickedOpt || priceMoved) && (
    <UsedLine label={pickedOpt ? "Picked at a different price" : "Picked"} value={picked} onClear={onClear} />
  );
  if (tag.motorKw === null || tag.vfdOptions.length === 0)
    return (
      <div className="flex flex-col items-start gap-1">
        {stale}
        <span className="text-warning">
          {tag.motorKw === null
            ? "No motor kW on the Motor Rating step to match a drive"
            : `No drive in the BOI Master covers ${tag.motorKw} kW`}
        </span>
      </div>
    );
  return (
    <div className="flex flex-col gap-1">
      {tag.vfdOptions.map((o) => {
        const active = o.driveDescription === picked && !priceMoved;
        return (
          <div key={o.driveDescription} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px]">
            {o.netPrice !== null ? (
              <UseChip
                price={o.netPrice}
                active={active}
                verb="Picked"
                onClick={() => (active ? onClear() : onPick(o))}
                title={`List ${formatInr(o.listPrice)} less ${o.discountPct ?? 0}% + BOP ${formatInr(o.bopExtra ?? 0)}`}
              />
            ) : (
              <span className="text-muted-foreground/70">no price</span>
            )}
            <span className="font-mono font-semibold text-foreground">{o.driveDescription}</span>
            <span className="text-muted-foreground" title="N = Nominal use · LD = Light duty · HD = Heavy duty">
              {[o.make, o.frame, o.duties.map((d) => `${DUTY_SHORT[d.duty]} ${d.kw} kW`).join(" / ")].filter(Boolean).join(" · ")}
            </span>
          </div>
        );
      })}
      {stale}
    </div>
  );
}

function PctInput({ value, label, onChange }: { value: string; label: string; onChange: (v: string) => void }) {
  return (
    <div className="relative w-[68px] shrink-0">
      <input
        className={`${moneyCls} pr-6`}
        inputMode="decimal"
        placeholder="0"
        value={value}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[12px] text-muted-foreground">%</span>
    </div>
  );
}

/** One BOI line: item, reference, base price, disc %, markup % and the quoted
 *  price (base × (1 − disc %) × (1 + markup %)). */
function BoiRow({
  label,
  sub,
  state,
  reference,
  base,
  master,
  pct,
  net,
  error,
  onBase,
  onPct,
}: {
  label: string;
  sub?: string;
  state: BoiState;
  reference: ReactNode;
  base: string;
  master: number | null;
  pct: PctDraft;
  net: number | null;
  error?: string;
  onBase: (v: string) => void;
  onPct: (patch: Partial<PctDraft>) => void;
}) {
  return (
    <div
      className={`grid grid-cols-1 gap-2 border-b border-l-[3px] border-border px-3 py-2.5 sm:items-center sm:gap-x-2.5 ${BOI_GRID} ${BOI_EDGE[state]}`}
    >
      <div className="text-[13px] font-semibold text-foreground">
        {label}
        {sub && <span className="mt-px block text-[11px] font-normal text-muted-foreground">{sub}</span>}
      </div>
      <div className="min-w-0 text-[12px] text-foreground">{reference}</div>
      <div className="flex items-center gap-2 sm:contents">
        <div className="min-w-0 flex-1 sm:flex-none">
          <MoneyInput
            grouped
            value={base}
            onChange={onBase}
            label={`${label} base price per unit`}
            invalid={!!error}
            warn={state === "diff"}
            title={state === "diff" && master !== null ? `Master price ${formatInr(master)}` : undefined}
          />
        </div>
        <PctInput value={pct.discountPct} label={`${label} vendor discount %`} onChange={(v) => onPct({ discountPct: v })} />
        <PctInput value={pct.markupPct} label={`${label} markup %`} onChange={(v) => onPct({ markupPct: v })} />
        <span
          className={`w-[96px] shrink-0 text-right font-mono text-[13.5px] ${net === null ? "text-muted-foreground/70" : "font-bold text-foreground"}`}
          title="Base × (1 − disc %) × (1 + markup %)"
        >
          {formatInr(net)}
        </span>
      </div>
      {error && <span className="text-[11.5px] text-destructive sm:col-span-6 sm:text-right">{error}</span>}
    </div>
  );
}

/** "NON SUGAR INDUSTRIES - Price List_V6_" → "Non Sugar Industries V6". */
const levelName = (l: PaLevel) =>
  l.title
    .replace(/\s*-\s*Price List_?/i, " ")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\bNi\b/g, "NI")
    .replace(/\bV(\d)/g, "V$1");
const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "");

/** The P&A price suggestion from the L1–L4 price lists (lib/pa-price.ts):
 *  the tag's model row × MOC column, the sheet's adjustments as tick-boxes
 *  (pre-ticked from the data), one price per list to use. */
function PaSuggestionPanel({
  tag,
  data,
  used,
  onUse,
  onClear,
}: {
  tag: CommercialTag;
  data: PaPriceData | "error" | null;
  used: string;
  onUse: (price: number, basis: string) => void;
  onClear: () => void;
}) {
  const inputs = useMemo(() => paInputsFor(tag), [tag]);
  const sug = useMemo(() => (data && data !== "error" ? paSuggestion(data, inputs) : null), [data, inputs]);
  // The ACME MSA seal amount can be typed over; it starts from the amount in
  // the saved basis ("MSA seal +4500"), else the BOI Master price.
  const usedRef = useRef(used);
  usedRef.current = used;
  // A by-hand rubber amount (other rubber X; Viton / HNBR with no amount listed) the
  // same way, from "<name> +8000" in the saved basis (user, 2026-12-31).
  const savedAmount = (a: PaAdjustment) =>
    a.basisName ? amountFromBasis(usedRef.current, a.basisName) : sealAmountFromBasis(usedRef.current);
  const defaults = useMemo(() => {
    const keys = new Set((sug?.adjustments ?? []).filter((a) => a.defaultOn).map((a) => a.key));
    for (const a of sug?.adjustments ?? []) if (a.editable && savedAmount(a) !== null) keys.add(a.key);
    return keys;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sug]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const a of sug?.adjustments ?? []) {
      const saved = a.editable ? savedAmount(a) : null;
      if (saved !== null) next[a.key] = String(saved);
    }
    setTyped(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sug]);
  // By-hand amounts still to be typed: the Use buttons wait for them.
  const missing = (sug?.adjustments ?? []).filter((a) => a.required && !(typed[a.key] ?? "").length);
  const amounts = useMemo<PaAmounts>(
    () => Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, Number(v) || 0])),
    [typed],
  );
  const [on, setOn] = useState<Set<string>>(defaults);
  useEffect(() => setOn(defaults), [defaults]);
  const toggle = (key: string, group?: string) =>
    setOn((cur) => {
      // A by-hand rubber amount is always on.
      if (sug?.adjustments.some((a) => a.key === key && a.required)) return cur;
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else {
        // Only one of a group (size up / size down).
        if (group) for (const a of sug?.adjustments ?? []) if (a.group === group) next.delete(a.key);
        next.add(key);
      }
      return next;
    });

  const from = (k: keyof typeof inputs.source) => (inputs.source[k] ? `${k === "subCategory" ? "sub-category" : k} from ${inputs.source[k]}` : null);

  return (
    <div className="mt-2 rounded-lg border border-border bg-muted/50 p-3 text-[12px] text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">Price suggestion · L1–L4 price list</span>
        {used && (
          <span className="flex flex-wrap items-center gap-2">
            <span>
              Used: <span className="font-mono text-[11.5px]">{used}</span>
            </span>
            <button type="button" className="text-[11.5px] font-semibold text-muted-foreground hover:text-destructive" onClick={onClear}>
              Clear
            </button>
          </span>
        )}
      </div>

      {data === null && <p className="mt-1 text-muted-foreground">Loading the price list…</p>}
      {data === "error" && <p className="mt-1 text-destructive">Couldn&apos;t load the price list.</p>}
      {sug?.problem && <p className="mt-1 text-warning">{sug.problem}</p>}

      {sug && !sug.problem && sug.row && sug.col && data && data !== "error" && (
        <div className="mt-1.5 flex flex-col gap-2">
          <p>
            Row <b className="text-foreground">{sug.row.pumpModelNo}</b> · MOC <b className="text-foreground">{sug.col.toUpperCase()}</b>
            <span className="ml-1 text-muted-foreground">
              ({[from("model"), from("moc"), from("subCategory"), from("rubber")].filter(Boolean).join(", ")})
            </span>
          </p>
          {sug.notes.length > 0 && <p className="text-muted-foreground">{sug.notes.join(" · ")}</p>}

          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {sug.adjustments.map((a) =>
              a.editable ? (
                <span key={a.key} className="flex flex-wrap items-center gap-1.5" title={a.note}>
                  {a.required ? (
                    <span className="font-medium text-foreground">{a.label}</span>
                  ) : (
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={on.has(a.key)}
                        onChange={() => toggle(a.key, a.group)}
                        className="h-3.5 w-3.5 accent-[var(--sc-primary)]"
                      />
                      <span className={on.has(a.key) ? "text-foreground" : ""}>{a.label}</span>
                    </label>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={a.required ? `${a.label.replace(/:\s*\+ ₹$/, "")} extra price in P&A` : "Mechanical seal price in P&A"}
                    placeholder={a.required ? "type ₹" : undefined}
                    value={typed[a.key] ?? (a.required ? "" : String(a.add ?? 0))}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^\d]/g, "").slice(0, 9);
                      setTyped((t) => ({ ...t, [a.key]: v }));
                      // Typing a price means the seal is in.
                      setOn((cur) => (cur.has(a.key) ? cur : new Set(cur).add(a.key)));
                    }}
                    className={`w-[92px] rounded-md border bg-card px-1.5 py-0.5 text-right font-mono text-[12px] text-foreground focus:border-primary focus:outline-none ${a.required && !(typed[a.key] ?? "").length ? "border-warning" : "border-input"}`}
                  />
                  {typed[a.key] !== undefined && Number(typed[a.key]) !== (a.add ?? 0) && a.add ? (
                    <>
                      <span className="text-[11px] text-warning">edited</span>
                      <button
                        type="button"
                        className="text-[11px] font-semibold text-primary hover:underline"
                        onClick={() =>
                          setTyped((t) => {
                            const next = { ...t };
                            delete next[a.key];
                            return next;
                          })
                        }
                      >
                        Reset to ₹{(a.add ?? 0).toLocaleString("en-IN")}
                      </button>
                    </>
                  ) : (
                    a.note && <span className="text-[11px] text-muted-foreground/70">({a.note})</span>
                  )}
                </span>
              ) : (
                <label key={a.key} className="flex cursor-pointer items-center gap-1.5" title={a.note}>
                  <input
                    type="checkbox"
                    checked={on.has(a.key)}
                    onChange={() => toggle(a.key, a.group)}
                    className="h-3.5 w-3.5 accent-[var(--sc-primary)]"
                  />
                  <span className={on.has(a.key) ? "text-foreground" : ""}>{a.label}</span>
                  {a.note && <span className="text-[11px] text-muted-foreground/70">({a.note})</span>}
                </label>
              ),
            )}
          </div>

          {missing.length > 0 && (
            <p className="text-warning">
              Type the extra price for {missing.map((a) => a.label.replace(/:\s*\+ ₹$/, "")).join(", ")} first (0 if there is none) - the Use buttons wait for it.
            </p>
          )}
          <div className="flex flex-col divide-y divide-border rounded-md border border-border bg-card">
            {data.levels.map((l) => {
              const { base, price } = paPrice(sug, l.level, on, amounts);
              const basis = paBasisText(sug, l.level, on, amounts);
              const active = used === basis;
              return (
                <div key={l.level} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 ${active ? "bg-primary/8" : ""}`}>
                  <span className="w-[22px] font-mono font-semibold text-foreground">{l.level}</span>
                  <span className="min-w-0 flex-1 truncate" title={`${l.title} ${l.dateText ?? ""}`}>
                    {levelName(l)} <span className="text-muted-foreground/70">· {dmy(l.listDate)}</span>
                  </span>
                  {price === null ? (
                    <span className="text-muted-foreground/70">
                      {sug.onlyLevel && l.level !== sug.onlyLevel ? `priced from the ${sug.onlyLevel} list only` : `no ${sug.col?.toUpperCase()} price in this list`}
                    </span>
                  ) : (
                    <>
                      <span className="font-mono text-muted-foreground">list {formatInr(base)}</span>
                      <button
                        type="button"
                        disabled={!active && missing.length > 0}
                        className="rounded-md border border-border bg-card px-1.5 py-0.5 font-mono text-[11.5px] text-primary hover:border-primary disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-60 disabled:hover:border-border"
                        onClick={() => (active ? onClear() : onUse(price, basis))}
                        title={active ? "Click to clear this price" : missing.length > 0 ? "Type the extra rubber price first" : basis}
                      >
                        {active ? "Used" : "Use"} {formatInr(price)}{active && " ✕"}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** One remarks note for the whole Commercial Summary (all tags and groups). */
function RemarksCard({
  projectId,
  saved,
  onSaved,
}: {
  projectId: string;
  saved: string;
  onSaved: (remarks: string) => void;
}) {
  const [text, setText] = useState(saved);
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  useEffect(() => setText(saved), [saved]);
  const dirty = text.trim() !== saved;
  const save = async () => {
    setState("saving");
    try {
      await saveCommercialRemarks(projectId, text.trim());
      onSaved(text.trim());
      setState("saved");
    } catch {
      setState("error");
    }
  };
  return (
    <section className="rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-[14px] font-semibold text-foreground">Remarks</h2>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-muted-foreground">
            {state === "saving" ? "Saving…" : state === "error" ? "Couldn't save — try again" : state === "saved" && !dirty ? "Saved" : "One note for the whole enquiry"}
          </span>
          <button type="button" className={btnPrimarySm} onClick={() => void save()} disabled={!dirty || state === "saving"}>
            Save
          </button>
        </div>
      </header>
      <div className="p-4">
        <textarea
          className={`${inputCls} min-h-[72px] resize-y`}
          value={text}
          maxLength={2000}
          placeholder="Optional notes on these prices"
          onChange={(e) => {
            setText(e.target.value);
            if (state === "saved") setState("");
          }}
          aria-label="Commercial Summary remarks"
        />
      </div>
    </section>
  );
}

function MoneyInput({
  value,
  error,
  onChange,
  label,
  grouped,
  invalid,
  warn,
  title,
  strong,
}: {
  value: string;
  error?: string;
  onChange: (v: string) => void;
  label: string;
  /** Show 24,457 while not editing; keeps plain digits as the value. */
  grouped?: boolean;
  /** Red border without the message (the row shows it). */
  invalid?: boolean;
  /** Amber box — the price isn't the master price. */
  warn?: boolean;
  title?: string;
  /** Bold, larger figure (the P&A price). */
  strong?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const shown = grouped && !focused && /^\d+$/.test(value) ? Number(value).toLocaleString("en-IN") : value;
  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] text-muted-foreground">₹</span>
        <input
          className={`${moneyCls} pl-7 ${error || invalid ? "border-destructive" : ""}`}
          style={{
            ...(strong ? { fontSize: 15, fontWeight: 700 } : {}),
            ...(warn && !error && !invalid ? { background: "color-mix(in srgb, var(--sc-warning) 10%, transparent)", borderColor: "color-mix(in srgb, var(--sc-warning) 45%, transparent)" } : {}),
          }}
          inputMode="numeric"
          placeholder="0"
          value={shown}
          title={title}
          aria-label={label}
          aria-invalid={!!(error || invalid)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const v = e.target.value.replace(/\.\d*/g, "");
            onChange(grouped ? v.replace(/\D/g, "") : v.replace(/[^\d,]/g, ""));
          }}
        />
      </div>
      {error && <span className="text-[11.5px] text-destructive">{error}</span>}
    </div>
  );
}

function TotalRow({
  label,
  value,
  strong,
  big,
  warn,
}: {
  label: string;
  value: string;
  strong?: boolean;
  big?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={big || strong ? "font-semibold text-foreground" : "text-foreground"}>{label}</span>
      <span
        className={`font-mono ${big ? "text-[16px] font-bold text-foreground" : strong ? "font-semibold text-foreground" : "text-foreground"} ${
          warn ? "text-destructive" : ""
        }`}
      >
        {value}
      </span>
    </div>
  );
}

const RupeeIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 4h12M6 9h12M14.5 20 7 13h2.5a4.5 4.5 0 0 0 0-9" />
  </svg>
);

/** The neutral page shown while the enquiry loads (pump or spare not known yet). */
function CommercialLoading() {
  // The top bar says neither Commercial Summary nor spare quotation yet.
  usePageTitle("Commercial", "Loading the enquiry…");
  return (
    <div className="min-h-full bg-background">
      <div className="flex w-full flex-col gap-4 px-4 py-5 sm:px-6 min-[1101px]:px-0" aria-busy="true">
        <div className="h-14 animate-pulse rounded-lg border border-border bg-card" />
        <div className="rounded-lg border border-border bg-card p-8 text-center text-[13px] text-muted-foreground">Loading the enquiry…</div>
      </div>
    </div>
  );
}

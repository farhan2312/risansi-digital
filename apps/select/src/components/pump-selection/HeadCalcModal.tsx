"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Printer } from "lucide-react";

import { HeadCalculatorView, printPdf, type CalcMode } from "../../screens/head-calculator/HeadCalculatorPage";
import PdfPreviewModal, { type PdfPreview } from "../ui/PdfPreviewModal";
import { useCurrentUser } from "../../contexts/CurrentUserContext";
import { calculateHead, type HeadCalcInput } from "../../lib/head-calculator";
import { calculateDischarge, type DischargeCalcInput } from "../../lib/discharge-calculator";
import type { HeadCalcSide, SavedHeadCalc, StoredHeadCalc } from "../../lib/head-calc-store";

const btn =
  "inline-flex items-center gap-1.5 rounded-lg border border-line bg-paper px-3 py-1.5 text-[12.5px] font-semibold text-fg-2 hover:border-accent hover:text-accent";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");

/** "09.12.2026" from a stored timestamp. */
const dotDate = (v: string | null | undefined): string => {
  const d = v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
};

/** Same inputs, whatever the key order. */
const sameInputs = (a: object | null, b: object | null): boolean => {
  if (!a || !b) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const k of keys) if (String(ra[k] ?? "") !== String(rb[k] ?? "")) return false;
  return true;
};

/**
 * The Head Calculator (suction NPSH + discharge head) for one enquiry tag,
 * opened from the General Information step. Each tab has its own Save: only
 * that tab's inputs and results are stored with the tag (api/head-calc), the
 * other tab's saved values stay as they are. The Head field is filled by hand.
 * Rendered on document.body: inside the wizard's .step-card every <h2> would
 * pick up the step's banner style (GeneralInformationStep.css).
 */
export default function HeadCalcModal({
  initial,
  stored,
  savedAt,
  onClose,
  onSave,
}: {
  /** What the tabs open with: the saved inputs, else seeded from the step. */
  initial: SavedHeadCalc;
  /** The tag's saved inputs as stored (a tab never saved is null). */
  stored: StoredHeadCalc | null;
  /** When each tab was last saved (null = not saved). */
  savedAt: { suction: string | null; discharge: string | null };
  onClose: () => void;
  /** Saves one tab; rejects when the save fails. */
  onSave: (side: HeadCalcSide, input: HeadCalcInput | DischargeCalcInput) => Promise<void>;
}) {
  const [mode, setMode] = useState<CalcMode>("discharge");
  const [suction, setSuction] = useState<HeadCalcInput>(initial.suction);
  const [discharge, setDischarge] = useState<DischargeCalcInput>(initial.discharge);
  // The inputs last saved per tab, to tell the user about unsaved edits.
  const [lastSaved, setLastSaved] = useState<StoredHeadCalc>({
    suction: stored?.suction ?? null,
    discharge: stored?.discharge ?? null,
  });
  const [saving, setSaving] = useState<HeadCalcSide | null>(null);
  const [saveError, setSaveError] = useState("");
  const dis = useMemo(() => calculateDischarge(discharge), [discharge]);
  const npsh = useMemo(() => calculateHead(suction), [suction]);

  // PDF report of the tab on screen, in a preview pop-up with Print and Save
  // (same report as the Head Calculator page); jsPDF loads only when asked.
  const { user } = useCurrentUser();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [preview, setPreview] = useState<(PdfPreview & { title: string }) | null>(null);
  const openPdf = async () => {
    setPdfBusy(true);
    try {
      const { buildHeadCalcPdf } = await import("../../lib/head-calc-pdf");
      const generatedBy = user?.name || user?.email || undefined;
      const file = await buildHeadCalcPdf(
        mode === "suction" ? { mode, form: suction, generatedBy } : { mode, form: discharge, generatedBy },
      );
      setPreview({
        url: URL.createObjectURL(file.blob),
        filename: file.filename,
        title: mode === "suction" ? "NPSH report" : "Discharge head report",
      });
    } finally {
      setPdfBusy(false);
    }
  };
  const closePdf = useCallback(() => {
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p.url);
      return null;
    });
  }, []);

  useEffect(() => {
    // With the PDF preview open, Escape closes only the preview (its own handler).
    if (preview) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, preview]);

  const side: HeadCalcSide = mode === "suction" ? "suction" : "discharge";
  const current = side === "suction" ? suction : discharge;
  const savedOn = dotDate(savedAt[side]);
  const unsaved = !savedOn || !sameInputs(current, lastSaved[side]);

  const save = async () => {
    setSaving(side);
    setSaveError("");
    try {
      await onSave(side, current);
      setLastSaved((s) => ({ ...s, [side]: current }));
    } catch {
      setSaveError("Couldn't save — please try again.");
    } finally {
      setSaving(null);
    }
  };

  const friction = dis.frictionLossLine + dis.frictionLossBends + dis.frictionLossValves + dis.frictionLossNRV;
  const tabName = side === "suction" ? "Suction" : "Discharge";

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        className="flex max-h-[94vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-xl border border-line bg-paper"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-fg">Head Calculator</h3>
            <p className="text-[12.5px] text-fg-3">
              Suction (NPSH) and discharge head for this tag — each tab is saved with the tag by its own Save button.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className={btn} onClick={openPdf} disabled={pdfBusy}>
              <FileDown className="size-4" /> {pdfBusy ? "Preparing…" : "PDF report"}
            </button>
            <button type="button" className={btn} onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-sunk px-4 pb-4">
          <HeadCalculatorView
            mode={mode}
            setMode={(m) => {
              setMode(m);
              setSaveError("");
            }}
            suction={suction}
            setSuction={setSuction}
            discharge={discharge}
            setDischarge={setDischarge}
          />
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
          <div className="min-w-0 text-[12.5px] text-fg-2">
            {side === "discharge" ? (
              <p>
                Total discharge head <b className="font-mono text-fg">{fmt(dis.totalHead)} MWC</b>
                <span className="mx-2 text-fg-4">·</span>
                Static head <b className="font-mono text-fg">{fmt(dis.pressureFromHeight)}</b>
                <span className="mx-2 text-fg-4">·</span>
                Friction loss <b className="font-mono text-fg">{fmt(friction)}</b>
              </p>
            ) : (
              <p>
                NPSHA <b className="font-mono text-fg">{fmt(npsh.npsha)}</b>
                <span className="mx-2 text-fg-4">·</span>
                NPSHR <b className="font-mono text-fg">{fmt(npsh.npshr)}</b>
                <span className="mx-2 text-fg-4">·</span>
                Total head loss <b className="font-mono text-fg">{fmt(npsh.totalLoss)}</b>
                <span className="mx-2 text-fg-4">·</span>
                Margin <b className="font-mono text-fg">{fmt(npsh.margin)} MWC</b>
                <span className={`ml-1.5 ${npsh.status === "ok" ? "text-pos" : npsh.status === "caution" ? "text-warn" : "text-neg"}`}>
                  ({npsh.statusText})
                </span>
              </p>
            )}
            <p className="mt-0.5 text-[12px]">
              {!savedOn ? (
                <span className="text-fg-3">{tabName} not saved for this tag yet.</span>
              ) : unsaved ? (
                <span className="text-warn">
                  {tabName} saved {savedOn} — you have unsaved changes.
                </span>
              ) : (
                <span className="text-pos">{tabName} saved {savedOn}.</span>
              )}
              {saveError && <span className="ml-2 text-neg">{saveError}</span>}
            </p>
          </div>
          <button type="button" className={btnPrimary} onClick={save} disabled={saving !== null}>
            {saving ? "Saving…" : `Save ${side}`}
          </button>
        </footer>
      </div>
      {preview && (
        <div onClick={(e) => e.stopPropagation()}>
          <PdfPreviewModal
            preview={preview}
            title={preview.title}
            onClose={closePdf}
            downloadLabel="Save PDF"
            actions={
              <button
                type="button"
                onClick={() => printPdf(preview.url)}
                className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[13px] font-semibold text-fg-2 transition hover:border-accent hover:text-accent"
              >
                <Printer className="size-4" /> Print
              </button>
            }
          />
        </div>
      )}
    </div>,
    document.body,
  );
}

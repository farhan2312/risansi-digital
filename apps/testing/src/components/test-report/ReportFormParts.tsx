"use client";

import type { ReactNode } from "react";
import { FlaskConical, Info, Loader2, Plus, Send, TriangleAlert, type LucideIcon } from "lucide-react";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { cn } from "@/lib/utils";

/*
 * The frame both report forms (Observation Sheet, Viscosity Correction Chart)
 * are drawn in: the screen header, the error / prefill notices, a card per
 * part of the sheet and the submit bar -- same look as the rest of the portal.
 * The fields inside keep their .field / .form-grid / .points-table classes,
 * styled to match in TestReportForm.css.
 */

export const REPORT_CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

/** Screen header, notices and whatever sits above the form (the pump tabs). */
export const ReportFormShell = ({
  eyebrow,
  heading,
  subheading,
  submitError,
  notice,
  beforeForm,
  children,
}: {
  eyebrow: string;
  heading: ReactNode;
  subheading?: ReactNode;
  submitError?: string;
  notice?: string;
  beforeForm?: ReactNode;
  children: ReactNode;
}) => (
  <div className="test-report-page tw-reset tw-links flex w-full flex-col gap-5">
    <ScreenHeader eyebrow={eyebrow} eyebrowIcon={FlaskConical} title={heading} subtitle={subheading} />
    {submitError && (
      <div
        className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong"
        role="alert"
      >
        <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
        {submitError}
      </div>
    )}
    {notice && (
      <div className="flex items-start gap-2 rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-sm text-text-h" role="status">
        <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
        {notice}
      </div>
    )}
    {beforeForm}
    {children}
  </div>
);

/** One part of the sheet: a card with an icon, a title and a line of help. `flush` drops the inner padding (tables). */
export const ReportSection = ({
  icon: Icon,
  title,
  description,
  tint = "var(--accent)",
  flush,
  footer,
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  tint?: string;
  flush?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) => (
  <Card className={cn("gap-0 overflow-hidden py-0", REPORT_CARD_SHADOW)}>
    <div className="flex items-center gap-3 px-5 py-4">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg"
        style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <h2 className="m-0 text-[15px] font-semibold text-text-h">{title}</h2>
        {description && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
    </div>
    <div className={cn("border-t border-border", !flush && "p-5")}>{children}</div>
    {footer && <div className="flex flex-wrap items-center gap-2 border-t border-border bg-secondary/40 px-5 py-3">{footer}</div>}
  </Card>
);

/** "+ Add test point" under the points table. */
export const AddPointButton = ({ onClick }: { onClick: () => void }) => (
  <Button type="button" variant="outline" size="sm" className="bg-card" onClick={onClick}>
    <Plus />
    Add test point
  </Button>
);

/** Cancel / submit, right-aligned under the last card. */
export const ReportFormActions = ({
  onCancel,
  isSubmitting,
  submitLabel,
}: {
  onCancel: () => void;
  isSubmitting: boolean;
  submitLabel: string;
}) => (
  <div className="flex flex-wrap items-center justify-end gap-2">
    <Button type="button" variant="outline" className="bg-card" onClick={onCancel}>
      Cancel
    </Button>
    <Button type="submit" disabled={isSubmitting}>
      {isSubmitting ? <Loader2 className="animate-spin" /> : <Send />}
      {isSubmitting ? "Submitting…" : submitLabel}
    </Button>
  </div>
);

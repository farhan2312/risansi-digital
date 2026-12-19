"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, CircleCheck, FileSpreadsheet, FlaskConical, Waves, type LucideIcon } from "lucide-react";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

interface ReportFormatChoiceProps {
  heading: string;
  subheading: string;
  observationHref: string;
  viscosityChartHref: string;
  backHref: string;
  backLabel: string;
  /** e.g. "2 of 3 pumps submitted" -- shown on each card when the summary tests several pumps. */
  observationProgress?: string;
  viscosityChartProgress?: string;
}

/** One of the two physical forms, as a large clickable card. */
const FormatCard = ({
  href,
  icon: Icon,
  tint,
  title,
  body,
  cta,
  progress,
}: {
  href: string;
  icon: LucideIcon;
  tint: string;
  title: string;
  body: string;
  cta: string;
  progress?: string;
}) => (
  <Link
    href={href}
    className={cn(
      "group flex flex-col gap-4 rounded-xl border border-border bg-card p-6 transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-md",
      CARD_SHADOW
    )}
  >
    <div className="flex items-start justify-between gap-3">
      <span
        className="flex size-11 shrink-0 items-center justify-center rounded-xl"
        style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-5" />
      </span>
      {progress && (
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
          <CircleCheck className="size-3.5" aria-hidden="true" />
          {progress}
        </span>
      )}
    </div>
    <div className="flex flex-col gap-1.5">
      <h2 className="m-0 text-base font-semibold text-text-h">{title}</h2>
      <p className="m-0 text-sm leading-relaxed text-muted-foreground">{body}</p>
    </div>
    <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
      {cta}
      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </span>
  </Link>
);

const ReportFormatChoice = ({
  heading,
  subheading,
  observationHref,
  viscosityChartHref,
  backHref,
  backLabel,
  observationProgress,
  viscosityChartProgress,
}: ReportFormatChoiceProps) => (
  <div className="tw-reset tw-links flex w-full flex-col gap-5">
    <ScreenHeader
      eyebrow="Fill Test Report"
      eyebrowIcon={FlaskConical}
      title={heading}
      subtitle={subheading}
      actions={
        <Button asChild variant="outline" className="bg-card">
          <Link href={backHref}>
            <ArrowLeft />
            {backLabel}
          </Link>
        </Button>
      }
    />

    <div className="grid gap-4 md:grid-cols-2">
      <FormatCard
        href={observationHref}
        icon={FileSpreadsheet}
        tint="var(--accent)"
        title="Observation Sheet"
        body="The standard production-floor test sheet — V-notch, Barrel, or Flow Meter capacity measurement with live Power, VE% and ME% calculation."
        cta="Fill Observation Sheet"
        progress={observationProgress}
      />
      <FormatCard
        href={viscosityChartHref}
        icon={Waves}
        tint="var(--info)"
        title="Viscosity Correction Chart"
        body="R&D-style report with per-point V-notch baseline and viscosity-corrected (liquid) capacity and efficiency figures, using the K-factor correction."
        cta="Fill Viscosity Correction Chart"
        progress={viscosityChartProgress}
      />
    </div>
  </div>
);

export default ReportFormatChoice;

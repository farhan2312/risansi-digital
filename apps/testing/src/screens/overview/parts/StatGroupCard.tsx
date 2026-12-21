"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import { Card } from "@/components/shadcn/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import { cn } from "@/lib/utils";

export interface StatTile {
  label: string;
  value: ReactNode;
  /** Small muted line under the value. */
  sub?: string;
  /** Omit for a display-only figure. */
  href?: string;
  /** Status emphasis for the value -- always paired with the label, never colour alone. */
  tone?: "critical";
  /** Shown on hover / keyboard focus: what the figure counts, with its breakdown. One line per entry. */
  hint?: string[];
}

interface StatGroupCardProps {
  title: string;
  icon: LucideIcon;
  /** Any CSS colour: the icon chip and the hairline across the top. */
  tint: string;
  tiles: StatTile[];
  className?: string;
}

const Figure = ({ tile }: { tile: StatTile }) => (
  <>
    <span className="flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
      <span className="truncate">{tile.label}</span>
      {tile.href && (
        <ArrowUpRight className="size-3.5 opacity-0 transition-all group-hover/stat:-translate-y-0.5 group-hover/stat:translate-x-0.5 group-hover/stat:opacity-100 group-focus-visible/stat:opacity-100" />
      )}
    </span>
    <span
      className={cn(
        "text-[28px] leading-none font-bold tracking-tight text-text-h tabular-nums",
        tile.tone === "critical" && "text-neg"
      )}
    >
      {tile.value}
    </span>
    {tile.sub && <span className="truncate text-xs text-muted-foreground">{tile.sub}</span>}
  </>
);

/** A KPI card: a small header (icon chip + title) over a pair of figures. Each figure opens its list
 * (through the dashboard's drill-down) and explains itself in a tooltip. */
const StatGroupCard = ({ title, icon: Icon, tint, tiles, className }: StatGroupCardProps) => (
  <Card className={cn("relative gap-0 overflow-hidden py-0 shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]", className)}>
    <span className="absolute inset-x-0 top-0 h-[3px]" style={{ background: `linear-gradient(90deg, ${tint}, transparent 85%)` }} aria-hidden="true" />
    <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-1">
      <h3 className="m-0 text-[13px] font-semibold text-foreground">{title}</h3>
      <span
        className="flex size-8 items-center justify-center rounded-lg"
        style={{ background: `color-mix(in oklab, ${tint} 14%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-4" />
      </span>
    </div>
    <div className={cn("grid divide-x divide-border", tiles.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {tiles.map((tile) => {
        const cls = "group/stat flex min-w-0 flex-col gap-1.5 px-4 pt-2 pb-4 outline-none transition-colors";
        const body = tile.href ? (
          <Link href={tile.href} className={cn(cls, "hover:bg-muted/60 focus-visible:bg-muted/60")}>
            <Figure tile={tile} />
          </Link>
        ) : (
          <div className={cls} tabIndex={tile.hint?.length ? 0 : undefined}>
            <Figure tile={tile} />
          </div>
        );
        if (!tile.hint?.length) return <div key={tile.label}>{body}</div>;
        return (
          <Tooltip key={tile.label} delayDuration={250}>
            <TooltipTrigger asChild>{body}</TooltipTrigger>
            <TooltipContent side="bottom" className="flex max-w-[260px] flex-col gap-1 px-3 py-2 text-left">
              <span className="font-semibold">{tile.hint[0]}</span>
              {tile.hint.slice(1).map((line) => (
                <span key={line} className="opacity-80">
                  {line}
                </span>
              ))}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  </Card>
);

export default StatGroupCard;

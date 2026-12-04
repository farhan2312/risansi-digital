"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChartNoAxesColumn, Table2, type LucideIcon } from "lucide-react";
import "@/components/charts/charts.css"; // .viz-root: the chart palette the cards' charts read
import { Button } from "@/components/shadcn/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";

export interface LegendItem {
  label: string;
  color: string;
  /** Mirrors the mark: "line" for line series, "rect" for bars/segments. */
  shape?: "line" | "rect";
}

interface DashCardProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  /** Any CSS colour for the icon chip. */
  tint?: string;
  legend?: LegendItem[];
  /** The chart's table twin -- the accessible, no-hover way to read every value. */
  table?: { columns: string[]; rows: (string | number)[][] };
  href?: string;
  hrefLabel?: string;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}

/** One dashboard section: a shadcn Card with an icon, title and description, a Chart / Table switch
 * when the section has a table twin, and an optional "view all" link. */
const DashCard = ({
  title,
  description,
  icon: Icon,
  tint = "var(--accent)",
  legend,
  table,
  href,
  hrefLabel = "View all",
  className,
  contentClassName,
  children,
}: DashCardProps) => {
  const [showTable, setShowTable] = useState(false);

  return (
    <Card className={cn("viz-root gap-4 py-5 shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]", className)}>
      <CardHeader className="gap-y-1 px-5">
        <div className="flex min-h-9 min-w-0 items-center gap-3">
          {Icon && (
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg"
              style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
              aria-hidden="true"
            >
              <Icon className="size-[18px]" />
            </span>
          )}
          <CardTitle className="min-w-0 text-[15px] leading-snug text-text-h">{title}</CardTitle>
        </div>
        {(table || href) && (
          <CardAction className="row-span-1 flex min-h-9 items-center gap-1">
            {table && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={() => setShowTable((v) => !v)}
                aria-pressed={showTable}
                aria-label={showTable ? "Show the chart" : "Show the numbers as a table"}
                title={showTable ? "Show the chart" : "Show the numbers as a table"}
              >
                {showTable ? <ChartNoAxesColumn /> : <Table2 />}
              </Button>
            )}
            {href && (
              <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs font-semibold whitespace-nowrap text-accent hover:bg-accent-soft hover:text-accent">
                <Link href={href}>
                  {hrefLabel}
                  <ArrowRight />
                </Link>
              </Button>
            )}
          </CardAction>
        )}
        {description && <CardDescription className={cn("col-span-full text-xs", Icon && "pl-12")}>{description}</CardDescription>}
      </CardHeader>

      <CardContent className={cn("flex-1 px-5", contentClassName)}>
        {legend && legend.length > 1 && !showTable && (
          <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legend">
            {legend.map((item) => (
              <li key={item.label} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  className={item.shape === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-sm"}
                  style={{ background: item.color }}
                />
                {item.label}
              </li>
            ))}
          </ul>
        )}

        {showTable && table ? (
          <div className="max-h-80 overflow-auto rounded-lg border border-border">
            <Table className="text-xs">
              <TableHeader className="sticky top-0 bg-secondary">
                <TableRow className="hover:bg-transparent">
                  {table.columns.map((c) => (
                    <TableHead key={c} className="h-8 px-3 text-xs font-semibold text-muted-foreground">
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.rows.map((row, i) => (
                  <TableRow key={i}>
                    {row.map((cell, j) => (
                      <TableCell key={j} className={cn("px-3 py-1.5", typeof cell === "number" && "tabular-nums")}>
                        {cell}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
};

export default DashCard;

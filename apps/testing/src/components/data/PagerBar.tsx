"use client";

import { useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

interface PagerBarProps {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  /** What one row is, for "1–50 of 312 pumps". */
  noun?: string;
  className?: string;
}

/** The shadcn version of components/ui/Pagination: same numbers (up to 5 around the current page, with
 * first / last shortcuts), as a footer bar under a table card. Renders nothing for a single page. */
const PagerBar = ({ page, totalPages, total, pageSize, onPageChange, noun, className }: PagerBarProps) => {
  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, start + 4);
    for (let p = Math.max(1, end - 4); p <= end; p++) pages.push(p);
    return pages;
  }, [page, totalPages]);

  if (totalPages <= 1) return null;

  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, total);
  const pageButton = (p: number) => (
    <Button
      key={p}
      type="button"
      variant={p === page ? "default" : "ghost"}
      size="icon"
      className={cn("size-8 text-xs tabular-nums", p !== page && "text-muted-foreground")}
      aria-current={p === page ? "page" : undefined}
      onClick={() => onPageChange(p)}
    >
      {p}
    </Button>
  );

  return (
    <nav aria-label="Pages" className={cn("flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3", className)}>
      <span className="text-xs text-muted-foreground tabular-nums">
        {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()} of {total.toLocaleString()}
        {noun ? ` ${noun}` : ""}
      </span>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" disabled={page === 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft />
          Prev
        </Button>
        {pageNumbers[0] > 1 && (
          <>
            {pageButton(1)}
            {pageNumbers[0] > 2 && <span className="px-1 text-xs text-muted-foreground">…</span>}
          </>
        )}
        {pageNumbers.map(pageButton)}
        {pageNumbers.at(-1)! < totalPages && (
          <>
            {pageNumbers.at(-1)! < totalPages - 1 && <span className="px-1 text-xs text-muted-foreground">…</span>}
            {pageButton(totalPages)}
          </>
        )}
        <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>
          Next
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
};

export default PagerBar;

"use client";

import { useEffect, useRef, useState } from "react";
import { Bug, CircleCheck, CircleDot, Clock, Image as ImageIcon, Inbox, Loader2, MessageCircleQuestion, Paperclip, Search, Sparkles, Trash2, TriangleAlert, Wrench, type LucideIcon } from "lucide-react";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { useAuth } from "@/contexts/AuthContext";
import BugReportDetailModal from "@/components/ui/BugReportDetailModal";
import ScreenHeader from "@/components/ui/ScreenHeader";
import NativeSelect from "@/components/ui/NativeSelect";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Skeleton } from "@/components/shadcn/skeleton";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/lib/formUtils";
import { avatarColor, initialsOf } from "@/lib/avatar";
import {
  deleteBugReport,
  listBugReports,
  openBugReportScreenshot,
  setBugReportStatus,
  type BugReportFilters,
} from "@/services/adminService";
import type { BugReport, BugReportStatus } from "@/types/testing";

const PAGE_SIZE = 10;
const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

/** The board's columns, left to right. A card moves between them by drag and drop. */
const COLUMNS: { status: BugReportStatus; title: string; subtitle: string; tint: string; icon: LucideIcon }[] = [
  { status: "Open", title: "Open", subtitle: "Reported, not yet picked up", tint: "var(--info)", icon: CircleDot },
  { status: "Need Clarification", title: "Need Clarification", subtitle: "Waiting on more detail from the reporter", tint: "oklch(0.58 0.2 295)", icon: MessageCircleQuestion },
  { status: "In Progress", title: "In Progress", subtitle: "Being worked on", tint: "var(--warn)", icon: Wrench },
  { status: "Resolved", title: "Resolved", subtitle: "Fixed & closed", tint: "var(--pos)", icon: CircleCheck },
];

const SEVERITY_CLASS: Record<string, string> = {
  Low: "bg-secondary text-muted-foreground",
  Medium: "bg-warn-soft text-warn",
  High: "bg-neg-soft text-neg-strong",
  Critical: "bg-neg text-white",
};

interface ColumnState {
  cards: BugReport[];
  page: number;
  total: number;
  isLoading: boolean;
  isLoadingMore: boolean;
}

const emptyColumn = (): ColumnState => ({ cards: [], page: 0, total: 0, isLoading: true, isLoadingMore: false });
const emptyColumns = (): Record<BugReportStatus, ColumnState> => ({
  Open: emptyColumn(),
  "Need Clarification": emptyColumn(),
  "In Progress": emptyColumn(),
  Resolved: emptyColumn(),
});

interface DraggedCard {
  id: string;
  from: BugReportStatus;
}

interface BugCardProps {
  report: BugReport;
  isDragging: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDelete: () => void;
  onOpen: () => void;
}

const BugCard = ({ report: r, isDragging, onDragStart, onDragEnd, onDelete, onOpen }: BugCardProps) => {
  const reporterName = r.reported_by_name ?? "Unknown";
  // 360° View: open and read, no moving between columns, no Delete.
  const { isView360 } = useAuth();
  const isBug = r.type === "bug";
  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(
        "group cursor-pointer rounded-lg border border-border bg-card p-3 text-left shadow-[0_1px_2px_rgba(10,22,40,0.06)] transition outline-none hover:border-border-strong hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50",
        !isView360 && "active:cursor-grabbing",
        !r.is_read && "border-l-[3px] border-l-accent",
        isDragging && "rotate-1 opacity-50"
      )}
      draggable={!isView360}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", r.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase", SEVERITY_CLASS[r.severity] ?? SEVERITY_CLASS.Low)}>{r.severity}</span>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold",
            isBug ? "bg-neg-soft/70 text-neg-strong" : "bg-info-soft text-info"
          )}
        >
          {isBug ? <Bug className="size-3" aria-hidden="true" /> : <Sparkles className="size-3" aria-hidden="true" />}
          {isBug ? "Bug" : "Feature"}
        </span>
        {r.page && (
          <span className="max-w-[140px] truncate rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground" title={r.page}>
            {r.page}
          </span>
        )}
        {r.has_screenshot && <Paperclip className="ml-auto size-3.5 text-muted-foreground" aria-label="Has a screenshot" />}
      </div>

      <div className="mt-2 flex items-start gap-1.5 text-sm leading-snug font-semibold text-text-h">
        {!r.is_read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
        <span className="line-clamp-2">{r.title}</span>
      </div>
      {r.description && <p className="m-0 mt-1 line-clamp-2 text-xs text-muted-foreground">{r.description}</p>}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
            style={{ background: avatarColor(reporterName) }}
            aria-hidden="true"
          >
            {initialsOf(reporterName)}
          </span>
          <span className="truncate text-xs font-medium text-foreground">{reporterName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {r.has_screenshot && (
            <button
              type="button"
              title="View screenshot"
              aria-label="View screenshot"
              className="flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-accent-soft hover:text-accent"
              onClick={(e) => {
                e.stopPropagation();
                openBugReportScreenshot(r.id);
              }}
            >
              <ImageIcon className="size-3.5" />
            </button>
          )}
          {!isView360 && (
            <button
              type="button"
              title="Delete"
              aria-label={`Delete ${r.title}`}
              className="flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:bg-neg-soft hover:text-neg-strong focus-visible:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
          <span className="flex items-center gap-1 text-[11px] text-text-faint">
            <Clock className="size-3" aria-hidden="true" />
            {timeAgo(r.created_at)}
          </span>
        </div>
      </div>
    </div>
  );
};

interface KanbanColumnProps {
  title: string;
  subtitle: string;
  tint: string;
  icon: LucideIcon;
  column: ColumnState;
  draggingId: string | null;
  isDragOver: boolean;
  onLoadMore: () => void;
  onDragStartCard: (id: string) => void;
  onDragEndCard: () => void;
  onDragOverColumn: () => void;
  onDragLeaveColumn: () => void;
  onDropColumn: () => void;
  onDeleteCard: (report: BugReport) => void;
  onOpenCard: (report: BugReport) => void;
}

const KanbanColumn = ({
  title,
  subtitle,
  tint,
  icon: Icon,
  column,
  draggingId,
  isDragOver,
  onLoadMore,
  onDragStartCard,
  onDragEndCard,
  onDragOverColumn,
  onDragLeaveColumn,
  onDropColumn,
  onDeleteCard,
  onOpenCard,
}: KanbanColumnProps) => {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = bodyRef.current;
    if (!sentinel || !root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) onLoadMoreRef.current();
      },
      { root, rootMargin: "80px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-secondary/50 transition-[box-shadow,background-color]",
        isDragOver && "bg-accent-soft/40 ring-2 ring-accent/50"
      )}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOverColumn();
      }}
      onDragLeave={onDragLeaveColumn}
      onDrop={(e) => {
        e.preventDefault();
        onDropColumn();
      }}
    >
      <div className="h-1 w-full" style={{ background: tint }} aria-hidden="true" />
      <div className="flex items-start justify-between gap-2 px-3.5 pt-3 pb-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className="mt-px flex size-7 shrink-0 items-center justify-center rounded-lg"
            style={{ background: `color-mix(in oklab, ${tint} 15%, transparent)`, color: tint }}
            aria-hidden="true"
          >
            <Icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="m-0 text-sm font-semibold text-text-h">{title}</h2>
            <p className="m-0 text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <span className="rounded-full bg-card px-2 py-0.5 text-xs font-bold text-text-h tabular-nums shadow-xs">{column.isLoading ? "–" : column.total}</span>
      </div>
      <div className="flex max-h-[calc(100vh-330px)] min-h-[240px] flex-col gap-2 overflow-y-auto px-2.5 pb-3" ref={bodyRef}>
        {column.isLoading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ))
        ) : column.cards.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-8 text-center">
            <Inbox className="size-5 text-text-faint" aria-hidden="true" />
            <p className="m-0 text-xs text-muted-foreground">Nothing here</p>
          </div>
        ) : (
          <>
            {column.cards.map((r) => (
              <BugCard
                key={r.id}
                report={r}
                isDragging={draggingId === r.id}
                onDragStart={() => onDragStartCard(r.id)}
                onDragEnd={onDragEndCard}
                onDelete={() => onDeleteCard(r)}
                onOpen={() => onOpenCard(r)}
              />
            ))}
            {column.cards.length < column.total && <div ref={sentinelRef} className="h-px" />}
            {column.isLoadingMore && (
              <p className="m-0 flex items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Loading more…
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
};

const StatTile = ({ label, value, sub, icon: Icon, tint }: { label: string; value: number | string; sub?: string; icon: LucideIcon; tint: string }) => (
  <Card className={cn("flex-row items-center gap-3 p-4", CARD_SHADOW)}>
    <span
      className="flex size-10 shrink-0 items-center justify-center rounded-lg"
      style={{ background: `color-mix(in oklab, ${tint} 14%, transparent)`, color: tint }}
      aria-hidden="true"
    >
      <Icon className="size-5" />
    </span>
    <div className="min-w-0">
      <div className="text-2xl leading-tight font-bold text-text-h tabular-nums">{value}</div>
      <div className="text-xs font-medium text-foreground">{label}</div>
      {sub && <div className="truncate text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  </Card>
);

const AdminBugReportsPage = () => {
  const [columns, setColumns] = useState<Record<BugReportStatus, ColumnState>>(emptyColumns);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<BugReport | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [draggedCard, setDraggedCard] = useState<DraggedCard | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<BugReportStatus | null>(null);
  const [viewingReport, setViewingReport] = useState<BugReport | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"" | "bug" | "feature">("");
  const [severityFilter, setSeverityFilter] = useState<"" | "Low" | "Medium" | "High" | "Critical">("");

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filters: BugReportFilters = {
    search: search || undefined,
    type: typeFilter || undefined,
    severity: severityFilter || undefined,
  };
  const filtersKey = JSON.stringify(filters);

  // Whenever the search/type/severity filter changes, every column starts
  // over at page 1 against the new filtered set -- an in-flight load for
  // the old filter (loadMore or the initial load) is ignored if it lands
  // after a newer filter has already taken over.
  useEffect(() => {
    let cancelled = false;
    setColumns(emptyColumns());
    for (const { status } of COLUMNS) {
      listBugReports(status, 1, PAGE_SIZE, filters)
        .then((result) => {
          if (cancelled) return;
          setColumns((prev) => ({
            ...prev,
            [status]: { cards: result.entries, page: 1, total: result.total, isLoading: false, isLoadingMore: false },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setError("Could not load bug reports.");
          setColumns((prev) => ({ ...prev, [status]: { ...prev[status], isLoading: false } }));
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey]);

  const loadMore = async (status: BugReportStatus) => {
    const col = columns[status];
    if (col.isLoading || col.isLoadingMore || col.cards.length >= col.total) return;
    const nextPage = col.page + 1;
    setColumns((prev) => ({ ...prev, [status]: { ...prev[status], isLoadingMore: true } }));
    try {
      const result = await listBugReports(status, nextPage, PAGE_SIZE, filters);
      setColumns((prev) => ({
        ...prev,
        [status]: {
          cards: [...prev[status].cards, ...result.entries],
          page: nextPage,
          total: result.total,
          isLoading: false,
          isLoadingMore: false,
        },
      }));
    } catch {
      setError("Could not load more bug reports.");
      setColumns((prev) => ({ ...prev, [status]: { ...prev[status], isLoadingMore: false } }));
    }
  };

  const handleDrop = async (targetStatus: BugReportStatus) => {
    setDragOverStatus(null);
    const dragged = draggedCard;
    setDraggedCard(null);
    if (!dragged || dragged.from === targetStatus) return;

    const { id, from } = dragged;
    const card = columns[from].cards.find((c) => c.id === id);
    if (!card) return;

    setColumns((prev) => ({
      ...prev,
      [from]: {
        ...prev[from],
        cards: prev[from].cards.filter((c) => c.id !== id),
        total: Math.max(0, prev[from].total - 1),
      },
      [targetStatus]: {
        ...prev[targetStatus],
        cards: [{ ...card, status: targetStatus }, ...prev[targetStatus].cards],
        total: prev[targetStatus].total + 1,
      },
    }));

    try {
      await setBugReportStatus(id, targetStatus);
    } catch {
      setError("Could not update status. Please try again.");
      setColumns((prev) => ({
        ...prev,
        [from]: { ...prev[from], cards: [card, ...prev[from].cards], total: prev[from].total + 1 },
        [targetStatus]: {
          ...prev[targetStatus],
          cards: prev[targetStatus].cards.filter((c) => c.id !== id),
          total: Math.max(0, prev[targetStatus].total - 1),
        },
      }));
    }
  };

  // The modal's own fetch is what actually marks the report read
  // server-side -- this just reflects that back into the card so its
  // unread dot disappears without waiting on a full column reload.
  const handleReportRead = (updated: BugReport) => {
    setColumns((prev) =>
      prev[updated.status]
        ? {
            ...prev,
            [updated.status]: {
              ...prev[updated.status],
              cards: prev[updated.status].cards.map((c) => (c.id === updated.id ? updated : c)),
            },
          }
        : prev
    );
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await deleteBugReport(pendingDelete.id);
      setColumns((prev) => ({
        ...prev,
        [pendingDelete.status]: {
          ...prev[pendingDelete.status],
          cards: prev[pendingDelete.status].cards.filter((c) => c.id !== pendingDelete.id),
          total: Math.max(0, prev[pendingDelete.status].total - 1),
        },
      }));
      setPendingDelete(null);
    } catch {
      setError("Could not delete this report. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  const anyLoading = COLUMNS.some(({ status }) => columns[status].isLoading);
  const totalCount = COLUMNS.reduce((sum, { status }) => sum + columns[status].total, 0);
  const hasFilters = !!(searchInput || typeFilter || severityFilter);

  return (
    <div className="tw-reset flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Admin"
        eyebrowIcon={Bug}
        title="Bug Tracker"
        subtitle="Reports filed from the “Report a Bug” widget. Drag a card across the columns as you work on it and close it."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Total reports" value={anyLoading ? "–" : totalCount} icon={Bug} tint="var(--accent)" />
        {COLUMNS.map((c) => (
          <StatTile key={c.status} label={c.title} value={anyLoading ? "–" : columns[c.status].total} sub={c.subtitle} icon={c.icon} tint={c.tint} />
        ))}
      </div>

      <Card className={cn("flex-row flex-wrap items-center gap-2 px-4 py-3", CARD_SHADOW)}>
        <span className="mr-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Filter</span>
        <NativeSelect value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)} aria-label="Type" wrapperClassName="w-36">
          <option value="">All types</option>
          <option value="bug">Bug</option>
          <option value="feature">Feature</option>
        </NativeSelect>
        <NativeSelect value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)} aria-label="Severity" wrapperClassName="w-36">
          <option value="">All severities</option>
          <option value="Low">Low</option>
          <option value="Medium">Medium</option>
          <option value="High">High</option>
          <option value="Critical">Critical</option>
        </NativeSelect>
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search title / reporter…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search bug reports"
            className="h-9 bg-card pl-9"
          />
        </div>
        {hasFilters && (
          <button
            type="button"
            className="cursor-pointer rounded-md border-0 bg-transparent px-2 py-1 text-xs font-semibold text-accent hover:bg-accent-soft"
            onClick={() => {
              setSearchInput("");
              setTypeFilter("");
              setSeverityFilter("");
            }}
          >
            Clear filters
          </button>
        )}
      </Card>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-neg/30 bg-neg-soft px-4 py-3 text-sm font-medium text-neg-strong" role="alert">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-4">
        {COLUMNS.map(({ status, title, subtitle, tint, icon }) => (
          <KanbanColumn
            key={status}
            title={title}
            subtitle={subtitle}
            tint={tint}
            icon={icon}
            column={columns[status]}
            draggingId={draggedCard?.id ?? null}
            isDragOver={dragOverStatus === status}
            onLoadMore={() => loadMore(status)}
            onDragStartCard={(id) => setDraggedCard({ id, from: status })}
            onDragEndCard={() => {
              setDraggedCard(null);
              setDragOverStatus(null);
            }}
            onDragOverColumn={() => setDragOverStatus(status)}
            onDragLeaveColumn={() => setDragOverStatus((s) => (s === status ? null : s))}
            onDropColumn={() => handleDrop(status)}
            onDeleteCard={setPendingDelete}
            onOpenCard={setViewingReport}
          />
        ))}
      </div>

      {viewingReport && (
        <BugReportDetailModal
          reportId={viewingReport.id}
          onClose={() => setViewingReport(null)}
          onRead={handleReportRead}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete bug report?"
          message={`This permanently deletes "${pendingDelete.title}". This can't be undone.`}
          confirmLabel="Delete"
          danger
          isConfirming={isDeleting}
          onConfirm={handleDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
};

export default AdminBugReportsPage;

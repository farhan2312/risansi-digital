"use client";

import { useRef, useState, type ReactNode } from "react";
import { FileImage, FileText, Loader2, Trash2, UploadCloud, X, type LucideIcon } from "lucide-react";
import { ATTACHMENT_ACCEPT, screenAttachments } from "@/components/ui/AttachmentsField";
import { MAX_ATTACHMENT_LABEL } from "@/lib/attachmentLimits";
import { Button } from "@/components/shadcn/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";
import { formatFileSize } from "@/lib/formUtils";
import { cn } from "@/lib/utils";
import type { RequisitionAttachment } from "@/types/testing";

/** A number with its unit picked beside it: the input and the select read as one control. */
export const GROUP_INPUT = "rounded-r-none focus-visible:z-[1]";
export const GROUP_SELECT = "-ml-px rounded-l-none bg-muted/50 focus-visible:z-[1]";

export const TEXTAREA =
  "min-h-[84px] w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

/** Placeholder cards while the form's lists load. */
export const FormSkeleton = ({ cards = 2 }: { cards?: number }) => (
  <div className="flex w-full flex-col gap-5" aria-hidden="true">
    {Array.from({ length: cards }).map((_, i) => (
      <Card key={i} className="gap-4 p-5">
        <Skeleton className="h-5 w-48" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }).map((_, j) => (
            <Skeleton key={j} className="h-14" />
          ))}
        </div>
      </Card>
    ))}
  </div>
);

/** One part of the form: a card with an icon, a title and a line of help, over a grid of fields. */
export const FormSection = ({
  icon: Icon,
  title,
  description,
  tint = "var(--accent)",
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  tint?: string;
  children: ReactNode;
  className?: string;
}) => (
  <Card className="gap-5 py-5 shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]">
    <CardHeader className="flex items-center gap-3 px-5">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg"
        style={{ background: `color-mix(in oklab, ${tint} 13%, transparent)`, color: tint }}
        aria-hidden="true"
      >
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <CardTitle className="text-[15px] text-text-h">{title}</CardTitle>
        {description && <CardDescription className="mt-1 text-xs">{description}</CardDescription>}
      </div>
    </CardHeader>
    <CardContent className={cn("grid gap-x-5 gap-y-4 px-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4", className)}>{children}</CardContent>
  </Card>
);

/** A label over its control, with an optional hint line and the field's validation message. */
export const Field = ({
  label,
  htmlFor,
  required,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) => (
  <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
    <label htmlFor={htmlFor} className="text-[13px] font-medium text-foreground">
      {label}
      {required && (
        <span className="ml-0.5 text-neg" aria-hidden="true">
          *
        </span>
      )}
    </label>
    {children}
    {error ? (
      <span role="alert" className="text-xs font-medium text-neg">
        {error}
      </span>
    ) : (
      hint && <span className="text-xs text-muted-foreground">{hint}</span>
    )}
  </div>
);

/** "= 3.2 KG/CM2": a converted value shown under a field. */
export const ConversionChip = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex w-fit items-center rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">{children}</span>
);

/** Drag-and-drop (or click) file picker for a requisition that doesn't exist yet: the files wait here
 * and are uploaded once the requisition is created. Same rules as AttachmentsField. */
export const AttachmentDropzone = ({
  files,
  onChange,
  pendingNote = "uploads when you submit",
}: {
  files: File[];
  onChange: (files: File[]) => void;
  /** Shown beside each waiting file's size. */
  pendingNote?: string;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pickError, setPickError] = useState("");

  const add = (picked: File[]) => {
    const { accepted, rejected } = screenAttachments(picked);
    if (accepted.length) onChange([...files, ...accepted]);
    setPickError(rejected.length ? `Skipped: ${rejected.join(", ")}` : "");
  };

  return (
    <div className="col-span-full flex flex-col gap-3">
      <input
        ref={inputRef}
        id="attachments"
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="sr-only"
        onChange={(e) => {
          add(Array.from(e.target.files ?? []));
          e.target.value = ""; // lets the same filename be re-picked later
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          add(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "flex w-full cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-7 text-center transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          dragging ? "border-accent bg-accent-soft" : "border-border-strong bg-muted/30 hover:border-accent hover:bg-accent-soft/50"
        )}
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-card text-accent shadow-sm" aria-hidden="true">
          <UploadCloud className="size-5" />
        </span>
        <span className="text-sm font-medium text-foreground">
          <span className="text-accent">Click to choose</span> or drag files here
        </span>
        <span className="text-xs text-muted-foreground">PDF or image · up to {MAX_ATTACHMENT_LABEL} each</span>
      </button>
      {pickError && (
        <span role="alert" className="text-xs font-medium text-neg">
          {pickError}
        </span>
      )}

      {files.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {files.map((f, i) => {
            const Icon = f.type.startsWith("image/") ? FileImage : FileText;
            return (
              <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent" aria-hidden="true">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{f.name}</div>
                  <div className="text-[11px] text-muted-foreground">{formatFileSize(f.size)} · {pendingNote}</div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground hover:bg-neg-soft hover:text-neg"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => onChange(files.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

/** Files already attached to a saved requisition (Edit Requisition): open one, or remove it. */
export const ExistingAttachmentList = ({
  attachments,
  onView,
  onRemove,
  removingId,
}: {
  attachments: RequisitionAttachment[];
  onView: (attachment: RequisitionAttachment) => void;
  onRemove: (attachment: RequisitionAttachment) => void;
  removingId?: string | null;
}) => (
  <ul className="col-span-full m-0 flex list-none flex-col gap-2 p-0">
    {attachments.map((a) => {
      const Icon = a.mime_type?.startsWith("image/") ? FileImage : FileText;
      const removing = removingId === a.id;
      return (
        <li key={a.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent" aria-hidden="true">
            <Icon className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onView(a)}
              className="block max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left text-sm font-medium text-accent hover:underline"
            >
              {a.file_name}
            </button>
            <div className="text-[11px] text-muted-foreground">
              {formatFileSize(a.file_size)}
              {a.uploaded_by_name && ` · added by ${a.uploaded_by_name}`}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground hover:bg-neg-soft hover:text-neg"
            aria-label={`Remove ${a.file_name}`}
            disabled={removing}
            onClick={() => onRemove(a)}
          >
            {removing ? <Loader2 className="animate-spin" /> : <Trash2 />}
          </Button>
        </li>
      );
    })}
  </ul>
);

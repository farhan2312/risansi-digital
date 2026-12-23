import Link from "next/link";
import { FlaskConical } from "lucide-react";

/**
 * A department page's Test SOs switch (lib/test-orders), for Admin and 360°
 * View: on, the queue lists the test orders only and a 360° View account
 * works them as Admin does — every department's part, to learn it; off, the
 * real SOs as before. The page's filters stay; the page number does not.
 */
export function TestSosSwitch({ on, params }: { on: boolean; params: Record<string, string | undefined> }) {
  const q = new URLSearchParams(
    Object.entries(params).filter(
      (e): e is [string, string] => !!e[1] && !["page", "edit", "thread", "focus", "test"].includes(e[0])
    )
  );
  if (!on) q.set("test", "1");
  const href = q.size ? `?${q.toString()}` : "?";
  return (
    <div
      className={`mb-3 flex w-fit max-w-full flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-sm ${
        on
          ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100"
          : "border-input-border bg-surface text-muted"
      }`}
    >
      <FlaskConical className={`h-4 w-4 shrink-0 ${on ? "text-rose-600 dark:text-rose-300" : ""}`} />
      <span className="min-w-0">
        {on
          ? "Test SOs: only test orders are listed. Work them as this department does; no one is told."
          : "Test orders are not in this queue."}
      </span>
      <Link
        href={href}
        className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold ${
          on
            ? "bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-100 dark:bg-transparent dark:text-rose-200 dark:ring-rose-500/50 dark:hover:bg-rose-500/20"
            : "bg-rose-600 text-white hover:bg-rose-700"
        }`}
      >
        {on ? "Back to real SOs" : "Show test SOs"}
      </Link>
    </div>
  );
}

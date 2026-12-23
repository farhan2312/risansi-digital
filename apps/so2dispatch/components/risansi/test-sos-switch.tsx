"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Loader2 } from "lucide-react";
import { TEST_SOS_COOKIE } from "@/lib/test-orders-shared";

/**
 * A department page's Test SOs switch (lib/test-orders), for Admin and 360°
 * View: on, the queues list the test orders only and a 360° View account
 * works them as Admin does — every department's part, to learn it; off, the
 * real SOs as before. It stays as set (a cookie) across refreshes and every
 * department page until switched back.
 */
export function TestSosSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const flip = () => {
    document.cookie = on
      ? `${TEST_SOS_COOKIE}=; path=/; max-age=0; samesite=lax`
      : `${TEST_SOS_COOKIE}=1; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
    startTransition(() => router.refresh());
  };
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
          ? "Test SOs: only test orders are listed, on every department page until you switch back. Work them as the department does; no one is told."
          : "Test orders are not in this queue."}
      </span>
      <button
        type="button"
        onClick={flip}
        disabled={pending}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold disabled:opacity-60 ${
          on
            ? "bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-100 dark:bg-transparent dark:text-rose-200 dark:ring-rose-500/50 dark:hover:bg-rose-500/20"
            : "bg-rose-600 text-white hover:bg-rose-700"
        }`}
      >
        {pending && <Loader2 className="h-3 w-3 animate-spin" />}
        {on ? "Back to real SOs" : "Show test SOs"}
      </button>
    </div>
  );
}

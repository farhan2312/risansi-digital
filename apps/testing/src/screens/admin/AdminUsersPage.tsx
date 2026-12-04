"use client";

/**
 * Accounts are managed at Risansi Digital.
 *
 * Phase 4b. This screen created people, changed their roles, reset passwords
 * and deactivated accounts. All four now happen once, at the hub, instead of
 * separately in each of three portals.
 *
 * The screen is kept and pointed rather than deleted, and the nav entry stays.
 * Somebody looking for user management will look where it used to be, and a
 * page that tells them where it went is worth more than a missing menu item
 * they assume is a permissions problem.
 */

import { ArrowUpRight, Info, KeyRound, ShieldCheck, UserCog, UserPlus, UserX, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import ScreenHeader from "@/components/ui/ScreenHeader";
import { Button } from "@/components/shadcn/button";

const HUB = "https://digital.risansi.com/requests/people";

const CARD_SHADOW = "shadow-[0_1px_2px_rgba(10,22,40,0.04),0_8px_24px_-18px_rgba(10,22,40,0.25)]";

const MOVED: { icon: LucideIcon; title: string; body: string; tint: string }[] = [
  { icon: UserPlus, title: "Add people", body: "Create an account once and grant it access to this portal.", tint: "var(--accent)" },
  { icon: UserCog, title: "Change roles", body: "Decide what somebody can do here, from the same role list.", tint: "var(--info)" },
  { icon: KeyRound, title: "Reset passwords", body: "One password for every portal, reset in one place.", tint: "var(--warn)" },
  { icon: UserX, title: "Switch accounts off", body: "Deactivate somebody everywhere at once.", tint: "var(--neg)" },
];

export default function AdminUsersPage() {
  return (
    <div className="tw-reset tw-links flex w-full flex-col gap-5">
      <ScreenHeader
        eyebrow="Admin"
        eyebrowIcon={ShieldCheck}
        title="Users & Access"
        subtitle="Accounts for every Risansi portal are now managed in one place."
        actions={
          <Button asChild>
            <a href={HUB} target="_blank" rel="noopener">
              Manage people
              <ArrowUpRight />
            </a>
          </Button>
        }
      />

      <section className={`overflow-hidden rounded-xl border border-border bg-card ${CARD_SHADOW}`}>
        <div className="flex flex-col gap-5 p-6 md:flex-row md:items-center md:justify-between md:p-8">
          <div className="flex min-w-0 items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent" aria-hidden="true">
              <Users className="size-6" />
            </span>
            <div className="min-w-0">
              <h2 className="m-0 text-lg font-bold text-text-h">Accounts moved to Risansi Digital</h2>
              <p className="m-0 mt-1.5 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                Creating somebody, changing what they can do here, resetting a password and switching an account off are all
                done there now — and they reach every portal at once instead of just this one.
              </p>
            </div>
          </div>
          <Button asChild size="lg" className="shrink-0">
            <a href={HUB} target="_blank" rel="noopener">
              Manage people at Risansi Digital
              <ArrowUpRight />
            </a>
          </Button>
        </div>

        <div className="grid border-t border-border sm:grid-cols-2 xl:grid-cols-4">
          {MOVED.map(({ icon: Icon, title, body, tint }, i) => (
            <div
              key={title}
              className={`flex items-start gap-3 border-border px-6 py-5 ${i > 0 ? "border-t sm:border-t-0" : ""} ${i % 2 === 1 ? "sm:border-l" : ""} ${i >= 2 ? "sm:border-t xl:border-t-0" : ""} ${i > 0 ? "xl:border-l" : ""}`}
            >
              <span
                className="flex size-9 shrink-0 items-center justify-center rounded-lg"
                style={{ background: `color-mix(in oklab, ${tint} 14%, transparent)`, color: tint }}
                aria-hidden="true"
              >
                <Icon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="m-0 text-sm font-semibold text-text-h">{title}</p>
                <p className="m-0 mt-0.5 text-[13px] leading-snug text-muted-foreground">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`flex items-start gap-3 rounded-xl border border-border bg-card px-5 py-4 ${CARD_SHADOW}`}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-pos-soft text-pos-strong" aria-hidden="true">
            <ShieldCheck className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="m-0 text-sm font-semibold text-text-h">Roles stay this portal&rsquo;s own</p>
            <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
              They are chosen when access is granted, from the same list you used here.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-xl border border-info/30 bg-info-soft px-5 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-card text-info" aria-hidden="true">
            <Info className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="m-0 text-sm font-semibold text-text-h">You need approver access there</p>
            <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
              If you had it here and not there, ask an approver to add you — it is one row on their People tab.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

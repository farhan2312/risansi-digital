"use client";

import PageHeader from "../../components/ui/PageHeader";
import BoiTableTab from "./BoiTableTab";

// Shaft Dia Master — shaft dia per pump model, on its own sidebar page (user,
// 2026-12-11; it was the BOI Master's "Shaft Dia" tab). Same table and API as
// before (boi_shaft_dia, /api/boi-master/table/shaft-dia); the DRP probe and
// the mechanical seal are sized from it.

export default function ShaftDiaPage() {
  return (
    <div className="min-h-full bg-background">
      <div className="flex w-full flex-col gap-4 px-4 pt-4 pb-10 sm:px-6 min-[1101px]:px-0">
        <PageHeader icon={<DatabaseIcon />} title="Shaft Dia Master" subtitle="Shaft dia of every pump model" />
        <BoiTableTab
          tab="shaft"
          intro="Shaft dia of every pump model. Used to size the DRP probe; a model with a blank shaft dia gets no DRP suggestion."
        />
      </div>
    </div>
  );
}

const DatabaseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
    <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
  </svg>
);

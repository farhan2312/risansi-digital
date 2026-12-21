/**
 * Which data the Dashboard (and the lists it opens) counts.
 *
 *   portal  everything filed through this portal: every requisition, and every
 *           report except the old imported ones
 *   legacy  only the old reports imported from Excel/PDF files (prepared by
 *           "Legacy Import"); those never had a requisition, so no requisitions
 *   all     both -- the default
 *
 * Same split the Report Compilation page's Historical / Portal tiles use
 * (lib/reportVerdict.ts isHistoricalReport).
 */

export const DATA_SOURCES = ["portal", "legacy", "all"] as const;
export type DataSource = (typeof DATA_SOURCES)[number];

export const DATA_SOURCE_LABELS: Record<DataSource, string> = {
  portal: "Portal data",
  legacy: "Legacy data",
  all: "All data",
};

/** prepared_by stamped on every report the legacy import script created. */
export const LEGACY_IMPORT_PREPARED_BY = "Legacy Import";

/** A ?source= value, defaulting to "all" for anything else. */
export const parseDataSource = (value: unknown): DataSource => (value === "portal" || value === "legacy" ? value : "all");

/** Is this report part of the chosen data? */
export const reportInDataSource = (preparedBy: string | null | undefined, source: DataSource): boolean =>
  source === "all" || (preparedBy === LEGACY_IMPORT_PREPARED_BY ? source === "legacy" : source === "portal");

/** Requisitions only exist for portal data. */
export const requisitionsInDataSource = (source: DataSource): boolean => source !== "legacy";

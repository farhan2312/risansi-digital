import apiClient from "./apiClient";

export type GearboxTableKey = "pbl" | "ptl" | "top-gear";

// Mirrors a pbl_gearbox/ptl_gearbox/top_gear_gearbox row (Drizzle camelCase;
// pg NUMERIC columns come back as strings). power_rating_raw is intentionally
// omitted here — the admin UI ignores that column entirely (per spec); the
// server derives/keeps it in sync from power_rating_kw.
export interface GearboxMasterRow {
  id: string;
  powerRatingKw: string | null;
  outputRpm: string;
  model: string;
  gearBoxType: string | null;
  serviceFactor: string | null;
  ratePerNos: string | null;
  /** The rate's price-list effective date, "YYYY-MM-DD" (null = on record before 2026-12-11). */
  effectiveDate: string | null;
}

export type GearboxMasterPatch = Partial<Omit<GearboxMasterRow, "id">>;

export type GearboxMasterInsert = Partial<Omit<GearboxMasterRow, "id">> & {
  model: string;
  outputRpm: string;
};

export const listGearboxRows = async (
  table: GearboxTableKey
): Promise<GearboxMasterRow[]> => {
  const { data } = await apiClient.get<GearboxMasterRow[]>(`/gearbox-master/${table}`);
  return data;
};

export const createGearboxRow = async (
  table: GearboxTableKey,
  values: GearboxMasterInsert
): Promise<GearboxMasterRow> => {
  const { data } = await apiClient.post<GearboxMasterRow>(`/gearbox-master/${table}`, values);
  return data;
};

export const updateGearboxRow = async (
  table: GearboxTableKey,
  id: string,
  patch: GearboxMasterPatch
): Promise<GearboxMasterRow> => {
  const { data } = await apiClient.patch<GearboxMasterRow>(
    `/gearbox-master/${table}/${id}`,
    patch
  );
  return data;
};

export const deleteGearboxRow = async (
  table: GearboxTableKey,
  id: string
): Promise<void> => {
  await apiClient.delete(`/gearbox-master/${table}/${id}`);
};

/** One price list of a gearbox row (gearbox_price_history), oldest first. */
export interface GearboxPriceHistoryRow {
  id: string;
  ratePerNos: string | null;
  /** "YYYY-MM-DD", or null for the rate on record before price lists were dated. */
  effectiveDate: string | null;
  /** initial | price-update | edit | new-gearbox */
  source: string | null;
  createdAt: string | null;
}

export const getGearboxPriceHistory = async (
  table: GearboxTableKey,
  id: string
): Promise<GearboxPriceHistoryRow[]> => {
  const { data } = await apiClient.get<GearboxPriceHistoryRow[]>(`/gearbox-master/${table}/${id}/history`);
  return data;
};

/** New rates for many gearbox rows at once (one item per row). The old rates
 * stay in the history. */
export const saveGearboxPriceUpdate = async (
  effectiveDate: string,
  items: { table: GearboxTableKey; id: string; ratePerNos: string }[]
): Promise<{ updated: number }> => {
  const { data } = await apiClient.post<{ updated: number }>("/gearbox-master/price-update", {
    effectiveDate,
    items,
  });
  return data;
};

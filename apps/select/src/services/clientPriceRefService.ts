import apiClient from "./apiClient";

export interface ClientPriceRef {
  id: string;
  clientCode: string | null;
  clientName: string | null;
  fileName: string;
  /** SharePoint link — opened in a new tab, never modified. */
  url: string;
  fileDate: string | null;
}

/** Adds a SharePoint price reference link to a client (user, 2026-12-23). */
export const addClientPriceRef = async (input: {
  kind: "pump" | "spare";
  clientCode: string;
  clientName: string | null;
  url: string;
  fileName: string;
  fileDate?: string;
}): Promise<ClientPriceRef> => {
  const { data } = await apiClient.post<ClientPriceRef>("/client-price-refs", input);
  return data;
};

/** Reference files for a sales client (by code) and/or matching file-name words. */
export const listClientPriceRefs = async (
  query: { clientCode?: string; q?: string },
  signal?: AbortSignal,
  /** "spare": the client spare price reference files. */
  kind: "pump" | "spare" = "pump",
): Promise<ClientPriceRef[]> => {
  const params = { ...Object.fromEntries(Object.entries(query).filter(([, v]) => v && v.trim())), ...(kind === "spare" ? { kind } : {}) };
  const { data } = await apiClient.get<ClientPriceRef[]>("/client-price-refs", { params, signal });
  return data;
};

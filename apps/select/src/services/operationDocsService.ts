import apiClient from "./apiClient";
import type { OperationDocsList, OperationDocsQuery, SavedDocs } from "../lib/saved-docs";

/** A page of the enquiries sent to operation, pump or spare, searched and filtered on the
 *  server; mine = the ones the caller created. A filter's picks repeat its key. */
export const listOperationDocs = async (type: "pump" | "spare", mine: boolean, query: OperationDocsQuery, signal?: AbortSignal): Promise<OperationDocsList> => {
  const params = new URLSearchParams({ type, page: String(query.page) });
  if (mine) params.set("mine", "1");
  if (query.q?.trim()) params.set("q", query.q.trim());
  for (const key of ["subtype", "rep", "zone", "market", "reviewer", "sender", "format"] as const) for (const v of query[key] ?? []) params.append(key, v);
  if (query.mailed && query.mailed !== "all") params.set("mailed", query.mailed);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  const { data } = await apiClient.get<OperationDocsList>(`/operation-docs?${params.toString()}`, { signal });
  return data;
};
/** Operation confirms this version was mailed to the client. */
export const markOperationDocMailed = async (projectId: string): Promise<{ mailedAt: string }> => {
  const { data } = await apiClient.post<{ mailedAt: string }>(`/operation-docs/${projectId}/mailed`);
  return data;
};

/** One enquiry version's saved documents. */
export const getOperationDocs = async (projectId: string): Promise<SavedDocs> => {
  const { data } = await apiClient.get<SavedDocs>(`/operation-docs/${projectId}`);
  return data;
};

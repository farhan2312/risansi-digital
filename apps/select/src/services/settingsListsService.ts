import apiClient from "./apiClient";
import type { SettingsRow } from "../lib/settings-lists";

// Admin > Settings: the dropdown lists (system admin only).

export const listSettingsRows = async (list: string): Promise<SettingsRow[]> => {
  const { data } = await apiClient.get<SettingsRow[]>("/admin/settings/lists", { params: { list } });
  return data;
};

export const addSettingsRow = async (list: string, values: Record<string, string>): Promise<void> => {
  await apiClient.post("/admin/settings/lists", { list, ...values });
};

/** Edit (values), hide (active false) or restore (active true). */
export const updateSettingsRow = async (list: string, id: string, change: Record<string, string | boolean>): Promise<void> => {
  await apiClient.patch(`/admin/settings/lists/${id}`, { list, ...change });
};

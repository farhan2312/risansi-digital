"use client";

import { useCurrentUser } from "../contexts/CurrentUserContext";
import { isView360Role } from "../lib/roles";

/** 360° View (lib/roles.ts): the page shows everything and hides what would
 *  save - Add, Edit, Delete, decide, mark. The API refuses those anyway
 *  (middleware.ts); this only keeps the buttons from being offered. */
export function useViewOnly(): boolean {
  const { user } = useCurrentUser();
  return isView360Role(user?.role);
}

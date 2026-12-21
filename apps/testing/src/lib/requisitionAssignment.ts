import type { RESPONSIBLE_PERSONS } from "@/types/testing";

/** The default assignee for a new requisition, from its category: EC-based work goes to Vikash,
 * everything else to Sachin. The New Requisition form fills it in and lets it be changed; POST
 * /api/requisitions keeps a valid pick and falls back to this when none is sent. The testing team
 * can still reassign afterwards from the All Requisitions list. */
export const autoResponsiblePerson = (category: string | null | undefined): (typeof RESPONSIBLE_PERSONS)[number] =>
  category === "Against EC Based" ? "Vikash" : "Sachin";

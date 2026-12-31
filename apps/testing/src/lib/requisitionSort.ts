/** Columns the All Requisitions table can sort by -- GET /api/requisitions?sort=...&dir=asc|desc.
 * The SQL for each lives in that route; this list is shared so the table only asks for what exists. */
export const REQUISITION_SORT_KEYS = [
  "model",
  "model_no",
  "category",
  "ec_quotation_no",
  "responsible_person",
  "source_team",
  "date_of_requisition",
  "target",
  "expected_completion",
  "delay_reason",
  "retest_needed",
  "submitted_by",
  "status",
] as const;

export type RequisitionSortKey = (typeof REQUISITION_SORT_KEYS)[number];
export type SortDir = "asc" | "desc";

export const isRequisitionSortKey = (v: unknown): v is RequisitionSortKey =>
  typeof v === "string" && (REQUISITION_SORT_KEYS as readonly string[]).includes(v);

/** Shapes for GET /api/dashboard, shared by the route and the Dashboard page. */

export type TagStatus = "Pending" | "In Progress" | "Completed";

export interface DashboardTag {
  id: string;
  name: string;
  status: string;
  liquid: string | null;
  pumpType: string | null;
  model: string | null;
  duty: string | null;
  reportGeneratedAt: string | null;
  /** Step approvals for this tag, by status (only steps put up for approval). */
  approvals: { awaiting: number; approved: number; rejected: number };
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DashboardEnquiry {
  id: string;
  code: string;
  client: string;
  customer: string | null;
  clientCode: string | null;
  industry: string | null;
  /** Rolled up from the tags, same rule as the Enquiries list. */
  status: string;
  createdByName: string | null;
  createdAt: string | null;
  tags: DashboardTag[];
}

export interface DashboardData {
  kpis: {
    enquiries: number;
    /** Enquiries released to Operation (user, 2026-12-03), pump or spare. */
    sentToOperation: number;
    tags: number;
    pending: number;
    inProgress: number;
    completed: number;
    reports: number;
    /** Steps sent for approval and not yet decided. */
    awaitingApproval: number;
    /** Tags with at least one such step. */
    awaitingTags: number;
  };
  /** IST days, zero-filled, capped to the last 92. */
  trend: { day: string; enquiries: number; tags: number; completed: number }[];
  /** Enquiries by status: a pump's Technical status, a spare's one status. */
  enquiryStatus: { label: string; count: number }[];
  /** A pump's Commercial status (user, 2026-12-03); a spare has only enquiryStatus. */
  commercialStatus: { label: string; count: number }[];
  industries: { label: string; count: number }[];
  /** Client mix of the enquiries in scope (same filters / period). Values
   *  that differ only in case, spaces or punctuation count as one, shown in
   *  their most used spelling; blanks are "Not set". */
  mix: {
    markets: { label: string; count: number }[];
    zones: { label: string; count: number }[];
    /** Primary reps, busiest first, with their enquiries' rolled-up status. */
    reps: { label: string; total: number; pending: number; inProgress: number; hold: number; completed: number; notQuoted: number; regret: number; sentToClient: number }[];
    /** Primary rep x zone counts (the reps above, the zones above). */
    repZone: { rep: string; zone: string; count: number }[];
  };
  approvals: { awaiting: number; approved: number; rejected: number };
  recent: DashboardEnquiry[];
  /** TAT (user, 2026-12-11; lib/tat.ts) of the enquiries in scope that have one. */
  tat?: DashboardTat;
}

/** One person's (or everyone's) TAT figures. open = On track + Due today. */
export interface DashboardTatCounts {
  total: number;
  onTrack: number;
  dueToday: number;
  overdue: number;
  onTime: number;
  late: number;
}

export interface DashboardTat extends DashboardTatCounts {
  /** Sent on time of all sent, as a %; null when none is sent. */
  onTimeRate: number | null;
  /** Average working days (Sundays not counted) from the Enquiry Date to Send to operation. */
  avgDays: number | null;
  /** By who it is assigned to, busiest first ("Not assigned" for none). */
  people: (DashboardTatCounts & { name: string; assigned: boolean; onTimeRate: number | null; avgDays: number | null })[];
  /** Why the late ones were late, most first. */
  reasons: { label: string; count: number }[];
}

// --- GET /api/dashboard/list: the list behind a KPI card ----------------------

export type DashboardListKind = "enquiries" | "tags";
/** Enquiry (rolled-up) or tag status; "awaiting" = tags with a step awaiting approval;
 *  "operation" = enquiries released to Operation. */
export type DashboardListStatus = "all" | "Pending" | "In Progress" | "Hold" | "Completed" | "Not Quoted" | "Regret" | "Sent to client" | "awaiting" | "operation";

export interface DashboardListQuery {
  kind: DashboardListKind;
  status: DashboardListStatus;
  /** Enquiries of a pump by its Commercial status instead of the Technical one. */
  side?: "technical" | "commercial";
  q?: string;
  offset?: number;
  limit?: number;
}

export interface DashboardListEnquiry {
  kind: "enquiry";
  id: string;
  code: string;
  client: string;
  customer: string | null;
  status: string;
  /** Who the enquiry is assigned to and when, and its enquiry date - the lists show
   *  these, not who created it (user, 2026-12-07). */
  assignedToName: string | null;
  assignedAt: string | null;
  enquiryDate: string | null;
  createdAt: string | null;
  tagCount: number;
}

export interface DashboardListTag {
  kind: "tag";
  id: string;
  name: string;
  status: string;
  liquid: string | null;
  model: string | null;
  awaitingSteps: number;
  reportGeneratedAt: string | null;
  createdAt: string | null;
  enquiry: {
    id: string;
    code: string;
    client: string;
    customer: string | null;
    status: string | null;
    assignedToName: string | null;
    assignedAt: string | null;
    enquiryDate: string | null;
  };
}

export interface DashboardListPage {
  rows: (DashboardListEnquiry | DashboardListTag)[];
  /** Rows matching the query (all pages). */
  total: number;
}

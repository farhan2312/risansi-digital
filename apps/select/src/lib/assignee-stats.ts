// One KPI card per person enquiries are assigned to (GET
// /api/projects/assignee-stats). Client-safe.

/** hold: on Hold in place of Pending / In Progress / Completed (user, 2026-12-22). */
export type StatusCounts = { total: number; pending: number; inProgress: number; hold: number; completed: number; notQuoted: number; regret: number; sentToClient: number };

export type AssigneeStats = {
  userId: string;
  name: string | null;
  email: string;
  role: string | null;
  /** Enquiries assigned in the period, pump and spare. */
  enquiries: number;
  /** A pump has two statuses. */
  pump: { technical: StatusCounts; commercial: StatusCounts };
  /** A spare has no technical step: just its one status. */
  spare: StatusCounts;
};

import { query, withTransaction } from "@/lib/db";
import type { PoolClient } from "pg";
import {
  TARGET_BY_KEY,
  type TargetDate,
  type TargetKey,
  type TargetRevision,
} from "@/lib/target-dates";
import {
  deptForTable,
  targetKeyForDept,
  type DeptCompletion,
  type DeptKey,
} from "@/lib/dept-completion";
import {
  deptInvolvementSql,
  deptQueueSql,
  releasedSql,
  onlyBillingSql,
  boiReceivedSql,
  orderOpenSql,
  orderStatusSql,
  spareEcSql,
  assemblyDueSql,
} from "@/lib/dept-view";
import { repAsOf, repKeys, repMatchSql } from "@/lib/rep-sql";
import { autoTargets, spareDeliveryDate } from "@/lib/target-rules";
import { TEST_SL_NO_BASE } from "@/lib/test-orders-shared";
import { DEFAULT_GST_RATE, type PackingItem, type PartItem } from "@/lib/order-validation";
import { PLANNING_DATE_MET_SQL } from "@/lib/reminders";
import type { LockFacts } from "@/lib/order-lock";
import type { SoLot } from "@/lib/ready-lots";
import { isPurchaseDoc } from "@/lib/purchase-docs";
import { PLANNING_PUMP_ASSEMBLY_OPTIONS, PLANNING_PUMP_PACKING_OPTIONS, PLANNING_PUMP_STAGE_STATUS,
  HOLD,
  isPerEcDept,
  soHoldSql,
  NOT_APPLICABLE,
  NOT_AT_DISPATCH,
  PENDING,
  READINESS_AWAITED,
  statusesFor,
  type DeptFilterKey,
  HOLD_BY,
  HOLD_BY_LABEL,
  holdBySql,
  type HoldBy,
  LIST_DEPT_KEYS,
  listStatusesFor,
  type ListDeptKey,
} from "@/lib/dept-status";
import { BILL_MODE_FILTER_OPTIONS, FIELD_FILTER_FIELDS, NOT_SET, ORDER_STATUS_OPTIONS, REPLACEMENT, type OrderListFilter, type SignOff } from "@/lib/order-list-filter";
import { sharedFacets, UNASSIGNED, type OrderMakingFilter } from "@/lib/order-making-filter";
import { checklistAnsweredSql, checklistDoneSql, checklistPointsSql, checklistRequiredSql, checklistTotalSql, checklistVerifiedSql } from "@/lib/so-checklist";
import { appliesSql, filledSql, SO_DETAILS_FILLED_SQL, SO_DETAILS_MISSING_SQL } from "@/lib/order-gaps";
import {
  PAGE_SIZE,
  clampPage,
  likePattern,
  offsetFor,
  pageResult,
  type PageResult,
  pageWithTotal,
} from "@/lib/pagination";
import { ecDrawingDoneSql, ecDrawingSentSql, ecGadStatusSql } from "@/lib/drawing-filter";
import { soPurchaseStateSql } from "@/lib/purchase-filter";
import { dateAwaitedLateSql, readinessOverSql } from "@/lib/spare-planning-rules";
import { pumpAwaitedLateSql, pumpReadinessOverSql } from "@/lib/pump-planning-rules";
import { addWorkdaysSql, workdaySql, workdaysBetweenSql } from "@/lib/workdays";
import { ecQcOverdueSql, ecQcStatusSql, soQcStateSql } from "@/lib/qc-filter";
import { qapPendingSql } from "@/lib/qap";
import { QC_SUBMITTED as QC_FULLY_SUBMITTED } from "@/lib/qc-docs";
import { ALIGNMENT_TAT_DAYS, ALIGNMENT_TAT_REASON_FROM, PACKING_TAT_DAYS, PACKING_TAT_REASON_FROM, SO_ASSEMBLY_STATUSES, SO_PACKING_STATUSES, assembledSplit, pumpSplit, soPumpQtySql, soPumpsPackedSql, soPumpsReadySql, alignmentRestrict, basePlateSql, soStageStatusSql, woodenBoxSql, basePlateStepsSql, alignmentLotsSql } from "@/lib/assembly";
import { listTeams } from "@/lib/market-intell";
import { assignableSql } from "@/lib/so-assignment";
import { pickedValue, toneFor, type KpiCard, type KpiCardDef, type KpiRequest } from "@/lib/kpis";
import { amendmentLabel } from "@/lib/amendments-shared";
import {
  CHILD_FIELDS,
  ORDER_SECTIONS,
  SORTABLE_DATE_COLUMNS,
  PUMP_LIKE,
  READY_LOT_LIMIT,
  PAYMENT_HOLD_VALUE,
  coerceField,
  withoutBarePrefix,
  ONLY_BILLING,
  isChallanMode,
  ONLY_BILLING_CLEAR_FIGURES_SQL,
  canonicalZone,
  canonicalClientField,
  isClientField,
  ORDER_MAKING_FIELDS,
  SO_DETAIL_COLUMNS,
  SECTION_BY_TABLE,
  type ChildTable,
  type OrderTable,
  PUMP_TYPE_OPTIONS,
  OM_TAT_DAYS,
  CV_TAT_DAYS,
  DISPATCH_TAT_DAYS,
  DISPATCH_TAT_REASON_FROM,
  CHALLAN_MODES,
  LOT_DISPATCH_PENDING,
  LOT_READY_STATUSES,
} from "@/lib/order-schema";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Columns still dropped from `orders` (trimmed to Client + Purchase Order
// Details + the SO-level commercial flags). A context field referencing one of
// these resolves to NULL rather than erroring with "column does not exist".
// The per-pump attributes now live on order_items, not orders.
const DROPPED_ORDER_COLUMNS = new Set([
  "ec_no",
  "ec_generated_date",
  "ec_rcvd_operations_date",
  "ec_sent_production_date",
  "file_no",
  "item",
  "model_no",
  "pump_qty",
  "pump_sno",
  "orientation",
  "liquid_application",
  "version",
  "project",
]);

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// SO (orders) — Client + Purchase Order Details + SO-level commercial flags
// ---------------------------------------------------------------------------

/** One EC/pump summary, embedded in the SO list and SO detail. Dispatch
 *  status is intentionally absent — it's an SO-level value, carried on
 *  OrderListRow, not per EC. */
export type ItemSummary = {
  id: string;
  seq: number;
  ec_no: string | null;
  ec_date: string | null;
  item_type: string | null;
  pump_type: string | null;
  model_no: string | null;
  internal_model: string | null;
  version: string | null;
  quantity: string | null;
};

/** A pump SO's (alias o) lots' packing statuses by lot number, as JSON; NULL on an SO with no pump EC. */
const LOT_PACKING_SQL = `CASE WHEN EXISTS (SELECT 1 FROM order_items pe WHERE pe.order_id = o.id AND pe.item_type IN ('Pump', 'ROLB')) THEN
  COALESCE((SELECT jsonb_object_agg(z.n, z.st) FROM (
     SELECT y.n, max(y.st) AS st FROM (
       SELECT row_number() OVER (PARTITION BY lq.item_id ORDER BY lq.seq)::int AS n,
              COALESCE(lq.pump_packing_status, CASE WHEN lq.packed_date IS NOT NULL THEN 'Packed' END) AS st
         FROM order_ready_lots lq JOIN order_items qi ON qi.id = lq.item_id
        WHERE qi.order_id = o.id AND qi.item_type IN ('Pump', 'ROLB')) y
      WHERE y.st IS NOT NULL GROUP BY y.n) z), '{}'::jsonb) END`;

/** A row in the master SO list — one per sales order, with its EC items. */
export type OrderListRow = {
  /** A Pump SO's current version (0 until a new one is made). */
  version_no?: number | null;
  /** SO Sent to PPC Date (YYYY-MM-DD). */
  so_handover_date?: string | null;
  /** SO Sent to Operation Date (YYYY-MM-DD): Central's 24-hour TAT counts from it. */
  ec_sent_operation_date?: string | null;
  /** Why Central sent it to PPC past its TAT, and remarks (Others). */
  cv_tat_reason?: string | null;
  cv_tat_remarks?: string | null;
  /** No Central TAT runs on it (Only Billing; or closed before it went to PPC). */
  cv_tat_off?: boolean;
  /** A 360° View account's test order (lib/test-orders). */
  is_test?: boolean;
  /** The SO's latest follow-up, and how many it has. */
  last_followup?: { followup_date: string; remarks: string; next_followup_date: string | null; count: number } | null;
  id: string;
  sl_no: number;
  so_no: string | null;
  so_date: string | null;
  client_name: string | null;
  client_code: string | null;
  reps: string | null;
  /** Secondary rep(s), comma-separated. */
  secondary_reps: string | null;
  zone: string | null;
  po_no: string | null;
  customer_po_date?: string | null;
  complaint_no?: string | null;
  complaint_date?: string | null;
  quotation_no?: string | null;
  order_type: string | null;
  order_value: string | null;
  /** The value's currency (INR when not given), and a USD order's INR figure. */
  order_currency: string | null;
  order_value_inr: string | null;
  /** A USD order's gross in USD; taxable_value is then that in INR. */
  gross_value_usd: string | null;
  taxable_value: string | null;
  /** What its invoices and challans come to, for Order in Hand. */
  invoiced_value?: string | null;
  /** Its invoices' Other Charges, added up: shown under Invoiced, not counted in it. */
  other_charges_value?: string | null;
  /** How the order value comes to its gross (Order Value Details). */
  discount_percent: string | null;
  packing_forwarding_percent: string | null;
  gst_percent: string | null;
  // Whether this SO has bought-out items at all: the EC form only offers the
  // BOI list when it is Yes.
  boi: string | null;
  /** Quality required, and the QC documents it names (a QAP SO: lib/qap). */
  qc_required?: string | null;
  qc_documents?: string | null;
  /** A QAP SO's documents in (a link given), by kind. */
  qap_files?: string[] | null;
  qap_required_kinds?: string | null;
  payment_status: string | null;
  // SO-level, derived from this SO's invoices (see recomputeDispatchStatus).
  dispatch_status: string | null;
  /** Central Visibility's clearance, and why a held SO is held. */
  clearance_status: string | null;
  clearance_hold_reason: string | null;
  /** Order Making's own hold: held, the SO goes to no department. */
  om_status?: string | null;
  om_hold_reason?: string | null;
  om_hold_remarks?: string | null;
  /** Central Visibility sent the SO to Billing alone. */
  only_billing?: string | null;
  only_billing_remarks?: string | null;
  ec_count: number;
  items: ItemSummary[];
  // The Orders list page only: the rest of the holds, the payment terms with
  // their PIs and payments, and Planning's readiness across the ECs.
  clearance_remarks?: string | null;
  bill_mode?: string | null;
  bill_type?: string | null;
  accounts_hold_status?: string | null;
  accounts_hold_reason?: string | null;
  accounts_hold_remarks?: string | null;
  term_lines?: Row[];
  pi_docs?: Row[];
  readiness_from?: string | null;
  readiness_to?: string | null;
  readiness_status?: string | null;
  // When it was last made ready and last packed, and whether it has reached
  // Dispatch (a numbered packing slip).
  ready_on?: string | null;
  packed_on?: string | null;
  /** Assembly & Packing's next packing plan on the SO's Spare lots. */
  packing_plan?: { date: string; shift: string | null; pdi: string | null } | null;
  in_dispatch?: boolean;
  /** A Spare SO's readiness lots, Lot 1 to n across its ECs (Planning and Assembly & Packing columns). */
  lots?: SoLot[];
};

/** Fields captured when creating an SO (the core `orders` identity row). */
export type NewOrderInput = {
  so_no?: string;
  so_date?: string;
  client_code?: string;
  client_type?: string;
  client_name?: string;
  reps?: string;
  secondary_reps?: string;
  market_type?: string;
  zone?: string;
  industry_type?: string;
  order_type?: string;
  spare_type?: string;
  bill_type?: string;
  bill_mode?: string;
  complaint_no?: string;
  complaint_date?: string;
  complaint_ec_no?: string;
  file_no?: string;
  discount_percent?: string;
  gst_percent?: string;
  taxable_value?: string;
  po_received_date?: string;
  ec_sent_operation_date?: string;
  packing_forwarding_percent?: string;
  performance_curve_required?: string;
  qc_documents?: string;
  boi?: string;
  qc_required?: string;
  quotation_no?: string;
  po_no?: string;
  customer_po_date?: string;
  so_category?: string;
  project_details?: string;
  purchase_docs_required?: string;
  purchase_docs?: string;
  freight_terms?: string;
  packing_requirement?: string;
  delivery_date_as_per_so?: string;
  so_handover_date?: string;
  payment_terms?: string;
  payment_terms_remarks?: string;
  order_value_inr?: string;
  // Worked out on save; the form holds them to show the gross as it is typed.
  gross_value_usd?: string;
  order_fx_rate?: string;
  ld?: string;
  ld_date?: string;
  order_value?: string;
  order_currency?: string;
  total_quantity?: string;
  drg_target_date?: string;
  dispatch_target_date?: string;
  dispatch_target_revised_date?: string;
  qc_doc_target_date?: string;
  purchase_target_date?: string;
  dispatch_team_target_date?: string;
  packing_details_required?: string;
  clearance_status?: string;
  clearance_hold_reason?: string;
  clearance_remarks?: string;
  /** Only Billing: the SO it bills for, and why. */
  so_reference?: string;
  only_billing_remarks?: string;
};

/** Fields captured when adding an EC/pump item (the Add-On form). */
export type NewItemInput = {
  /** An EC's attachment (Pump or Spare): its SharePoint link. */
  ec_link?: string;
  ec_no?: string;
  ec_date?: string;
  item_type?: string;
  pump_type?: string;
  model_no?: string;
  internal_model?: string;
  quantity?: string;
  orientation?: string;
  suction?: string;
  delivery?: string;
  pump_sno?: string;
  application?: string;
  version?: string;
  // The pump's build.
  stator_model?: string;
  joint?: string;
  flange_std?: string;
  // Name plate (Pump Add-On).
  capacity?: string;
  capacity_unit?: string;
  head?: string;
  head_unit?: string;
  drive_motor_rating?: string;
  drive_motor_rating_unit?: string;
  drive_motor_speed?: string;
  pump_speed?: string;
  liquid?: string;
  tag_no?: string;
  /** Whether this pump needs a base plate, Yes or No. */
  base_plate?: string;
  /** This pump's own BOI, Yes or No. */
  boi?: string;
  /** A pump's packing accessories, checked (lib/order-validation cleanPackingRows). */
  packing_items?: PackingItem[];
  /** A Spare's part details, checked (lib/order-validation cleanPartRows). */
  part_items?: PartItem[];
};

function nullify(value?: string): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

function toInt(value?: string): number | null {
  const trimmed = (value ?? "").trim();
  if (trimmed === "") return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isNaN(n) ? null : n;
}

function toNumeric(value?: string): number | null {
  const trimmed = (value ?? "").trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isNaN(n) ? null : n;
}

// Sl. No. is a display serial: the list reads 1, 2, 3… with no holes, so it
// is handed out on create and closed up again on delete. Both take this lock
// first, so two people adding orders at the same moment cannot pick the same
// number.
const SL_NO_LOCK = "SELECT pg_advisory_xact_lock(hashtext('orders.sl_no'))";

/**
 * Renumber the orders 1..N in the order they already had, and leave the
 * identity sequence past the end so a default-valued insert still lands clear
 * of every row.
 */
async function resequenceSerialNumbers(client: PoolClient): Promise<void> {
  await client.query(
    // Test orders keep their own numbers (#900001, …): they come and go
    // without moving a real SO's.
    `WITH ranked AS (
        SELECT id, row_number() OVER (ORDER BY sl_no, created_at, id) AS n
          FROM orders
         WHERE NOT is_test
     )
     UPDATE orders o SET sl_no = ranked.n
       FROM ranked
      WHERE o.id = ranked.id AND o.sl_no <> ranked.n`
  );
  await client.query(
    `SELECT setval(
        pg_get_serial_sequence('orders', 'sl_no'),
        GREATEST((SELECT COALESCE(max(sl_no), 0) FROM orders WHERE NOT is_test), 1)
     )`
  );
}

/**
 * Insert a new SO. Its EC items and department detail are added afterwards.
 * `testBy`: a 360° View account's test order (lib/test-orders.ts) — numbered
 * from #900001, apart from the real ones.
 */
export async function createOrder(
  input: NewOrderInput,
  opts?: { testBy?: string | null }
): Promise<{ id: string; sl_no: number }> {
  const test = !!opts?.testBy;
  return withTransaction(async (client) => {
    await client.query(SL_NO_LOCK);
    const result = await client.query<{ id: string; sl_no: number }>(
      `INSERT INTO orders (
          sl_no,
          so_no, so_date, client_code, client_type, client_name, reps,
          market_type, zone, industry_type, quotation_no, po_no, customer_po_date,
          order_value, order_currency, qc_required, payment_terms, ld, ld_date,
          freight_terms, packing_requirement, delivery_date_as_per_so,
          order_type, bill_type, boi,
          total_quantity, drg_target_date, dispatch_target_date,
          dispatch_target_revised_date, qc_doc_target_date, purchase_target_date,
          packing_details_required, dispatch_team_target_date, so_handover_date,
          payment_terms_remarks, order_value_inr, bill_mode,
          complaint_no, complaint_date,
          clearance_status, clearance_hold_reason, clearance_remarks,
          complaint_ec_no, file_no, discount_percent, gst_percent, taxable_value,
          po_received_date, ec_sent_operation_date, packing_forwarding_percent,
          performance_curve_required, qc_documents, so_category, project_details,
          purchase_docs_required, purchase_docs, secondary_reps
       ) VALUES (
          -- The next free number, under the lock above (a test order's, from 900001).
          ${test ? `(SELECT COALESCE(max(sl_no), ${TEST_SL_NO_BASE}) + 1 FROM orders WHERE is_test)` : "(SELECT COALESCE(max(sl_no), 0) + 1 FROM orders WHERE NOT is_test)"},
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
          $22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,
          $37,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51,$52,$53,$54,$55,$56
       )
       RETURNING id, sl_no::int AS sl_no`,
      [
        // A box left at its prefix ("SO26/1/") is no SO No. yet.
        nullify(withoutBarePrefix("so_no", input.so_no)),
        nullify(input.so_date),
        nullify(input.client_code),
        nullify(canonicalClientField("client_type", input.client_type)),
        nullify(input.client_name),
        nullify(input.reps),
        nullify(canonicalClientField("market_type", input.market_type)),
        nullify(canonicalZone(input.zone)),
        nullify(canonicalClientField("industry_type", input.industry_type)),
        nullify(input.quotation_no),
        nullify(input.po_no),
        nullify(input.customer_po_date),
        toNumeric(input.order_value),
        nullify(input.order_currency),
        nullify(input.qc_required),
        nullify(input.payment_terms),
        nullify(input.ld),
        nullify(input.ld_date),
        nullify(input.freight_terms),
        nullify(input.packing_requirement),
        nullify(input.delivery_date_as_per_so),
        nullify(input.order_type),
        nullify(input.bill_type),
        nullify(input.boi),
        toInt(input.total_quantity),
        nullify(input.drg_target_date),
        nullify(input.dispatch_target_date),
        nullify(input.dispatch_target_revised_date),
        nullify(input.qc_doc_target_date),
        nullify(input.purchase_target_date),
        nullify(input.packing_details_required),
        nullify(input.dispatch_team_target_date),
        nullify(input.so_handover_date),
        nullify(input.payment_terms_remarks),
        // Only a non-INR order carries a conversion.
        (input.order_currency ?? "INR").toUpperCase() === "INR"
          ? null
          : toNumeric(input.order_value_inr),
        nullify(input.bill_mode),
        nullify(input.complaint_no),
        nullify(input.complaint_date),
        // Clear unless held.
        nullify(input.clearance_status) ?? "Clear",
        // A reason only goes with a Hold.
        input.clearance_status === "Hold" ? nullify(input.clearance_hold_reason) : null,
        input.clearance_status === "Hold" ? nullify(input.clearance_remarks) : null,
        // An FR's (or Stock SO's) complaint EC only goes with one.
        isChallanMode(input.bill_mode) ? nullify(input.complaint_ec_no) : null,
        nullify(input.file_no),
        toNumeric(input.discount_percent),
        toNumeric(input.gst_percent),
        toNumeric(input.taxable_value),
        // When the PO (or, on a Challan / FR, the order) came in.
        nullify(input.po_received_date),
        nullify(input.ec_sent_operation_date),
        toNumeric(input.packing_forwarding_percent),
        // A Spare has no drawing to curve.
        input.order_type === "Spare" ? null : nullify(input.performance_curve_required),
        // The QC documents, only when Quality is needed.
        input.qc_required === "Yes" ? nullify(input.qc_documents) : null,
        // Project or Regular order — not asked of an FR or an Only Billing SO.
        isChallanMode(input.bill_mode) || input.bill_mode === ONLY_BILLING ? null : nullify(input.so_category),
        // Project Details only go with a Project.
        !isChallanMode(input.bill_mode) && input.bill_mode !== ONLY_BILLING && input.so_category === "Project" ? nullify(input.project_details) : null,
        // Purchase documents: not on a Spare, and which only with a Yes.
        input.order_type === "Spare" ? null : nullify(input.purchase_docs_required),
        input.order_type !== "Spare" && input.purchase_docs_required === "Yes" ? nullify(input.purchase_docs) : null,
        nullify(input.secondary_reps),
      ]
    );
    // Only Billing: the switch the departments read follows the Bill Mode,
    // with the SO Reference and remarks that go with it.
    const onlyBilling = input.bill_mode === ONLY_BILLING;
    await client.query(
      `UPDATE orders SET only_billing = $2, so_reference = $3, only_billing_remarks = $4, spare_type = $5 WHERE id = $1`,
      [
        result.rows[0].id,
        onlyBilling ? "Yes" : "No",
        onlyBilling ? nullify(withoutBarePrefix("so_reference", input.so_reference)) : null,
        onlyBilling ? nullify(input.only_billing_remarks) : null,
        // A Spare's type: plain Spare unless said Retrofit.
        input.order_type === "Spare" ? (input.spare_type === "Retrofit Spare" ? "Retrofit Spare" : "Spare") : null,
      ]
    );
    // Only Billing carries no figures, whatever the form or import sent.
    if (onlyBilling) await client.query(`UPDATE orders SET ${ONLY_BILLING_CLEAR_FIGURES_SQL} WHERE id = $1`, [result.rows[0].id]);
    if (test) {
      await client.query(`UPDATE orders SET is_test = true, test_created_by = $2 WHERE id = $1`, [result.rows[0].id, opts!.testBy]);
    }
    return result.rows[0];
  });
}

// ---------------------------------------------------------------------------
// EC items (order_items) — one row per pump/spare under an SO
// ---------------------------------------------------------------------------

// Either the pool or one transaction's client: both run a parameterized query
// the same way, so a write can be reused inside a transaction.
type Exec = <T extends Record<string, unknown>>(
  text: string,
  params?: unknown[]
) => Promise<{ rows: T[] }>;

/** What Central Visibility fills in per bought-out item on the EC form. */
export type NewBoiItem = {
  boi_item: string;
  boi_item_other?: string;
  boi_make?: string;
  boi_qty?: number | null;
  boi_description?: string;
};

/**
 * Add an EC and, in the same transaction, the bought-out items it was filed
 * with — Central Visibility lists them on the EC form (which offers the list
 * only on an SO whose BOI is Yes), Purchase then records what happened to each.
 */
export async function createItemWithBoiItems(
  orderId: string,
  input: NewItemInput,
  boi: NewBoiItem[]
): Promise<{ id: string; seq: number }> {
  if (boi.length === 0) return createItem(orderId, input);
  return withTransaction(async (client) => {
    const exec: Exec = (text, params) => client.query(text, params);
    const item = await createItem(orderId, input, exec);
    for (const row of boi) {
      await exec(
        `INSERT INTO order_boi_items (item_id, boi_item, boi_item_other, boi_make, boi_qty, boi_description)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          item.id,
          nullify(row.boi_item),
          nullify(row.boi_item_other),
          nullify(row.boi_make),
          row.boi_qty ?? null,
          nullify(row.boi_description),
        ]
      );
    }
    return item;
  });
}

/** Add an EC/pump item to an SO (the Add-On form). */
export async function createItem(
  orderId: string,
  input: NewItemInput,
  // Pass a transaction's client to insert the EC alongside other writes.
  exec: Exec = query
): Promise<{ id: string; seq: number }> {
  const result = await exec<{ id: string; seq: number }>(
    `INSERT INTO order_items (
        order_id, ec_no, ec_date, item_type, pump_type, model_no, internal_model,
        quantity, orientation, suction, delivery, pump_sno, application, version,
        capacity, capacity_unit, head, head_unit, drive_motor_rating, drive_motor_rating_unit,
        drive_motor_speed, pump_speed, liquid, tag_no, boi, base_plate, ec_link,
        stator_model, joint, flange_std, packing_items, part_items
     ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
        $15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,
        $28,$29,$30,$31::jsonb,$32::jsonb
     )
     RETURNING id, seq::int AS seq`,
    [
      orderId,
      nullify(withoutBarePrefix("ec_no", input.ec_no)),
      nullify(input.ec_date),
      nullify(input.item_type),
      nullify(input.pump_type),
      nullify(input.model_no),
      nullify(input.internal_model),
      toInt(input.quantity),
      nullify(input.orientation),
      nullify(input.suction),
      nullify(input.delivery),
      nullify(input.pump_sno),
      nullify(input.application),
      nullify(input.version),
      toNumeric(input.capacity),
      nullify(input.capacity_unit),
      toNumeric(input.head),
      nullify(input.head_unit),
      toNumeric(input.drive_motor_rating),
      nullify(input.drive_motor_rating_unit),
      toNumeric(input.drive_motor_speed),
      toNumeric(input.pump_speed),
      nullify(input.liquid),
      nullify(input.tag_no),
      nullify(input.boi),
      // A pump's is No unless said Yes; a Spare has none.
      input.item_type === "Spare" ? null : input.base_plate === "Yes" ? "Yes" : "No",
      // Pump or Spare: the EC's attachments.
      nullify(input.ec_link),
      // A pump's build; a Spare has none.
      input.item_type === "Spare" ? null : nullify(input.stator_model),
      input.item_type === "Spare" ? null : nullify(input.joint),
      input.item_type === "Spare" ? null : nullify(input.flange_std),
      // A pump's packing accessories; a Spare has none.
      JSON.stringify(input.item_type === "Spare" ? [] : (input.packing_items ?? [])),
      // A Spare's part details; a pump has none.
      JSON.stringify(input.item_type === "Spare" ? (input.part_items ?? []) : []),
    ]
  );
  return result.rows[0];
}

/** Delete an EC item (cascades to its department detail and lots). */
export async function deleteItem(id: string): Promise<void> {
  if (!UUID_RE.test(id)) return;
  await query(`DELETE FROM order_items WHERE id = $1`, [id]);
}

/** The EC items under one SO (summary shape). */
export async function listItems(orderId: string): Promise<ItemSummary[]> {
  if (!UUID_RE.test(orderId)) return [];
  const result = await query<ItemSummary>(
    `SELECT it.id,
            it.seq::int AS seq,
            it.ec_no,
            to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date,
            it.item_type,
            it.pump_type,
            it.model_no,
            it.quantity::text AS quantity,
            ${DISPATCH_STATUS} AS dispatch_status
       FROM order_items it
       JOIN orders o ON o.id = it.order_id
      WHERE it.order_id = $1
      ORDER BY it.seq ASC`,
    [orderId]
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Detail reads
// ---------------------------------------------------------------------------

// SO detail — the "Open" view: Client + Purchase Order + Billing + Accounts,
// plus the list of its EC items.
export type OrderDetail = {
  order: Row;
  order_billing: Row | null;
  order_accounts: Row | null;
  order_payment_terms: Row[];
  order_billing_docs: Row[];
  order_invoices: Row[];
  /** The SO's packing slips (both kinds); an older one may name its EC. */
  order_packing_slips: Row[];
  items: Row[];
};

/** SO detail: core + billing + accounts + dispatch + its PI list + EC items. */
export async function getOrderDetail(id: string): Promise<OrderDetail | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await query<OrderDetail>(
    `SELECT
        -- The order, plus what its payment terms say about who still has work
        -- to do on it: the forms read the lock off this row.
        to_jsonb(o) || jsonb_build_object(
          'after_receipt_only', ${AFTER_RECEIPT_ONLY},
          -- Who set the order status, by name, for the banner.
          'status_set_by_name', (SELECT u.full_name FROM users u WHERE u.id = o.status_set_by),
          -- What its ECs add up to: Drawing's first target counts it when the SO's own quantity is blank.
          'ec_total_quantity', (SELECT sum(qi.quantity) FROM order_items qi WHERE qi.order_id = o.id),
          -- A Spare's readiness lots across its ECs, for the packing slips' Lot ticks.
          'lot_count', COALESCE((SELECT max(c) FROM (SELECT count(*)::int AS c FROM order_ready_lots lc
                                   JOIN order_items li ON li.id = lc.item_id
                                  WHERE li.order_id = o.id GROUP BY lc.item_id) x), 0),
          'packed_lots', COALESCE((SELECT jsonb_agg(DISTINCT n) FROM (
                                     SELECT (row_number() OVER (PARTITION BY lp.item_id ORDER BY lp.seq))::int AS n, lp.packed_date
                                       FROM order_ready_lots lp JOIN order_items pi2 ON pi2.id = lp.item_id
                                      WHERE pi2.order_id = o.id) y WHERE y.packed_date IS NOT NULL), '[]'::jsonb),
          -- A pump SO: each lot's packing status, for the packing slips' Lot ticks.
          'lot_packing', ${LOT_PACKING_SQL}
        ) AS order,
        to_jsonb(b)  AS order_billing,
        to_jsonb(ac) AS order_accounts,
        COALESCE((SELECT jsonb_agg(to_jsonb(pt) ORDER BY pt.seq)
                  FROM order_payment_terms pt WHERE pt.order_id = o.id),
                 '[]'::jsonb) AS order_payment_terms,
        COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.seq)
                  FROM order_billing_docs d WHERE d.order_id = o.id),
                 '[]'::jsonb) AS order_billing_docs,
        COALESCE((SELECT jsonb_agg((to_jsonb(inv) - 'lr_file_data') || jsonb_build_object(
                    'slips', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                         'id', ps.id, 'packing_slip_no', ps.packing_slip_no,
                         'packing_slip_date', ps.packing_slip_date, 'quantity', ps.quantity, 'lot_nos', ps.lot_nos)
                         ORDER BY ps.seq)
                       FROM order_invoice_slips l JOIN order_packing_slips ps ON ps.id = l.packing_slip_id
                      WHERE l.invoice_id = inv.id), '[]'::jsonb)) ORDER BY inv.seq)
                  FROM order_invoices inv WHERE inv.order_id = o.id),
                 '[]'::jsonb) AS order_invoices,
        COALESCE((SELECT jsonb_agg(to_jsonb(ps) || jsonb_build_object(
                    'ec_no', (SELECT si.ec_no FROM order_items si WHERE si.id = ps.item_id),
                    'picture_links', ${SLIP_PICTURES_SQL("ps")},
                    'invoice_id', (SELECT l.invoice_id FROM order_invoice_slips l WHERE l.packing_slip_id = ps.id))
                  ORDER BY ps.seq)
                    FROM order_packing_slips ps WHERE ps.order_id = o.id),
                 '[]'::jsonb) AS order_packing_slips,
        -- EC items only. Dispatch status is NOT aliased in here: it's an
        -- SO-level value (o.dispatch_status above), and copying it onto every
        -- EC made identical values look per-EC.
        COALESCE((
          SELECT jsonb_agg((to_jsonb(it) - 'order_copy_file_data') ORDER BY it.seq)
            FROM order_items it
           WHERE it.order_id = o.id
        ), '[]'::jsonb) AS items
       FROM orders o
       LEFT JOIN order_billing b   ON b.order_id  = o.id
       LEFT JOIN order_accounts ac ON ac.order_id = o.id
      WHERE o.id = $1`,
    [id]
  );
  return result.rows[0] ?? null;
}

// EC item detail — the item attributes plus its per-EC department sections.
// The SO-level billing/accounts are included too (repeated per EC) so a bulk
// export can carry every column on one row.
export type ItemDetail = {
  item: Row;
  order: Row;
  order_billing: Row | null;
  order_accounts: Row | null;
  order_drawing: Row | null;
  order_purchase: Row | null;
  order_qc: Row | null;
  order_planning: Row | null;
  order_assembly_dispatch: Row | null;
  order_lots: Row[];
  order_boi_items: Row[];
  order_billing_docs: Row[];
  order_packing_slips: Row[];
  order_drawing_revisions: Row[];
  order_ready_lots: Row[];
};

const ITEM_DETAIL_SELECT = `
    to_jsonb(it) - 'order_copy_file_data' AS item,
    to_jsonb(o)  AS order,
    to_jsonb(b)  AS order_billing,
    to_jsonb(ac) AS order_accounts,
    to_jsonb(dr) AS order_drawing,
    to_jsonb(pu) AS order_purchase,
    to_jsonb(qc) AS order_qc,
    to_jsonb(pl) AS order_planning,
    to_jsonb(ad) AS order_assembly_dispatch,
    COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at)
              FROM order_lots l WHERE l.item_id = it.id), '[]'::jsonb) AS order_lots,
    COALESCE((SELECT jsonb_agg(to_jsonb(bi) ORDER BY bi.created_at)
              FROM order_boi_items bi WHERE bi.item_id = it.id), '[]'::jsonb) AS order_boi_items,
    COALESCE((SELECT jsonb_agg(to_jsonb(bd) ORDER BY bd.seq)
              FROM order_billing_docs bd WHERE bd.order_id = o.id), '[]'::jsonb) AS order_billing_docs,
    COALESCE((SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.seq)
              FROM order_packing_slips ps WHERE ps.item_id = it.id), '[]'::jsonb) AS order_packing_slips,
    COALESCE((SELECT jsonb_agg(to_jsonb(rv) || jsonb_build_object('doc_count', (SELECT count(*) FROM order_drawing_documents dd WHERE dd.revision_id = rv.id)) ORDER BY rv.seq)
              FROM order_drawing_revisions rv WHERE rv.item_id = it.id), '[]'::jsonb) AS order_drawing_revisions,
    COALESCE((SELECT jsonb_agg(to_jsonb(rl) ORDER BY rl.seq)
              FROM order_ready_lots rl WHERE rl.item_id = it.id), '[]'::jsonb) AS order_ready_lots
   FROM order_items it
   JOIN orders o                        ON o.id  = it.order_id
   LEFT JOIN order_billing b            ON b.order_id  = o.id
   LEFT JOIN order_accounts ac          ON ac.order_id = o.id
   LEFT JOIN order_drawing dr           ON dr.item_id = it.id
   LEFT JOIN order_purchase pu          ON pu.item_id = it.id
   LEFT JOIN order_qc qc                ON qc.item_id = it.id
   LEFT JOIN order_planning pl          ON pl.item_id = it.id
   LEFT JOIN order_assembly_dispatch ad ON ad.item_id = it.id`;

/** Full per-EC record: item + parent SO + all department detail + lots. */
export async function getItemDetail(itemId: string): Promise<ItemDetail | null> {
  if (!UUID_RE.test(itemId)) return null;
  const result = await query<ItemDetail>(
    `SELECT ${ITEM_DETAIL_SELECT} WHERE it.id = $1`,
    [itemId]
  );
  return result.rows[0] ?? null;
}

/**
 * Per-EC records for bulk export (same shape as getItemDetail). `orderIds`
 * limits to items under those SOs; omitted, returns every item. Ordered by
 * SO Sl. No. then EC sequence.
 */
export async function listItemDetails(orderIds?: string[]): Promise<ItemDetail[]> {
  const result = await query<ItemDetail>(
    `SELECT ${ITEM_DETAIL_SELECT}
      ${orderIds ? "WHERE it.order_id = ANY($1)" : ""}
      ORDER BY o.sl_no ASC, it.seq ASC`,
    orderIds ? [orderIds] : []
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** One EC with every per-EC section and child list hanging off it. */
export type OrderExportItem = {
  item: Row;
  order_drawing: Row | null;
  order_purchase: Row | null;
  order_qc: Row | null;
  order_planning: Row | null;
  order_assembly_dispatch: Row | null;
  // No order_lots: no section declares that child list, so nothing in the app
  // can create a lot row. The table and the dispatch register that reads it
  // are still here, but the export has nothing to show from them.
  order_boi_items: Row[];
  order_packing_slips: Row[];
  order_drawing_revisions: Row[];
  // File attachments: name/size/date only — never the bytes.
  order_qc_documents: Row[];
  order_qc_requirement_documents: Row[];
  /** Planning's readiness lots, with Assembly & Packing's plan and dates on each. */
  order_ready_lots?: Row[];
};

/** One SO with its SO-level sections, its PI/invoice lists, and its ECs. */
export type OrderExportRow = {
  order: Row;
  order_billing: Row | null;
  order_accounts: Row | null;
  order_payment_terms: Row[];
  order_billing_docs: Row[];
  order_invoices: Row[];
  order_packing_slips: Row[];
  items: OrderExportItem[];
};

/**
 * The whole tracker shaped the way the export sheet reads it: SO first, its
 * ECs nested underneath. Unlike listItemDetails (one flat row per EC) this
 * keeps SOs that have no EC yet — they are real orders and belong in the file.
 * `orderIds` limits to those SOs; omitted, returns every one.
 */
export async function listOrderExports(
  orderIds?: string[]
): Promise<OrderExportRow[]> {
  const result = await query<OrderExportRow>(
    `SELECT to_jsonb(o)  AS order,
            to_jsonb(b)  AS order_billing,
            to_jsonb(ac) AS order_accounts,
                COALESCE((SELECT jsonb_agg(to_jsonb(pt) ORDER BY pt.seq)
                        FROM order_payment_terms pt WHERE pt.order_id = o.id),
                     '[]'::jsonb) AS order_payment_terms,
            COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.seq)
                        FROM order_billing_docs d WHERE d.order_id = o.id),
                     '[]'::jsonb) AS order_billing_docs,
            COALESCE((SELECT jsonb_agg((to_jsonb(inv) - 'lr_file_data') ORDER BY inv.seq)
                        FROM order_invoices inv WHERE inv.order_id = o.id),
                     '[]'::jsonb) AS order_invoices,
            COALESCE((SELECT jsonb_agg(to_jsonb(ps) || jsonb_build_object(
                        'ec_no', (SELECT si.ec_no FROM order_items si WHERE si.id = ps.item_id))
                      ORDER BY ps.seq)
                        FROM order_packing_slips ps WHERE ps.order_id = o.id),
                     '[]'::jsonb) AS order_packing_slips,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                       'item', to_jsonb(it) - 'order_copy_file_data',
                       'order_drawing', to_jsonb(dr),
                       'order_purchase', to_jsonb(pu),
                       'order_qc', to_jsonb(qc),
                       'order_planning', to_jsonb(pl),
                       'order_assembly_dispatch', to_jsonb(ad),
                       'order_boi_items', COALESCE((
                         SELECT jsonb_agg(to_jsonb(bi) ORDER BY bi.created_at)
                           FROM order_boi_items bi WHERE bi.item_id = it.id), '[]'::jsonb),
                       'order_qc_documents', COALESCE((
                         SELECT jsonb_agg(jsonb_build_object(
                                  'file_name', qd.file_name,
                                  'file_size', qd.file_size,
                                  'uploaded_at', qd.uploaded_at
                                ) ORDER BY qd.uploaded_at)
                           FROM order_qc_documents qd WHERE qd.item_id = it.id), '[]'::jsonb),
                       'order_qc_requirement_documents', COALESCE((
                         SELECT jsonb_agg(jsonb_build_object(
                                  'file_name', qr.file_name,
                                  'file_size', qr.file_size,
                                  'uploaded_at', qr.uploaded_at
                                ) ORDER BY qr.uploaded_at)
                           FROM order_qc_requirement_documents qr WHERE qr.item_id = it.id), '[]'::jsonb),
                       'order_packing_slips', COALESCE((
                         SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.seq)
                           FROM order_packing_slips ps WHERE ps.item_id = it.id), '[]'::jsonb),
                       -- Planning's readiness lots, with their assembly and packing.
                       'order_ready_lots', COALESCE((
                         SELECT jsonb_agg(to_jsonb(rl) ORDER BY rl.seq)
                           FROM order_ready_lots rl WHERE rl.item_id = it.id), '[]'::jsonb),
                       'order_drawing_revisions', COALESCE((
                         SELECT jsonb_agg(to_jsonb(rv) || jsonb_build_object('doc_count', (SELECT count(*) FROM order_drawing_documents dd WHERE dd.revision_id = rv.id)) ORDER BY rv.seq)
                           FROM order_drawing_revisions rv WHERE rv.item_id = it.id), '[]'::jsonb)
                     ) ORDER BY it.seq)
                FROM order_items it
                LEFT JOIN order_drawing dr            ON dr.item_id = it.id
                LEFT JOIN order_purchase pu           ON pu.item_id = it.id
                LEFT JOIN order_qc qc                 ON qc.item_id = it.id
                LEFT JOIN order_planning pl           ON pl.item_id = it.id
                LEFT JOIN order_assembly_dispatch ad  ON ad.item_id = it.id
               WHERE it.order_id = o.id
            ), '[]'::jsonb) AS items
       FROM orders o
       LEFT JOIN order_billing b   ON b.order_id  = o.id
       LEFT JOIN order_accounts ac ON ac.order_id = o.id
      WHERE ($1::uuid[] IS NULL OR o.id = ANY($1))
      ORDER BY o.sl_no ASC`,
    [orderIds ?? null]
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Update one section of an SO or EC. `id` is the order_id for SO-scope sections
 * (orders/billing/accounts/dispatch) or the item_id for item-scope sections (the EC
 * attributes + drawing/purchase/qc/planning/dispatch). Base tables (orders,
 * order_items) UPDATE by their own id; detail tables upsert on their key column.
 * Column names are validated against the section schema, never taken raw.
 */
export async function updateOrderSection(
  id: string,
  table: OrderTable,
  values: Record<string, string>
): Promise<void> {
  const section = SECTION_BY_TABLE.get(table);
  if (!section) throw new Error(`Unknown section table: ${table}`);

  // Computed fields (e.g. Balance of Payment) are never written from input —
  // they're derived server-side below.
  const fieldByColumn = new Map(section.fields.map((f) => [f.column, f]));
  const columns = Object.keys(values).filter(
    // Computed values are derived server-side; readOnly ones are owned by a
    // dedicated flow (target dates keep a revision history), so neither is
    // written from a section save even if the request carries them.
    (c) =>
      fieldByColumn.has(c) &&
      !fieldByColumn.get(c)!.computed &&
      !fieldByColumn.get(c)!.readOnly
  );

  if (columns.length > 0) {
    const coerced = columns.map((c) =>
      // An SO No. / EC No. left at its prefix is saved as blank.
      coerceField(
        fieldByColumn.get(c)!.type,
        c === "so_no" || c === "ec_no" || c === "so_reference" ? withoutBarePrefix(c, values[c]) : isClientField(c) ? canonicalClientField(c, values[c]) : values[c]
      )
    );

    if (table === "orders" || table === "order_items") {
      // Base identity tables update by their own id.
      const setClause = columns.map((c, i) => `${c} = $${i + 2}`).join(", ");
      await query(`UPDATE ${table} SET ${setClause} WHERE id = $1`, [
        id,
        ...coerced,
      ]);
    } else {
      // 1:1 detail tables upsert on their key column: order_id for SO-scope
      // (billing/accounts), item_id for item-scope (drawing/purchase/qc/…).
      const keyCol = section.scope === "so" ? "order_id" : "item_id";
      const insertCols = [keyCol, ...columns];
      const placeholders = insertCols.map((_, i) => `$${i + 1}`).join(", ");
      const updateClause = columns.map((c) => `${c} = EXCLUDED.${c}`).join(", ");
      await query(
        `INSERT INTO ${table} (${insertCols.join(", ")}) VALUES (${placeholders})
         ON CONFLICT (${keyCol}) DO UPDATE SET ${updateClause}`,
        [id, ...coerced]
      );
    }
  }

  // Balance of Payment = order value − amount received. Recompute whenever
  // the accounts row or the SO's order value changes (both keyed by SO id).
  if (table === "order_accounts" || table === "orders") {
    await recomputeAccountsBalance(id);
  }
  // Dispatch status compares invoices against the SO's quantity/value, so a
  // change to either side restates it.
  if (table === "orders") {
    await recomputeDispatchStatus(id);
  } else if (table === "order_assembly_dispatch" || table === "order_planning") {
    // Packed or not decides Lot vs Fully dispatched — and Planning's lots
    // say what there is to pack.
    await recomputeDispatchStatusForItem(id);
  }
}

/**
 * Replace a Spare EC's readiness lots, and — when there are any — make the
 * latest one its Actual Spare Status and Readiness Date. One transaction, so
 * the status never disagrees with its lots. The lots are validated by the
 * caller (lib/ready-lots.ts).
 */
/**
 * A pump EC's Actual Pump Status, from its Ready Qty against its quantity —
 * the rule pumpEcStatus states for the browser. A Spare EC is left alone.
 */
export async function syncPumpEcStatus(itemId: string): Promise<void> {
  if (!UUID_RE.test(itemId)) return;
  await query(
    `UPDATE order_planning pl
        SET actual_pump_status = CASE
              WHEN COALESCE(pl.ready_qty, 0) <= 0 THEN 'Pending'
              WHEN COALESCE(it.quantity, 0) > 0 AND pl.ready_qty >= it.quantity THEN 'Fully ready'
              ELSE 'Partially ready' END
       FROM order_items it
      WHERE it.id = pl.item_id AND pl.item_id = $1 AND it.item_type = ANY($2)`,
    [itemId, PUMP_LIKE]
  );
}

/**
 * A pump EC whose lots name it: its Ready Qty is what they hold, and its
 * status follows (syncPumpEcStatus). An EC whose lots carry no quantities
 * keeps the Ready Qty typed for it.
 */
export async function syncReadyQtyFromLots(itemId: string): Promise<void> {
  if (!UUID_RE.test(itemId)) return;
  await query(
    `UPDATE order_planning pl
        SET ready_qty = (SELECT COALESCE(sum(rl.qty), 0)::int FROM order_ready_lots rl
                          WHERE rl.item_id = pl.item_id AND COALESCE(rl.status, '') NOT IN ('In plan', 'Hold'))
       FROM order_items it
      WHERE it.id = pl.item_id AND pl.item_id = $1 AND it.item_type = ANY($2)
        AND EXISTS (SELECT 1 FROM order_ready_lots rl WHERE rl.item_id = pl.item_id AND rl.qty IS NOT NULL)`,
    [itemId, PUMP_LIKE]
  );
  await syncPumpEcStatus(itemId);
}

export async function saveReadyLots(
  itemId: string,
  lots: { status: string; ready_date: string | null; qty?: number | null }[],
  // Who made the change, for the lots' history.
  actor?: { id: string; role: string }
): Promise<{ flagged: number; lotsChanged: boolean }> {
  if (!UUID_RE.test(itemId)) return { flagged: 0, lotsChanged: false };
  // A Fully ready lot may have no date: stored as none, not as "".
  lots = lots.map((l) => ({ status: l.status, ready_date: l.ready_date || null, qty: l.qty ?? null }));
  // Packed lots Planning changed: Assembly & Packing re-checks them.
  let flagged = 0;
  // A lot Assembly had recorded on, its quantity changed or removed: newly flagged on the SO.
  let lotsChanged = false;
  await withTransaction(async (c) => {
    // Lot by lot in place, so what Assembly & Packing recorded against a lot
    // (its packing date) stays with it; a lot whose status changes carries
    // its packing status along.
    const existing = await c.query<{ id: string; status: string | null; ready_date: string | null; qty: number | null; asm: number }>(
      `SELECT id, status, to_char(ready_date, 'YYYY-MM-DD') AS ready_date, qty,
              (SELECT COALESCE(sum(la.qty), 0)::int FROM order_lot_assembly la WHERE la.lot_row_id = rl.id) AS asm
         FROM order_ready_lots rl WHERE item_id = $1 ORDER BY seq`,
      [itemId]
    );
    // Assembly recorded on a lot whose quantity Planning now changes, or which
    // it removes: the SO is flagged, for Assembly to start afresh or keep it
    // (lib/assembly lotAssemblyClashes; a lot added, or only its status or
    // date changed, is not).
    const clashes = existing.rows.flatMap((was, i) => {
      if (was.asm <= 0) return [];
      const lot = lots[i];
      if (!lot) return [`Lot ${i + 1} removed (${was.asm} assembled)`];
      return (lot.qty ?? 0) !== (was.qty ?? 0) ? [`Lot ${i + 1}: ${was.qty ?? 0} → ${lot.qty ?? 0} (${was.asm} assembled)`] : [];
    });
    if (clashes.length) {
      const r = await c.query<{ fresh: boolean }>(
        `WITH old AS (SELECT o.id, o.lots_changed_at FROM orders o JOIN order_items it ON it.order_id = o.id WHERE it.id = $1 FOR UPDATE OF o)
         UPDATE orders o
            SET lots_changed_note = CASE WHEN o.lots_changed_at IS NULL OR o.lots_changed_note IS NULL
                                         THEN (SELECT COALESCE(ec_no, 'EC') FROM order_items WHERE id = $1) || ': ' || $2
                                         ELSE o.lots_changed_note || E'\n' || (SELECT COALESCE(ec_no, 'EC') FROM order_items WHERE id = $1) || ': ' || $2 END,
                lots_changed_at = now(),
                lots_changed_by = COALESCE((SELECT full_name FROM users WHERE id = $3::uuid), o.lots_changed_by)
           FROM old
          WHERE o.id = old.id
      RETURNING old.lots_changed_at IS NULL OR old.lots_changed_at < now() - interval '10 minutes' AS fresh`,
        [itemId, clashes.join("; "), actor?.id ?? null]
      );
      lotsChanged = r.rows[0]?.fresh === true;
    }
    // What changed, lot by lot, into the history.
    const log = (
      lotNo: number,
      action: "added" | "changed" | "removed",
      now: { status: string | null; ready_date: string | null },
      prev: { status: string | null; ready_date: string | null } | null
    ) =>
      c.query(
        `INSERT INTO order_ready_lot_history
           (item_id, lot_no, action, status, ready_date, prev_status, prev_ready_date,
            changed_by, changed_by_role)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          itemId,
          lotNo,
          action,
          now.status,
          now.ready_date,
          prev?.status ?? null,
          prev?.ready_date ?? null,
          actor?.id ?? null,
          actor?.role ?? null,
        ]
      );
    for (let i = 0; i < Math.max(lots.length, existing.rows.length); i++) {
      const was = existing.rows[i];
      const lot = lots[i];
      if (lot && !was) await log(i + 1, "added", lot, null);
      else if (!lot && was) await log(i + 1, "removed", was, was);
      else if (lot && was && (lot.status !== was.status || lot.ready_date !== was.ready_date)) {
        await log(i + 1, "changed", lot, was);
      }
    }
    // The SO's first lots (none on any EC yet) take its SO-wide To Be Dispatch
    // Date from before lot-wise dates (migration 0073); later ones do not.
    const firstLots =
      (
        await c.query<{ first: boolean }>(
          `SELECT NOT EXISTS (SELECT 1 FROM order_ready_lots rl JOIN order_items oi ON oi.id = rl.item_id
                              WHERE oi.order_id = (SELECT order_id FROM order_items WHERE id = $1)) AS first`,
          [itemId]
        )
      ).rows[0]?.first === true;
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      const id = existing.rows[i]?.id;
      if (id) {
        // A lot already packed that Planning changes: flagged, with what changed,
        // until Assembly & Packing confirms the packing or packs it again.
        const upd = await c.query<{ flagged: boolean }>(
          `WITH old AS (SELECT * FROM order_ready_lots WHERE id = $1)
           UPDATE order_ready_lots rl
              SET status = $2, ready_date = $3::date, qty = $4::int,
                  packing_status = CASE WHEN rl.packed_date IS NULL THEN NULL
                                        WHEN $2 = 'Fully ready' THEN 'Fully packed'
                                        ELSE 'Partially packed' END,
                  recheck_at = CASE WHEN chg.changed THEN now() ELSE rl.recheck_at END,
                  recheck_note = CASE WHEN chg.changed THEN chg.note ELSE rl.recheck_note END
             FROM old,
                  LATERAL (SELECT old.packed_date IS NOT NULL
                                  AND (old.status IS DISTINCT FROM $2 OR old.ready_date IS DISTINCT FROM $3::date
                                       OR old.qty IS DISTINCT FROM $4::int) AS changed,
                                  concat_ws(' · ',
                                    CASE WHEN old.status IS DISTINCT FROM $2 THEN COALESCE(old.status, '—') || ' → ' || COALESCE($2, '—') END,
                                    CASE WHEN old.ready_date IS DISTINCT FROM $3::date
                                         THEN 'ready ' || COALESCE(to_char(old.ready_date, 'DD Mon'), '—') || ' → ' || COALESCE(to_char($3::date, 'DD Mon'), '—') END,
                                    CASE WHEN old.qty IS DISTINCT FROM $4::int
                                         THEN 'qty ' || COALESCE(old.qty::text, '—') || ' → ' || COALESCE($4::int::text, '—') END) AS note) chg
            WHERE rl.id = $1
        RETURNING chg.changed AS flagged`,
          [id, lot.status, lot.ready_date, lot.qty ?? null]
        );
        if (upd.rows[0]?.flagged) flagged++;
      } else {
        await c.query(
          // A pump lot is always aligned (Assembly says what it covers). Its To
          // Be Dispatch Date: the lot's, where the SO's other ECs of its kind
          // have it dated (lot n is every EC's n-th row); the SO's first lots,
          // its SO-wide date from before; else none until Central sets it.
          `INSERT INTO order_ready_lots (item_id, status, ready_date, qty, final_alignment, final_dispatch_target_date, final_dispatch_target_by)
           SELECT $1, $2, $3, $4, CASE WHEN it.item_type IN ('Pump', 'ROLB') THEN 'Yes' END, t.d, t.by
             FROM order_items it
             LEFT JOIN LATERAL (
                  SELECT c.d, c.by FROM (
                    SELECT x.d, x.by, 1 AS pri FROM (
                      SELECT rl.final_dispatch_target_date AS d, rl.final_dispatch_target_by AS by,
                             row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq) AS n
                        FROM order_ready_lots rl JOIN order_items oi ON oi.id = rl.item_id
                       WHERE oi.order_id = it.order_id AND oi.id <> it.id
                         AND (oi.item_type IN ('Pump', 'ROLB')) = (it.item_type IN ('Pump', 'ROLB'))) x
                     WHERE x.n = $5 AND x.d IS NOT NULL
                    UNION ALL
                    SELECT o.final_dispatch_target_date, o.final_dispatch_target_by, 2 FROM orders o
                     WHERE o.id = it.order_id AND $6::boolean AND o.final_dispatch_target_date IS NOT NULL) c
                  ORDER BY c.pri, c.d LIMIT 1) t ON true
            WHERE it.id = $1`,
          [itemId, lot.status, lot.ready_date, lot.qty ?? null, i + 1, firstLots]
        );
      }
    }
    const extra = existing.rows.slice(lots.length).map((r) => r.id);
    if (extra.length > 0) {
      await c.query(`DELETE FROM order_ready_lots WHERE id = ANY($1::uuid[])`, [extra]);
    }
    await syncPackedFromLots(c, itemId);
    const last = lots[lots.length - 1];
    if (last) {
      // Fully ready with no date of its own: the readiness date stays the last
      // one given — an earlier lot's, or the EC's own while it was In plan —
      // and remembers which status it belongs to.
      let date = last.ready_date;
      let dateStatus: string | null = null;
      if (!date && last.status === "Fully ready") {
        const earlier = [...lots.slice(0, -1)].reverse().find((l) => l.ready_date);
        if (earlier) {
          date = earlier.ready_date;
          dateStatus = earlier.status;
        } else {
          const cur = await c.query<{ status: string | null; ready_date: string | null; date_status: string | null }>(
            `SELECT actual_spare_status AS status,
                    to_char(planning_readiness_date, 'YYYY-MM-DD') AS ready_date,
                    readiness_date_status AS date_status
               FROM order_planning WHERE item_id = $1`,
            [itemId]
          );
          const was = cur.rows[0];
          if (was?.ready_date) {
            date = was.ready_date;
            dateStatus = was.status === "Fully ready" ? was.date_status : was.status;
          }
        }
      }
      // The SO's status is its latest lot's, In plan included (on a pump EC
      // too, where it is the SO's readiness; Actual Pump Status stays the EC's
      // own). Assembly reads the lots themselves, so a ready earlier lot is
      // still worked on.
      await c.query(
        `INSERT INTO order_planning (item_id, actual_spare_status, planning_readiness_date, readiness_date_status)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (item_id) DO UPDATE
            SET actual_spare_status = EXCLUDED.actual_spare_status,
                planning_readiness_date = EXCLUDED.planning_readiness_date,
                readiness_date_status = EXCLUDED.readiness_date_status`,
        [itemId, last.status, date, dateStatus]
      );
    }
  });
  // The lots decide how much is packed and sent: the dispatch status follows.
  await recomputeDispatchStatusForItem(itemId);
  return { flagged, lotsChanged };
}

/**
 * A Spare SO is planned as one, so an EC added to it takes the SO's planning
 * from the Spare ECs already there (the one Planning saved last): status,
 * readiness date, readiness remarks and the readiness lots. Packing is not
 * copied — Assembly & Packing has not packed the new EC. Returns whether
 * anything was copied.
 */
export async function inheritSparePlanning(
  itemId: string,
  actor?: { id: string; role: string }
): Promise<boolean> {
  if (!UUID_RE.test(itemId)) return false;
  const lead = await query<{
    item_id: string;
    status: string | null;
    ready_date: string | null;
    remarks: string | null;
    date_status: string | null;
  }>(
    `SELECT p.item_id, p.actual_spare_status AS status,
            to_char(p.planning_readiness_date, 'YYYY-MM-DD') AS ready_date,
            p.spare_readiness_remarks AS remarks,
            p.readiness_date_status AS date_status
       FROM order_items me
       JOIN orders o ON o.id = me.order_id
       JOIN order_items s ON s.order_id = me.order_id AND s.id <> me.id
       JOIN order_planning p ON p.item_id = s.id
      WHERE me.id = $1
        AND ${spareEcSql("me", "o")}
        AND ${spareEcSql("s", "o")}
        AND (NULLIF(btrim(p.actual_spare_status), '') IS NOT NULL
             OR p.planning_readiness_date IS NOT NULL
             OR EXISTS (SELECT 1 FROM order_ready_lots l WHERE l.item_id = s.id))
      ORDER BY p.updated_at DESC NULLS LAST, s.seq
      LIMIT 1`,
    [itemId]
  );
  const from = lead.rows[0];
  if (!from) {
    // Nothing planned on this SO yet: a Spare starts at Date awaited.
    await query(
      `INSERT INTO order_planning (item_id, actual_spare_status)
       SELECT me.id, $2 FROM order_items me JOIN orders o ON o.id = me.order_id
        WHERE me.id = $1 AND ${spareEcSql("me", "o")}
       ON CONFLICT (item_id) DO UPDATE SET actual_spare_status = EXCLUDED.actual_spare_status
        WHERE NULLIF(btrim(order_planning.actual_spare_status), '') IS NULL`,
      [itemId, SPARE_PLANNING_START]
    );
    return false;
  }

  const lots = await query<{ status: string; ready_date: string }>(
    `SELECT status, to_char(ready_date, 'YYYY-MM-DD') AS ready_date
       FROM order_ready_lots WHERE item_id = $1 ORDER BY seq`,
    [from.item_id]
  );
  // The lots carry the status and date with them, and their own history.
  if (lots.rows.length > 0) await saveReadyLots(itemId, lots.rows, actor);
  await query(
    `INSERT INTO order_planning (item_id, actual_spare_status, planning_readiness_date, spare_readiness_remarks, readiness_date_status)
     VALUES ($1, $2, $3::date, $4, $5)
     ON CONFLICT (item_id) DO UPDATE
        SET actual_spare_status = EXCLUDED.actual_spare_status,
            planning_readiness_date = EXCLUDED.planning_readiness_date,
            spare_readiness_remarks = EXCLUDED.spare_readiness_remarks,
            readiness_date_status = EXCLUDED.readiness_date_status`,
    [itemId, from.status, from.ready_date, from.remarks, from.date_status]
  );
  if (lots.rows.length === 0 && actor) {
    await logReadinessChange(
      itemId,
      { status: null, ready_date: null },
      { status: from.status, ready_date: from.ready_date },
      actor
    );
  }
  await recomputeDispatchStatusForItem(itemId);
  return true;
}

/** The SO's lot numbers with something packed: the lots a packing slip may carry. */
export async function packedLotNumbers(orderId: string): Promise<number[]> {
  const r = await query<{ n: number }>(
    `SELECT DISTINCT y.n FROM (
       SELECT (row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq))::int AS n, rl.packed_date
         FROM order_ready_lots rl JOIN order_items it ON it.id = rl.item_id
        WHERE it.order_id = $1) y
      WHERE y.packed_date IS NOT NULL`,
    [orderId]
  );
  return r.rows.map((x) => x.n);
}

/**
 * What stops these lot rows being un-packed: a lot that would then have nothing
 * packed while a packing slip names it. Take it off the slip first. Null when
 * nothing does. A lot not packed to begin with is no business of this.
 */
export async function unpackBlockedBySlip(orderId: string, clearingRowIds: string[]): Promise<string | null> {
  const ids = clearingRowIds.filter((id) => UUID_RE.test(id));
  if (!UUID_RE.test(orderId) || ids.length === 0) return null;
  const r = await query<{ n: number; slip: string | null }>(
    `WITH lots AS (
       SELECT rl.id, rl.packed_date, (row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq))::int AS n
         FROM order_ready_lots rl JOIN order_items it ON it.id = rl.item_id
        WHERE it.order_id = $1),
     going AS (
       SELECT n FROM lots GROUP BY n
       HAVING bool_or(id = ANY($2::uuid[]) AND packed_date IS NOT NULL)
          AND NOT bool_or(packed_date IS NOT NULL AND NOT (id = ANY($2::uuid[]))))
     SELECT g.n, ps.packing_slip_no AS slip
       FROM going g
       JOIN order_packing_slips ps ON ps.order_id = $1 AND ps.kind = 'actual' AND g.n = ANY(ps.lot_nos)
      ORDER BY g.n, ps.seq
      LIMIT 1`,
    [orderId, ids]
  );
  const hit = r.rows[0];
  return hit ? `Lot ${hit.n} is on packing slip ${String(hit.slip ?? "").trim() || "(blank)"}. Take it off the slip before un-packing it.` : null;
}

/**
 * Record when Assembly & Packing packed each readiness lot of a Spare EC. The
 * packing status follows the lot: Partial ready → Partially packed, Fully
 * ready → Fully packed. Only the lots of this EC are touched.
 */
export async function saveLotPacking(
  itemId: string,
  entries: { id: string; packed_date: string; packing_plan_date?: string; packing_shift?: string; pdi?: string; recheck_ok?: boolean; packing_tat_reason?: string; packing_tat_remarks?: string }[],
  actor?: { id: string; role: string }
): Promise<void> {
  if (!UUID_RE.test(itemId)) return;
  await withTransaction(async (c) => {
    // The plan as it stood, to record what changed (Assembly & Packing's
    // packing date moves are kept like Planning's readiness date moves).
    const prev = await c.query<{ id: string; n: number; packing_plan_date: string | null; packing_shift: string | null; pdi: string | null }>(
      `SELECT id, (row_number() OVER (ORDER BY seq))::int AS n,
              to_char(packing_plan_date, 'YYYY-MM-DD') AS packing_plan_date, packing_shift, pdi
         FROM order_ready_lots WHERE item_id = $1`,
      [itemId]
    );
    const before = new Map(prev.rows.map((r) => [r.id, r]));
    const blank = (v: string | null | undefined) => (v ?? "").trim() || null;
    for (const e of entries) {
      if (!UUID_RE.test(e.id)) continue;
      const was = before.get(e.id);
      const plan = e.packing_plan_date !== undefined;
      await c.query(
        `UPDATE order_ready_lots
            SET packed_date = NULLIF($3, '')::date,
                packing_status = CASE WHEN NULLIF($3, '') IS NULL THEN NULL
                                      WHEN status = 'Fully ready' THEN 'Fully packed'
                                      ELSE 'Partially packed' END,
                packing_plan_date = CASE WHEN $4 THEN NULLIF($5, '')::date ELSE packing_plan_date END,
                packing_shift = CASE WHEN $4 THEN NULLIF($6, '') ELSE packing_shift END,
                pdi = CASE WHEN $4 THEN NULLIF($7, '') ELSE pdi END,
                -- Planning's change re-checked: confirmed, or the packing entered again.
                recheck_at = CASE WHEN $8 OR packed_date IS DISTINCT FROM NULLIF($3, '')::date THEN NULL ELSE recheck_at END,
                recheck_note = CASE WHEN $8 OR packed_date IS DISTINCT FROM NULLIF($3, '')::date THEN NULL ELSE recheck_note END,
                -- Packing's 24-hour TAT reason, when sent (a Spare's lots).
                packing_tat_reason = CASE WHEN $9 THEN NULLIF($10, '') ELSE packing_tat_reason END,
                packing_tat_remarks = CASE WHEN $9 THEN NULLIF($11, '') ELSE packing_tat_remarks END
          WHERE id = $1 AND item_id = $2`,
        [e.id, itemId, e.packed_date, plan, e.packing_plan_date ?? "", e.packing_shift ?? "", e.pdi ?? "", !!e.recheck_ok,
          e.packing_tat_reason !== undefined, e.packing_tat_reason ?? "", e.packing_tat_remarks ?? ""]
      );
      if (
        plan &&
        was &&
        (blank(was.packing_plan_date) !== blank(e.packing_plan_date) ||
          blank(was.packing_shift) !== blank(e.packing_shift) ||
          blank(was.pdi) !== blank(e.pdi))
      ) {
        await c.query(
          `INSERT INTO order_packing_plan_history
             (item_id, lot_id, lot_no, plan_date, prev_plan_date, shift, prev_shift, pdi, prev_pdi, changed_by, changed_by_role)
           VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9, $10, $11)`,
          [
            itemId, e.id, was.n,
            blank(e.packing_plan_date), blank(was.packing_plan_date),
            blank(e.packing_shift), blank(was.packing_shift),
            blank(e.pdi), blank(was.pdi),
            actor?.id ?? null, actor?.role ?? null,
          ]
        );
      }
    }
    await syncPackedFromLots(c, itemId);
  });
  await recomputeDispatchStatusForItem(itemId);
}

/**
 * A change to Planning's status or readiness date on an EC without lots — the
 * lots keep their own entries. Recorded as lot 0, action 'readiness'.
 */
export async function logReadinessChange(
  itemId: string,
  prev: { status: string | null; ready_date: string | null },
  now: { status: string | null; ready_date: string | null },
  actor: { id: string; role: string }
): Promise<void> {
  if (!UUID_RE.test(itemId)) return;
  if (prev.status === now.status && prev.ready_date === now.ready_date) return;
  await query(
    `INSERT INTO order_ready_lot_history
       (item_id, lot_no, action, status, ready_date, prev_status, prev_ready_date,
        changed_by, changed_by_role)
     VALUES ($1, 0, 'readiness', $2, $3, $4, $5, $6, $7)`,
    [itemId, now.status, now.ready_date, prev.status, prev.ready_date, actor.id, actor.role]
  );
}

/**
 * An SO's reps — its primary (orders.reps) and secondary reps, comma-separated
 * — for checking a Rep may see it (repMatches).
 */
export async function getOrderRep(orderId: string): Promise<string | null> {
  if (!UUID_RE.test(orderId)) return null;
  const r = await query<{ reps: string | null }>(
    `SELECT NULLIF(concat_ws(',', NULLIF(btrim(reps), ''), NULLIF(btrim(secondary_reps), '')), '') AS reps FROM orders WHERE id = $1`,
    [orderId]
  );
  return r.rows[0]?.reps ?? null;
}

/** Where a Spare's planning starts: no readiness date from Planning yet. */
export const SPARE_PLANNING_START = "Date awaited";

/** One change to an SO's readiness lots, as the history shows it. */
export type ReadyLotEvent = {
  lot_no: number;
  action: "added" | "changed" | "removed" | "readiness" | "recorded";
  status: string | null;
  ready_date: string | null;
  prev_status: string | null;
  prev_ready_date: string | null;
  changed_by_name: string | null;
  changed_by_role: string | null;
  changed_at: string;
};

/**
 * An SO's readiness-lot history, newest first. Planning edits an SO as one,
 * so the same change lands on every EC: it is shown once. A lot from before
 * the history was kept shows as "recorded" when it was made.
 */
export async function listReadyLotHistory(orderId: string): Promise<ReadyLotEvent[]> {
  if (!UUID_RE.test(orderId)) return [];
  const r = await query<ReadyLotEvent>(
    `WITH ev AS (
       SELECT DISTINCT ON (h.lot_no, h.action, h.status, h.ready_date, h.prev_status,
                           h.prev_ready_date, h.changed_by, date_trunc('minute', h.changed_at))
              h.lot_no, h.action, h.status, to_char(h.ready_date, 'YYYY-MM-DD') AS ready_date,
              h.prev_status, to_char(h.prev_ready_date, 'YYYY-MM-DD') AS prev_ready_date,
              u.full_name AS changed_by_name, h.changed_by_role, h.changed_at
         FROM order_ready_lot_history h
         JOIN order_items i ON i.id = h.item_id
         LEFT JOIN users u ON u.id = h.changed_by
        WHERE i.order_id = $1
        ORDER BY h.lot_no, h.action, h.status, h.ready_date, h.prev_status, h.prev_ready_date,
                 h.changed_by, date_trunc('minute', h.changed_at), h.changed_at
     ),
     before_history AS (
       -- Lots made before their history was kept: one entry each, on the first EC.
       -- As it stood before its first recorded change, where there is one.
       SELECT DISTINCT ON (x.n) x.n AS lot_no, 'recorded'::text AS action,
              COALESCE(fc.prev_status, x.status) AS status,
              COALESCE(fc.prev_ready_date, to_char(x.ready_date, 'YYYY-MM-DD')) AS ready_date,
              NULL::text AS prev_status, NULL::text AS prev_ready_date,
              NULL::text AS changed_by_name, NULL::text AS changed_by_role, x.created_at AS changed_at
         FROM (SELECT rl.*, row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq)::int AS n, it.seq AS ec_seq
                 FROM order_ready_lots rl JOIN order_items it ON it.id = rl.item_id
                WHERE it.order_id = $1) x
         LEFT JOIN LATERAL (SELECT ev.prev_status, ev.prev_ready_date FROM ev
                             WHERE ev.lot_no = x.n AND ev.action = 'changed'
                             ORDER BY ev.changed_at LIMIT 1) fc ON true
        WHERE NOT EXISTS (SELECT 1 FROM ev WHERE ev.lot_no = x.n AND ev.action = 'added')
        ORDER BY x.n, x.ec_seq
     ),
     plain_before AS (
       -- No lots and nothing recorded yet: where Planning stands now, on the first EC.
       SELECT 0 AS lot_no, 'recorded'::text AS action,
              COALESCE(NULLIF(pl.actual_spare_status, ''), NULLIF(pl.actual_pump_status, ''), pl.planning_status) AS status,
              to_char(pl.planning_readiness_date, 'YYYY-MM-DD') AS ready_date,
              NULL::text AS prev_status, NULL::text AS prev_ready_date,
              NULL::text AS changed_by_name, NULL::text AS changed_by_role,
              COALESCE(pl.updated_at, pl.created_at) AS changed_at
         FROM order_items it JOIN order_planning pl ON pl.item_id = it.id
        WHERE it.order_id = $1 AND pl.planning_readiness_date IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM ev)
          AND NOT EXISTS (SELECT 1 FROM before_history)
        ORDER BY it.seq
        LIMIT 1
     )
     SELECT lot_no, action, status, ready_date, prev_status, prev_ready_date,
            changed_by_name, changed_by_role, changed_at::text AS changed_at
       FROM (SELECT * FROM ev UNION ALL SELECT * FROM before_history
             UNION ALL SELECT * FROM plain_before) all_ev
      ORDER BY changed_at DESC, lot_no DESC`,
    [orderId]
  );
  return r.rows;
}

/**
 * Readiness histories for many SOs at once — the Planning PDF. Only SOs with
 * changes recorded are read; the rest have nothing to tell. A few at a time,
 * so a long queue does not flood the database.
 */
export async function listReadyLotHistories(orderIds: string[]): Promise<Map<string, ReadyLotEvent[]>> {
  const out = new Map<string, ReadyLotEvent[]>();
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return out;
  const r = await query<{ order_id: string }>(
    `SELECT DISTINCT it.order_id
       FROM order_items it
      WHERE it.order_id = ANY($1::uuid[])
        AND EXISTS (SELECT 1 FROM order_ready_lot_history h WHERE h.item_id = it.id)`,
    [ids]
  );
  const todo = r.rows.map((x) => x.order_id);
  for (let i = 0; i < todo.length; i += 8) {
    const batch = todo.slice(i, i + 8);
    const res = await Promise.all(batch.map((id) => listReadyLotHistory(id)));
    batch.forEach((id, k) => out.set(id, res[k]));
  }
  return out;
}

/**
 * A Spare EC is packed when a lot is Fully packed: its Actual Material Packing
 * Date is that lot's date — the one every "packed" check, alert and Dispatch's
 * ready shortlist already reads. With lots but none Fully packed, it is not
 * packed yet. An EC without lots is left alone.
 */
/**
 * A pump EC is packed once its lots have packed all of it: its Actual
 * Material Packing Date is then the last of those lots' packed dates, and
 * none until then. Lots without quantities leave it as the Spare rule set it.
 */
export async function syncPumpPackedDate(itemId: string): Promise<void> {
  if (!UUID_RE.test(itemId)) return;
  await query(
    `WITH l AS (
       SELECT COALESCE(sum(rl.qty) FILTER (WHERE rl.packed_date IS NOT NULL), 0) AS packed,
              max(rl.packed_date) AS last_packed,
              bool_or(rl.qty IS NOT NULL) AS named
         FROM order_ready_lots rl WHERE rl.item_id = $1
     )
     INSERT INTO order_assembly_dispatch (item_id, actual_packing_date)
     SELECT it.id, CASE WHEN COALESCE(it.quantity, 0) > 0 AND l.packed >= it.quantity THEN l.last_packed END
       FROM order_items it, l
      WHERE it.id = $1 AND it.item_type = ANY($2) AND l.named
     ON CONFLICT (item_id) DO UPDATE SET actual_packing_date = EXCLUDED.actual_packing_date`,
    [itemId, PUMP_LIKE]
  );
}

async function syncPackedFromLots(c: PoolClient, itemId: string): Promise<void> {
  await c.query(
    `WITH l AS (
       SELECT count(*) AS n,
              max(packed_date) FILTER (WHERE packing_status = 'Fully packed') AS packed
         FROM order_ready_lots WHERE item_id = $1
     )
     INSERT INTO order_assembly_dispatch (item_id, actual_packing_date)
     SELECT $1, l.packed FROM l WHERE l.n > 0
     ON CONFLICT (item_id) DO UPDATE SET actual_packing_date = EXCLUDED.actual_packing_date`,
    [itemId]
  );
}

/** Recompute the SO's accounts balance from order value and amount received. */
async function recomputeAccountsBalance(orderId: string): Promise<void> {
  if (!UUID_RE.test(orderId)) return;
  await query(
    `UPDATE order_accounts a
        SET balance_of_payment = ${ORDER_GROSS_INR_SQL("o")} - COALESCE(a.amount_received, 0)
       FROM orders o
      WHERE a.order_id = o.id AND o.id = $1`,
    [orderId]
  );
}

/** What Accounts records against one PI. */
export type PiPayment = {
  payment_status: string;
  confirmed_date: string;
  amount_received: string;
  hold_reason: string;
};

/**
 * Accounts records a payment against one PI, then the SO's Accounts row is
 * restated from its PIs (rollUpPiPayments).
 */
export async function savePiPayment(orderId: string, piId: string, p: PiPayment): Promise<boolean> {
  if (!UUID_RE.test(orderId) || !UUID_RE.test(piId)) return false;
  const r = await query<{ had: boolean }>(
    `WITH old AS (
       SELECT ${PI_PAID_SQL("b")} AS had FROM order_billing_docs b WHERE b.id = $1 AND b.order_id = $2
     )
     UPDATE order_billing_docs
        SET pi_payment_status = NULLIF($3, ''),
            pi_confirmed_date = NULLIF($4, '')::date,
            pi_amount_received = NULLIF($5, '')::numeric,
            pi_hold_reason = CASE WHEN $3 = $6 THEN NULLIF($7, '') END
      WHERE id = $1 AND order_id = $2
      RETURNING (SELECT had FROM old) AS had`,
    [piId, orderId, p.payment_status.trim(), p.confirmed_date.trim(), p.amount_received.trim(), PAYMENT_HOLD_VALUE, p.hold_reason.trim()]
  );
  if (!r.rowCount) return false;
  await rollUpPiPayments(orderId, !!r.rows[0]?.had && !paymentGiven(p));
  return true;
}

/** A payment line (PI or term line) carries a payment: a status, a confirmed date or an amount. */
const PI_PAID_SQL = (b: string) =>
  `(COALESCE(NULLIF(btrim(${b}.pi_payment_status), ''), ${b}.pi_confirmed_date::text, ${b}.pi_amount_received::text) IS NOT NULL)`;
const TERM_PAID_SQL = (t: string) =>
  `(COALESCE(NULLIF(btrim(${t}.term_payment_status), ''), ${t}.term_confirmed_date::text, ${t}.term_amount_received::text) IS NOT NULL)`;
const paymentGiven = (p: PiPayment) => !!(p.payment_status.trim() || p.confirmed_date.trim() || p.amount_received.trim());

/**
 * Accounts records a payment against a payment term line that has no PI yet.
 * Refused once the line has its PI — the payment then goes on the PI.
 */
export async function saveTermPayment(orderId: string, termId: string, p: PiPayment): Promise<boolean> {
  if (!UUID_RE.test(orderId) || !UUID_RE.test(termId)) return false;
  const r = await query<{ had: boolean }>(
    `WITH old AS (
       SELECT ${TERM_PAID_SQL("x")} AS had FROM order_payment_terms x WHERE x.id = $1 AND x.order_id = $2
     )
     UPDATE order_payment_terms t
        SET term_payment_status = NULLIF($3, ''),
            term_confirmed_date = NULLIF($4, '')::date,
            term_amount_received = NULLIF($5, '')::numeric,
            term_hold_reason = CASE WHEN $3 = $6 THEN NULLIF($7, '') END
      WHERE t.id = $1 AND t.order_id = $2
        AND NOT EXISTS (SELECT 1 FROM order_billing_docs b WHERE b.payment_term_id = t.id)
      RETURNING (SELECT had FROM old) AS had`,
    [termId, orderId, p.payment_status.trim(), p.confirmed_date.trim(), p.amount_received.trim(), PAYMENT_HOLD_VALUE, p.hold_reason.trim()]
  );
  if (!r.rowCount) return false;
  await rollUpPiPayments(orderId, !!r.rows[0]?.had && !paymentGiven(p));
  return true;
}

/**
 * Billing raised (or linked) a PI on a term line that already carries a
 * payment: the payment moves onto the PI, unless the PI has one of its own.
 */
export async function moveTermPaymentToPi(orderId: string, termId: string, piId: string): Promise<void> {
  if (!UUID_RE.test(orderId) || !UUID_RE.test(termId) || !UUID_RE.test(piId)) return;
  const moved = await query(
    `UPDATE order_billing_docs b
        SET pi_payment_status = t.term_payment_status, pi_confirmed_date = t.term_confirmed_date,
            pi_amount_received = t.term_amount_received, pi_hold_reason = t.term_hold_reason
       FROM order_payment_terms t
      WHERE b.id = $1 AND b.order_id = $3 AND t.id = $2 AND t.order_id = $3
        AND COALESCE(t.term_payment_status, t.term_confirmed_date::text, t.term_amount_received::text) IS NOT NULL
        AND COALESCE(b.pi_payment_status, b.pi_confirmed_date::text, b.pi_amount_received::text) IS NULL`,
    [piId, termId, orderId]
  );
  if (moved.rowCount) {
    await query(
      `UPDATE order_payment_terms SET term_payment_status = NULL, term_confirmed_date = NULL,
              term_amount_received = NULL, term_hold_reason = NULL WHERE id = $1`,
      [termId]
    );
    await rollUpPiPayments(orderId);
  }
}

/**
 * The SO's payment, worked out from its payment lines once any carries one —
 * each PI, and each term line with no PI yet: the amount received is their
 * sum, the confirmed date the latest, the hold reason each held line's. The
 * status is the latest payment's (piRollupStatus). An SO whose lines carry no
 * payment yet keeps what was recorded on the SO itself — unless a payment was
 * just taken off a line, or a line carrying one deleted (`paymentRemoved`):
 * with none left, the SO's payment is cleared too, not left as it was.
 */
export async function rollUpPiPayments(orderId: string, paymentRemoved = false): Promise<void> {
  if (!UUID_RE.test(orderId)) return;
  const pis = (
    await query<{ pi_no: string | null; status: string | null; date: string | null; amount: string | null; reason: string | null }>(
      `SELECT pi_no, NULLIF(btrim(pi_payment_status), '') AS status,
              to_char(pi_confirmed_date, 'YYYY-MM-DD') AS date, pi_amount_received::text AS amount,
              NULLIF(btrim(pi_hold_reason), '') AS reason
         FROM order_billing_docs WHERE order_id = $1
       UNION ALL
       -- A term line with no PI yet: its own payment, named after the term.
       SELECT concat_ws(' ', rtrim(rtrim(t.percent::text, '0'), '.') || '%', t.term),
              NULLIF(btrim(t.term_payment_status), ''), to_char(t.term_confirmed_date, 'YYYY-MM-DD'),
              t.term_amount_received::text, NULLIF(btrim(t.term_hold_reason), '')
         FROM order_payment_terms t
        WHERE t.order_id = $1
          AND NOT EXISTS (SELECT 1 FROM order_billing_docs b WHERE b.payment_term_id = t.id)`,
      [orderId]
    )
  ).rows;
  if (!pis.some((p) => p.status || p.date || p.amount)) {
    if (paymentRemoved) {
      await query(
        `UPDATE order_accounts
            SET payment_status = NULL, payment_confirmed_date = NULL, amount_received = NULL, hold_reason = NULL
          WHERE order_id = $1`,
        [orderId]
      );
      await recomputeAccountsBalance(orderId);
    }
    return;
  }

  const status = piRollupStatus(pis);
  const amounts = pis.map((p) => p.amount).filter((a): a is string => !!a);
  const received = amounts.length ? amounts.reduce((n, a) => n + Number(a), 0).toFixed(2) : null;
  const dates = pis.map((p) => p.date).filter((d): d is string => !!d).sort();
  const reasons = pis
    .filter((p) => p.status === PAYMENT_HOLD_VALUE && p.reason)
    .map((p) => (pis.length > 1 ? `PI ${p.pi_no ?? "—"}: ${p.reason}` : p.reason!))
    .join("; ");

  await query(
    `INSERT INTO order_accounts (order_id, payment_status, payment_confirmed_date, amount_received, hold_reason)
     VALUES ($1, $2, $3::date, $4::numeric, NULLIF($5, ''))
     ON CONFLICT (order_id) DO UPDATE SET
       payment_status = EXCLUDED.payment_status,
       payment_confirmed_date = EXCLUDED.payment_confirmed_date,
       amount_received = EXCLUDED.amount_received,
       hold_reason = EXCLUDED.hold_reason`,
    [orderId, status, dates.length ? dates[dates.length - 1] : null, received, reasons]
  );
  await recomputeAccountsBalance(orderId);
}

/**
 * The SO's payment status: the latest PI payment's — the PI with the latest
 * Payment Confirmed Date, else (none dated) the last PI given a status. A PI
 * on hold still puts the whole SO on hold, so the escalation is not lost
 * behind a later payment. PIs come in the order they were raised.
 */
export function piRollupStatus(pis: { status: string | null; date: string | null }[]): string | null {
  const withStatus = pis.filter((p) => p.status);
  if (withStatus.some((p) => p.status === PAYMENT_HOLD_VALUE)) return PAYMENT_HOLD_VALUE;
  if (!withStatus.length) return null;
  const dated = withStatus.filter((p) => p.date);
  if (dated.length) {
    // The last of the latest-dated, so a later PI wins a tie.
    const latest = dated.reduce((best, p) => (p.date! >= best.date! ? p : best));
    return latest.status;
  }
  return withStatus[withStatus.length - 1].status;
}

/** The reasons Accounts can put an SO on hold for, A–Z. */
export async function listAccountsHoldReasons(): Promise<string[]> {
  const r = await query<{ label: string }>(`SELECT label FROM accounts_hold_reasons ORDER BY lower(label)`);
  return r.rows.map((x) => x.label);
}

/** Add a reason to Accounts' list (a no-op when it is already there, in any case). */
export async function addAccountsHoldReason(label: string, by: string): Promise<string> {
  const clean = label.replace(/\s+/g, " ").trim();
  const existing = await query<{ label: string }>(
    `SELECT label FROM accounts_hold_reasons WHERE lower(label) = lower($1)`,
    [clean]
  );
  if (existing.rows[0]) return existing.rows[0].label;
  await query(`INSERT INTO accounts_hold_reasons (label, created_by) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [clean, by]);
  return clean;
}

/** Put an SO on Accounts hold, or lift it. Returns the status it had before. */
export async function setAccountsHold(
  orderId: string,
  hold: { status: "Hold" | "Clear"; reason: string; remarks: string }
): Promise<string | null> {
  if (!UUID_RE.test(orderId)) return null;
  const before = await query<{ status: string | null }>(
    `SELECT accounts_hold_status AS status FROM orders WHERE id = $1`,
    [orderId]
  );
  await query(
    `UPDATE orders
        SET accounts_hold_status = $2,
            accounts_hold_reason = CASE WHEN $2 = 'Hold' THEN NULLIF($3, '') END,
            -- Remarks on a Clear too.
            accounts_hold_remarks = NULLIF($4, ''),
            accounts_hold_at = CASE WHEN $2 = 'Hold' THEN COALESCE(CASE WHEN accounts_hold_status = 'Hold' THEN accounts_hold_at END, now()) END
      WHERE id = $1`,
    [orderId, hold.status, hold.reason.trim(), hold.remarks.trim()]
  );
  return before.rows[0]?.status ?? null;
}

/**
 * Whether the SO has payment lines — a PI or a payment term. Then Accounts
 * records against each line, not the SO.
 */
export async function orderHasPi(orderId: string): Promise<boolean> {
  if (!UUID_RE.test(orderId)) return false;
  const r = await query<{ has: boolean }>(
    `SELECT (EXISTS (SELECT 1 FROM order_billing_docs WHERE order_id = $1)
            OR EXISTS (SELECT 1 FROM order_payment_terms WHERE order_id = $1)) AS has`,
    [orderId]
  );
  return r.rows[0]?.has ?? false;
}

/**
 * The SO's value with GST, as orderValueWithGst: the INR value (a foreign
 * order's conversion) × (1 + the rate Accounts set, 18% when blank).
 */
/**
 * What Accounts counts payments against: the SO's (alias o) gross order value
 * in INR — its Gross Order Value (in INR whatever the order's currency), else
 * its order value with the SO's GST % (18% when none), taken to INR for a
 * foreign-currency order. Accounts sets no GST of its own.
 */
export const ORDER_GROSS_INR_SQL = (o: string): string => `round(
    COALESCE(${o}.taxable_value, ${o}.order_value * (1 + COALESCE(${o}.gst_percent, ${DEFAULT_GST_RATE}) / 100.0)
    * (CASE WHEN upper(COALESCE(${o}.order_currency, 'INR')) <> 'INR' AND COALESCE(${o}.order_value, 0) <> 0
            THEN COALESCE(${o}.order_value_inr / ${o}.order_value, 1) ELSE 1 END)), 2)`;

/** ORDER_GROSS_INR_SQL for a listed SO, given its order value in INR. */
export function grossInr(o: { taxable_value?: string | null; gst_percent?: string | null }, valueInr: number): number {
  const gross = o.taxable_value == null || o.taxable_value === "" ? NaN : Number(o.taxable_value);
  if (Number.isFinite(gross)) return gross;
  const gst = o.gst_percent == null || o.gst_percent === "" ? DEFAULT_GST_RATE : Number(o.gst_percent) || 0;
  return Math.round(valueInr * (1 + gst / 100) * 100) / 100;
}

// Which parent column each 1:many child hangs off: per-SO tables key on
// order_id, per-EC tables on item_id.
export const CHILD_PARENT_COLUMN: Record<ChildTable, "order_id" | "item_id"> = {
  order_payment_terms: "order_id",
  order_lots: "item_id",
  order_boi_items: "item_id",
  // Packing slips belong to the SO (an older slip may still name its EC).
  order_packing_slips: "order_id",
  order_drawing_revisions: "item_id",
  order_ready_lots: "item_id",
  order_billing_docs: "order_id",
  order_invoices: "order_id",
};

/**
 * Add a blank child row. `kind` is only meaningful for packing slips, where
 * Planning files 'tentative' rows and Packing files 'actual' ones.
 */
export async function addChildRow(
  table: ChildTable,
  parentId: string,
  kind?: string
): Promise<{ id: string } | null> {
  const keyCol = CHILD_PARENT_COLUMN[table];
  // A Spare is readied in at most three lots.
  if (table === "order_ready_lots") {
    const n = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM order_ready_lots WHERE item_id = $1`,
      [parentId]
    );
    if ((n.rows[0]?.n ?? 0) >= READY_LOT_LIMIT) return null;
  }
  // A drawing version: of a GAD, a Performance Curve or a purchase document, numbered on from
  // that document's last.
  if (table === "order_drawing_revisions") {
    const docType = kind === "Performance Curve" || isPurchaseDoc(kind) ? kind : "GAD";
    const res = await query<{ id: string }>(
      `INSERT INTO order_drawing_revisions (item_id, doc_type, revision_no)
       VALUES ($1, $2, (SELECT (count(*) + 1)::text FROM order_drawing_revisions
                         WHERE item_id = $1 AND doc_type = $2))
       RETURNING id`,
      [parentId, docType]
    );
    return res.rows[0] ?? null;
  }
  const useKind = table === "order_packing_slips" && kind;
  const result = await query<{ id: string }>(
    useKind
      ? `INSERT INTO ${table} (${keyCol}, kind) VALUES ($1, $2) RETURNING id`
      : `INSERT INTO ${table} (${keyCol}) VALUES ($1) RETURNING id`,
    useKind ? [parentId, kind] : [parentId]
  );
  const row = result.rows[0] ?? null;
  if (row && table === "order_invoices") await recomputeDispatchStatus(parentId);
  return row;
}

/**
 * Bulk-insert PI rows into an SO's Operation card (order_billing_docs), for
 * the PI Excel upload. Each row is a { pi_no, pi_date, pi_value }; blank dates
 * and values become NULL. Returns how many were inserted.
 */
/**
 * Insert PIs under an order, returning each new row's id and PI No. so the
 * caller can notify about them one by one.
 */
export async function insertBillingDocs(
  orderId: string,
  rows: { pi_no: string; pi_date: string | null; pi_value: string | null }[]
): Promise<{ id: string; pi_no: string }[]> {
  if (!UUID_RE.test(orderId) || rows.length === 0) return [];
  const inserted: { id: string; pi_no: string }[] = [];
  for (const r of rows) {
    const res = await query<{ id: string; pi_no: string }>(
      `INSERT INTO order_billing_docs (order_id, pi_no, pi_date, pi_value)
       VALUES ($1, $2, $3::date, $4::numeric)
       RETURNING id, pi_no`,
      [orderId, r.pi_no, r.pi_date, r.pi_value]
    );
    if (res.rows[0]) inserted.push(res.rows[0]);
  }
  return inserted;
}

/** Update a child row's fields, validated against the child schema. */
export async function updateChildRow(
  table: ChildTable,
  id: string,
  values: Record<string, string>
): Promise<void> {
  if (!UUID_RE.test(id)) return;
  const byColumn = new Map(CHILD_FIELDS[table].map((f) => [f.column, f]));
  const columns = Object.keys(values).filter((c) => {
    const f = byColumn.get(c);
    return f !== undefined && !f.computed && !f.readOnly;
  });
  if (columns.length > 0) {
    const coerced = columns.map((c) =>
      coerceField(byColumn.get(c)!.type, values[c])
    );
    const setClause = columns.map((c, i) => `${c} = $${i + 2}`).join(", ");
    await query(`UPDATE ${table} SET ${setClause} WHERE id = $1`, [id, ...coerced]);
  }
  // Invoiced quantity/value drives the SO's dispatch status.
  if (table === "order_invoices") {
    await recomputeDispatchStatusForInvoice(id);
  }
}

/**
 * Recompute an SO's dispatch status from its invoices:
 *   • no invoice started            → Pending
 *   • invoiced qty AND value reach the SO's → Fully dispatch
 *   • otherwise (partially invoiced) → LOT dispatch
 *
 * Note: the ops spec writes "invoice > SO → Lot dispatch", which reads as a
 * typo — a lot (partial) dispatch is when the invoice falls SHORT of the SO.
 * Implemented as partial → LOT dispatch.
 */
export async function recomputeDispatchStatus(orderId: string): Promise<void> {
  if (!UUID_RE.test(orderId)) return;
  // An SO with packing slips is dispatched slip by slip: nothing sent yet is
  // Pending; everything packed and every slip sent is Fully dispatched;
  // anything in between — a partly packed SO, or slips still waiting — is a
  // Lot dispatch. An SO without slips keeps the older reading off its
  // invoices' quantity and value.
  await query(
    `UPDATE orders o
        SET invoice_dispatch_status = CASE
              WHEN EXISTS (SELECT 1 FROM order_packing_slips s WHERE s.order_id = o.id AND s.kind = 'actual') THEN
                CASE
                  WHEN NOT EXISTS (${SENT_SLIPS_SQL("o")}) THEN 'Pending'
                  WHEN ${SO_FULLY_PACKED_SQL("o")}
                   AND NOT EXISTS (SELECT 1 FROM order_packing_slips s
                                    WHERE s.order_id = o.id AND s.kind = 'actual'
                                      AND NOT EXISTS (${SENT_SLIPS_SQL("o")} AND l.packing_slip_id = s.id))
                   -- A Spare's readiness lots: every packed lot must be on a
                   -- slip that has gone out — packing a lot never makes the
                   -- SO Fully dispatched by itself.
                   AND NOT EXISTS (${UNSENT_PACKED_LOT_SQL("o")})
                    THEN 'Fully dispatch'
                  -- Lots have gone and a numbered slip filed since waits to go.
                  WHEN EXISTS (SELECT 1 FROM order_packing_slips s
                                WHERE s.order_id = o.id AND s.kind = 'actual'
                                  AND NULLIF(btrim(s.packing_slip_no), '') IS NOT NULL
                                  AND NOT EXISTS (${SENT_SLIPS_SQL("o")} AND l.packing_slip_id = s.id))
                    THEN ${lit(LOT_DISPATCH_PENDING)}
                  ELSE 'LOT dispatch'
                END
              WHEN inv.n IS NULL OR inv.n = 0 THEN 'Pending'
              WHEN COALESCE(inv.qty, 0) >= COALESCE(o.total_quantity, 0)
               AND COALESCE(inv.val, 0) >= COALESCE(o.order_value, 0)
                THEN 'Fully dispatch'
              ELSE 'LOT dispatch'
            END
       FROM (
         -- Count a dispatch once it has gone out: its invoice or challan
         -- filled (Challan orders carry challan_value, not invoice_no/qty/
         -- value) and its Dispatch step too. Only those count to the totals.
         SELECT COUNT(*) FILTER (WHERE ${DISPATCHED("iv")}) AS n,
                SUM(COALESCE(iv.invoice_quantity, iv.challan_quantity, iv.packing_quantity, 0)) FILTER (WHERE ${DISPATCHED("iv")}) AS qty,
                SUM(COALESCE(iv.invoice_value, iv.challan_value, 0)) FILTER (WHERE ${DISPATCHED("iv")}) AS val
           FROM order_invoices iv WHERE iv.order_id = $1
       ) inv
      WHERE o.id = $1`,
    [orderId]
  );
  // A Lot / Fully dispatched status carried in from the migration sheet (set
  // by no one) stands in for invoices not entered yet; the first real invoice
  // takes over. One set by hand stays until it is changed by hand.
  await query(
    `UPDATE orders o
        SET status_override = NULL, status_reason = NULL, status_diverted_to = NULL,
            status_set_at = now()
      WHERE o.id = $1
        AND o.status_override IN ('Fully dispatch', 'LOT dispatch')
        AND o.status_set_by IS NULL
        AND EXISTS (SELECT 1 FROM order_invoices i
                     WHERE i.order_id = o.id
                       AND (i.invoice_no IS NOT NULL OR i.challan_no IS NOT NULL
                            OR i.invoice_date IS NOT NULL OR i.challan_date IS NOT NULL
                            OR i.invoice_value IS NOT NULL OR i.challan_value IS NOT NULL))`,
    [orderId]
  );
  // The stored status reads as the portal shows it: set by hand, else the invoices'.
  await query(
    `UPDATE orders SET dispatch_status = COALESCE(NULLIF(status_override, ''), invoice_dispatch_status, 'Pending') WHERE id = $1`,
    [orderId]
  );
}

/**
 * When Packing saves an actual packing slip, upsert a matching invoice row
 * for Billing (one invoice per slip). EC / Packing Slip No. / Packing Qty
 * are copied to the invoice as read-only display columns so Billing's
 * add-on header shows which slip they're invoicing. Subsequent packing-slip
 * saves re-sync those three columns; Billing's own invoice fields are
 * untouched. Returns the SO/EC/slip context (for the follow-on notification)
 * or null if the slip isn't 'actual'.
 */
export async function packingSlipReady(
  packingSlipId: string
): Promise<{
  order_id: string;
  ec_no: string | null;
  packing_slip_no: string | null;
  quantity: number | null;
} | null> {
  if (!UUID_RE.test(packingSlipId)) return null;
  const result = await query<{
    order_id: string;
    ec_no: string | null;
    packing_slip_no: string | null;
    quantity: number | null;
  }>(
    // No card is raised here any more: Dispatch raises its own, choosing the
    // slips it sends out. The slip only moves the dispatch status (it may
    // change what "all dispatched" means) and tells Dispatch it is ready.
    `SELECT ps.order_id,
            (SELECT it.ec_no FROM order_items it WHERE it.id = ps.item_id) AS ec_no,
            ps.packing_slip_no, ps.quantity
       FROM order_packing_slips ps
      WHERE ps.id = $1 AND ps.kind = 'actual'`,
    [packingSlipId]
  );
  const row = result.rows[0] ?? null;
  if (row) await recomputeDispatchStatus(row.order_id);
  return row;
}

/**
 * The order columns the section locks are judged on (lib/order-lock). Takes
 * an SO id, or a child row whose parent it resolves first, so an action can
 * check before it writes.
 */
export async function lockFactsForOrder(orderId: string): Promise<LockFacts | null> {
  if (!UUID_RE.test(orderId)) return null;
  const result = await query<LockFacts>(
    `SELECT ${AFTER_RECEIPT_ONLY} AS after_receipt_only, bill_type, status_override
       FROM orders o WHERE o.id = $1`,
    [orderId]
  );
  return result.rows[0] ?? null;
}

export type OrderStatusState = {
  so_no: string | null;
  sl_no: number;
  status_override: string | null;
  dispatch_status: string | null;
};

/** What an order's status stands at before a change: set, and from invoices. */
export async function getOrderStatusState(orderId: string): Promise<OrderStatusState | null> {
  if (!UUID_RE.test(orderId)) return null;
  const r = await query<OrderStatusState>(
    `SELECT so_no, sl_no::int AS sl_no, status_override,
            COALESCE(invoice_dispatch_status, dispatch_status) AS dispatch_status
       FROM orders WHERE id = $1`,
    [orderId]
  );
  return r.rows[0] ?? null;
}

/**
 * Set — or with null, clear — the status Central Visibility gives an order.
 * Cleared, the status follows the invoices again. The reason and the
 * diverted-to note belong to the setting, so clearing clears them too. The
 * stored dispatch_status follows it, either way.
 */
export async function setOrderStatus(input: {
  orderId: string;
  status: string | null;
  reason: string | null;
  divertedTo: string | null;
  actorId: string;
}): Promise<void> {
  if (!UUID_RE.test(input.orderId)) return;
  await query(
    `UPDATE orders
        SET status_override    = $2,
            status_reason      = CASE WHEN $2::text IS NULL THEN NULL ELSE $3 END,
            status_diverted_to = CASE WHEN $2::text = 'Diverted' THEN $4 ELSE NULL END,
            status_set_at      = now(),
            status_set_by      = $5,
            invoice_dispatch_status = COALESCE(invoice_dispatch_status, CASE WHEN status_override IS NULL THEN dispatch_status END),
            dispatch_status    = COALESCE($2::text, invoice_dispatch_status, CASE WHEN status_override IS NULL THEN dispatch_status END, 'Pending')
      WHERE id = $1`,
    [input.orderId, input.status, input.reason, input.divertedTo, input.actorId]
  );
}

/**
 * Work out a USD order's INR value: its USD value × the rate kept on the
 * order, or — for an order not yet converted — today's rate, which is then
 * kept with it, so a later change of rate never re-prices an older order. An
 * order not in USD carries neither. Without a rate set yet, a USD order is
 * left as it is. A Challan is set to 0 INR first. Writes only when something changes.
 */
export async function applyUsdConversion(orderId: string, rate: number | null): Promise<void> {
  if (!UUID_RE.test(orderId)) return;
  // A Spare has no bought-out items and no quality documents.
  await query(
    `UPDATE orders SET boi = 'No', qc_required = 'No'
      WHERE id = $1 AND order_type = 'Spare'
        AND (boi IS DISTINCT FROM 'No' OR qc_required IS DISTINCT FROM 'No')`,
    [orderId]
  );
  // A Challan carries no value: 0 INR, whatever was typed.
  await query(
    `UPDATE orders
        SET order_value = 0, order_currency = 'INR', order_value_inr = NULL, order_fx_rate = NULL
      WHERE id = $1 AND bill_type = 'Challan'
        AND (order_value IS DISTINCT FROM 0 OR COALESCE(order_currency, '') <> 'INR'
             OR order_value_inr IS NOT NULL OR order_fx_rate IS NOT NULL)`,
    [orderId]
  );
  await query(
    `WITH next AS (
       SELECT o.id,
              CASE WHEN upper(COALESCE(o.order_currency, '')) = 'USD'
                   THEN COALESCE(o.order_fx_rate, $2::numeric) END AS fx,
              o.order_value, o.order_currency, o.order_value_inr AS inr_now,
              o.order_fx_rate AS fx_now,
              o.taxable_value AS gross_now, o.gross_value_usd AS usd_now,
              round(o.order_value * (1 - COALESCE(o.discount_percent, 0) / 100.0)
                                  * (1 + COALESCE(o.packing_forwarding_percent, 0) / 100.0)
                                  * (1 + COALESCE(o.gst_percent, 0) / 100.0), 2) AS worked
         FROM orders o WHERE o.id = $1
     ),
     calc AS (
       SELECT id, fx, fx_now, inr_now, gross_now, usd_now,
              CASE WHEN upper(COALESCE(order_currency, '')) <> 'USD' THEN NULL
                   WHEN order_value IS NULL OR fx IS NULL THEN inr_now
                   ELSE round(order_value * fx, 2) END AS inr,
              -- USD: its gross in USD, and Gross Order Value that in INR at its
              -- rate. Back from USD: Gross Order Value is the figures again.
              -- Anything else keeps its Gross Order Value, typed over or not.
              CASE WHEN upper(COALESCE(order_currency, '')) = 'USD' THEN worked END AS usd,
              CASE WHEN upper(COALESCE(order_currency, '')) = 'USD' THEN round(worked * fx, 2)
                   WHEN usd_now IS NOT NULL THEN worked
                   ELSE gross_now END AS gross
         FROM next
     )
     UPDATE orders o
        SET order_fx_rate = calc.fx, order_value_inr = calc.inr,
            gross_value_usd = calc.usd, taxable_value = calc.gross
       FROM calc
      WHERE o.id = calc.id
        AND (calc.fx IS DISTINCT FROM calc.fx_now OR calc.inr IS DISTINCT FROM calc.inr_now
             OR calc.usd IS DISTINCT FROM calc.usd_now OR calc.gross IS DISTINCT FROM calc.gross_now)`,
    [orderId, rate]
  );
  // A new INR figure (or a Challan's 0) moves what the payments count against.
  await recomputeAccountsBalance(orderId);
}

/** The lock facts of the order an EC belongs to. */
export async function lockFactsForItem(itemId: string): Promise<LockFacts | null> {
  if (!UUID_RE.test(itemId)) return null;
  const r = await query<{ order_id: string }>(
    `SELECT order_id FROM order_items WHERE id = $1`,
    [itemId]
  );
  return r.rows[0] ? lockFactsForOrder(r.rows[0].order_id) : null;
}

export async function lockFactsForChild(
  table: ChildTable,
  childId: string
): Promise<LockFacts | null> {
  const orderId = await getChildOrderId(table, childId);
  return orderId ? lockFactsForOrder(orderId) : null;
}

/** Look up an SO's display label (so_no, falling back to #sl_no). */
export async function getOrderLabel(orderId: string): Promise<string | null> {
  if (!UUID_RE.test(orderId)) return null;
  const result = await query<{ so_no: string | null; sl_no: number }>(
    `SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`,
    [orderId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return row.so_no ?? `#${row.sl_no}`;
}

/**
 * For any child row: return its parent order_id (needed to notify + revalidate
 * even when the caller only has the child id).
 */
export async function getChildOrderId(
  table: ChildTable,
  id: string
): Promise<string | null> {
  if (!UUID_RE.test(id)) return null;
  const parent = CHILD_PARENT_COLUMN[table];
  if (parent === "order_id") {
    const result = await query<{ order_id: string }>(
      `SELECT order_id FROM ${table} WHERE id = $1`,
      [id]
    );
    return result.rows[0]?.order_id ?? null;
  }
  const result = await query<{ order_id: string }>(
    `SELECT it.order_id
       FROM ${table} t JOIN order_items it ON it.id = t.item_id
      WHERE t.id = $1`,
    [id]
  );
  return result.rows[0]?.order_id ?? null;
}

/** Recompute via an invoice id (resolves its SO first). */
async function recomputeDispatchStatusForInvoice(invoiceId: string): Promise<void> {
  const result = await query<{ order_id: string }>(
    `SELECT order_id FROM order_invoices WHERE id = $1`,
    [invoiceId]
  );
  const orderId = result.rows[0]?.order_id;
  if (orderId) await recomputeDispatchStatus(orderId);
}

/** Save an invoice's LR attachment bytes. */
export async function setInvoiceLrFile(
  invoiceId: string,
  file: { name: string; mimeType: string | null; size: number; data: Buffer }
): Promise<void> {
  if (!UUID_RE.test(invoiceId)) return;
  await query(
    `UPDATE order_invoices
        SET lr_file_name = $2, lr_mime_type = $3, lr_file_size = $4, lr_file_data = $5
      WHERE id = $1`,
    [invoiceId, file.name, file.mimeType, file.size, file.data]
  );
}

/** Fetch an invoice's LR attachment for download. */
export async function getInvoiceLrFile(
  invoiceId: string
): Promise<{ file_name: string; mime_type: string | null; file_data: Buffer } | null> {
  if (!UUID_RE.test(invoiceId)) return null;
  const result = await query<{
    lr_file_name: string | null;
    lr_mime_type: string | null;
    lr_file_data: Buffer | null;
  }>(
    `SELECT lr_file_name, lr_mime_type, lr_file_data FROM order_invoices WHERE id = $1`,
    [invoiceId]
  );
  const row = result.rows[0];
  if (!row?.lr_file_data || !row.lr_file_name) return null;
  return {
    file_name: row.lr_file_name,
    mime_type: row.lr_mime_type,
    file_data: row.lr_file_data,
  };
}

/** Delete a child row by id. */
export async function deleteChildRow(
  table: ChildTable,
  id: string
): Promise<void> {
  if (!UUID_RE.test(id)) return;
  if (table === "order_invoices") {
    // Capture the SO before the row goes, then restate its dispatch status.
    const owner = await query<{ order_id: string }>(
      `SELECT order_id FROM order_invoices WHERE id = $1`,
      [id]
    );
    const orderId = owner.rows[0]?.order_id;
    await query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    if (orderId) await recomputeDispatchStatus(orderId);
    return;
  }
  // A PI or term line carrying a payment, deleted: the SO's payment is
  // worked out again from the lines left (cleared when none carries one).
  if (table === "order_billing_docs" || table === "order_payment_terms") {
    const paid = table === "order_billing_docs" ? PI_PAID_SQL("x") : TERM_PAID_SQL("x");
    const owner = await query<{ order_id: string; had: boolean }>(
      `SELECT x.order_id, ${paid} AS had FROM ${table} x WHERE x.id = $1`,
      [id]
    );
    await query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    const o = owner.rows[0];
    if (o?.had) await rollUpPiPayments(o.order_id, true);
    return;
  }
  // A slip gone changes what "every slip sent" means.
  const slipOrder = table === "order_packing_slips" ? await getChildOrderId(table, id) : null;
  await query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  if (slipOrder) await recomputeDispatchStatus(slipOrder);
}

/**
 * Delete an SO (cascades to its items, detail and lot rows), then close the
 * hole it leaves in the Sl. No. column — every order after it moves up one.
 */
export async function deleteOrder(id: string): Promise<void> {
  if (!UUID_RE.test(id)) return;
  await withTransaction(async (client) => {
    await client.query(SL_NO_LOCK);
    await client.query(`DELETE FROM orders WHERE id = $1`, [id]);
    await resequenceSerialNumbers(client);
  });
}

// ---------------------------------------------------------------------------
// QC documents (per EC)
// ---------------------------------------------------------------------------

// order_qc_documents: QC's own output (certs/reports), filled by QC.
// order_qc_requirement_documents: reference/requirement files Central
// Visibility uploads for QC to work from — the reverse direction.
export type QcDocTable = "order_qc_documents" | "order_qc_requirement_documents";

const QC_DOC_TABLES: readonly QcDocTable[] = [
  "order_qc_documents",
  "order_qc_requirement_documents",
];

// Table names are interpolated directly into SQL below (they can't be query
// params), so every entry point re-validates against this allow-list — the
// caller's TypeScript type isn't a guarantee once it crosses a Server Action.
function isQcDocTable(table: string): table is QcDocTable {
  return (QC_DOC_TABLES as readonly string[]).includes(table);
}

export type QcDocumentMeta = {
  id: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
  uploaded_at: string;
};

/** File counts keyed by item_id, for a QC document list view (no bytes). */
export async function listQcDocumentCounts(
  table: QcDocTable
): Promise<Record<string, number>> {
  if (!isQcDocTable(table)) return {};
  const result = await query<{ item_id: string; count: string }>(
    `SELECT item_id, COUNT(*)::text AS count
       FROM ${table}
      GROUP BY item_id`
  );
  return Object.fromEntries(result.rows.map((r) => [r.item_id, Number(r.count)]));
}

/** Attached documents for one EC item (metadata only, no bytes). */
export async function listQcDocuments(
  table: QcDocTable,
  itemId: string
): Promise<QcDocumentMeta[]> {
  if (!isQcDocTable(table) || !UUID_RE.test(itemId)) return [];
  const result = await query<QcDocumentMeta>(
    `SELECT id, file_name, mime_type, file_size,
            to_char(uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS uploaded_at
       FROM ${table}
      WHERE item_id = $1
      ORDER BY uploaded_at DESC`,
    [itemId]
  );
  return result.rows;
}

/** A single document's bytes, for download. Tries both QC document tables. */
export async function getQcDocumentFile(
  id: string
): Promise<{ file_name: string; mime_type: string | null; file_data: Buffer } | null> {
  if (!UUID_RE.test(id)) return null;
  for (const table of QC_DOC_TABLES) {
    const result = await query<{
      file_name: string;
      mime_type: string | null;
      file_data: Buffer;
    }>(`SELECT file_name, mime_type, file_data FROM ${table} WHERE id = $1`, [id]);
    if (result.rows[0]) return result.rows[0];
  }
  return null;
}

/** Attach one document to an EC item. */
export async function insertQcDocument(
  table: QcDocTable,
  itemId: string,
  file: { name: string; mimeType: string | null; size: number; data: Buffer }
): Promise<void> {
  if (!isQcDocTable(table) || !UUID_RE.test(itemId)) return;
  await query(
    `INSERT INTO ${table} (item_id, file_name, mime_type, file_size, file_data)
     VALUES ($1, $2, $3, $4, $5)`,
    [itemId, file.name, file.mimeType, file.size, file.data]
  );
}

/** Remove a document. */
export async function deleteQcDocument(table: QcDocTable, id: string): Promise<void> {
  if (!isQcDocTable(table) || !UUID_RE.test(id)) return;
  await query(`DELETE FROM ${table} WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------------------
// Dispatch register (per lot, per EC)
// ---------------------------------------------------------------------------

export type DispatchRegisterRow = {
  id: string;
  sl_no: number;
  so_no: string | null;
  ec_no: string | null;
  client_name: string | null;
  lot_no: string | null;
  lot_dispatch_date: string | null;
  invoice_date: string | null;
  dispatch_status: string | null;
};

/** Every dispatched lot (has a lot-wise dispatch date), for the register. */
export async function listDispatchRegister(): Promise<DispatchRegisterRow[]> {
  const result = await query<DispatchRegisterRow>(
    `SELECT o.id,
            o.sl_no::int AS sl_no,
            o.so_no,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            o.order_type,
            o.spare_type,
            it.ec_no,
            o.client_name,
            l.lot_no,
            to_char(l.lot_dispatch_date, 'YYYY-MM-DD') AS lot_dispatch_date,
            to_char(l.invoice_date, 'YYYY-MM-DD') AS invoice_date,
            ${DISPATCH_STATUS} AS dispatch_status
       FROM order_lots l
       JOIN order_items it ON it.id = l.item_id
       JOIN orders o ON o.id = it.order_id
      WHERE l.lot_dispatch_date IS NOT NULL
      ORDER BY l.lot_dispatch_date DESC, o.sl_no ASC`
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Dashboard overview (one row per EC)
// ---------------------------------------------------------------------------

export type OrderOverviewRow = {
  // The EC's id, or null on an order that has no ECs yet — those still get a
  // row so the pipeline can list the SO.
  id: string | null;
  order_id: string;
  sl_no: number;
  so_no: string | null;
  ec_no: string | null;
  item_type: string | null;
  client_name: string | null;
  client_code: string | null;
  industry_type: string | null;
  market_type: string | null;
  // Filter dimensions: who owns the order, where it is, and when it started.
  zone: string | null;
  reps: string | null;
  /** Secondary rep(s), comma-separated. */
  secondary_reps: string | null;
  order_type: string | null;
  bill_type: string | null;
  so_date: string | null;
  ec_date: string | null;
  order_value: string | null;
  /** order_value in INR — the conversion for a non-INR order. For totals. */
  order_value_inr: string | null;
  has_pi: boolean;
  /** Fully raised / Partially raised / Pending / N/A / Challan filed — see BILLING_STATE. */
  billing_state: string | null;
  payment_status: string | null;
  drg_status: string | null;
  boi: string | null;
  purchase_done: boolean;
  qc_submitted: boolean;
  qc_required: string | null;
  planning_status: string | null;
  /** Planning's own date for the EC: when it says it will be ready. */
  planning_readiness_date: string | null;
  // Assembly & Packing is per EC, like the four above it — the Departments
  // popup shows all five side by side, and the pipeline matches it.
  assembly_done: boolean;
  /** Where the EC stands for Assembly & Packing (see ASSEMBLY_STATE_SQL). */
  assembly_state: string | null;
  /** Packed for Dispatch's purposes — a packing slip filed, or an EC packed. */
  so_packed: boolean;
  dispatch_status: string | null;
  // Each department's own deadline, so the pipeline can show a status beside
  // the date it is being judged against. All live on the SO — one target
  // applies across every EC of the order.
  payment_terms: string | null;
  // True when every payment term is counted from receipt: no PI is due and
  // Accounts has nothing to confirm until the money arrives. See lib/dept-view.
  after_receipt_only: boolean;
  drg_target_date: string | null;
  /** Drawing's own readiness date; it is what Drawing is due by when set. */
  drg_readiness_date?: string | null;
  purchase_target_date: string | null;
  qc_doc_target_date: string | null;
  dispatch_team_target_date: string | null;
  dispatch_target_date: string | null;
  dispatch_target_revised_date: string | null;
  /** The EC's position on its SO; null on a bare SO row. */
  ec_seq?: number | null;
};

/**
 * One row per EC item with a representative status from each department.
 * order_value carries the SO value only on the SO's first EC (null on the
 * rest) so a "total order value" sum isn't inflated by multi-EC orders.
 */
/**
 * One pipeline row per EC (or a bare row for an SO with none): the columns
 * listOrdersOverview returns, as SQL, so the dashboard's pipeline can wrap the
 * same definition in its filter, its page and its counts.
 */
// A function rather than a constant: it quotes SQL fragments declared
// further down this module.
const overviewColumns = () => `it.id,
            o.id AS order_id,
            o.sl_no::int AS sl_no,
            o.so_no,
            it.ec_no,
            it.item_type,
            o.client_name,
            o.client_code,
            o.industry_type,
            o.market_type,
            o.zone,
            o.reps, o.secondary_reps,
            o.order_type,
            o.spare_type,
            o.bill_type,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date,
            -- Order value belongs to the SO, so it is printed once: on the
            -- first EC, or on the bare SO row when there are none.
            CASE WHEN it.seq IS NULL
                   OR it.seq = MIN(it.seq) OVER (PARTITION BY o.id)
                 THEN o.order_value::text END AS order_value,
            -- The same, in INR: a USD order counts at its conversion, so
            -- totals across orders add up in one currency.
            CASE WHEN it.seq IS NULL
                   OR it.seq = MIN(it.seq) OVER (PARTITION BY o.id)
                 THEN (${ORDER_VALUE_INR})::text END AS order_value_inr,
            -- Billing's progress: a PI with a number on it, or a challan.
            ${BILLING_RAISED} AS has_pi,
            ${BILLING_STATE} AS billing_state,
            a.payment_status,
            -- Drawing progress derives from the EC revision list: the
            -- furthest hand-off any revision has reached — approved, then
            -- issued to client, then issued to operations — else null.
            (SELECT CASE
                      WHEN bool_or(lower(coalesce(rv.approved,'')) = 'yes')
                        THEN 'Drg approved'
                      WHEN bool_or(lower(coalesce(rv.issued_to_client,'')) = 'yes')
                        THEN 'Drg. issued to Client'
                      WHEN bool_or(lower(coalesce(rv.issued_to_operations,'')) = 'yes')
                        THEN 'Drg. issued to Operations'
                      ELSE NULL
                    END
               FROM order_drawing_revisions rv WHERE rv.item_id = it.id AND rv.doc_type = 'GAD') AS drg_status,
            o.boi,
            (CASE
               WHEN COALESCE(o.boi, '') <> 'Yes' THEN true
               WHEN EXISTS (SELECT 1 FROM order_boi_items bi WHERE bi.item_id = it.id AND NOT ${boiReceivedSql("bi")}) THEN false
               ELSE true
             END) AS purchase_done,
            (qc.qc_doc_actual_date IS NOT NULL) AS qc_submitted,
            o.qc_required,
            -- Planning files its status on whichever of the three columns
            -- applies, so read them in the same order getOrderDeptStatus and
            -- the order-list filter do. Reading planning_status alone showed
            -- only the free-text one and missed both selects.
            COALESCE(NULLIF(pl.actual_pump_status, ''),
                     NULLIF(pl.actual_spare_status, ''),
                     NULLIF(pl.planning_status, '')) AS planning_status,
            to_char(pl.planning_readiness_date, 'YYYY-MM-DD') AS planning_readiness_date,
            (ad.actual_packing_date IS NOT NULL) AS assembly_done,
            CASE WHEN it.id IS NULL THEN NULL ELSE ${ASSEMBLY_STATE_SQL("it")} END AS assembly_state,
            ${SO_PACKED_SQL("o")} AS so_packed,
            ${DISPATCH_STATUS} AS dispatch_status,
            ${PAYMENT_TERMS_SQL("o")} AS payment_terms,
            ${AFTER_RECEIPT_ONLY} AS after_receipt_only,
            to_char(o.drg_target_date, 'YYYY-MM-DD') AS drg_target_date,
            to_char(o.drg_readiness_date, 'YYYY-MM-DD') AS drg_readiness_date,
            to_char(o.purchase_target_date, 'YYYY-MM-DD') AS purchase_target_date,
            to_char(o.qc_doc_target_date, 'YYYY-MM-DD') AS qc_doc_target_date,
            to_char(o.dispatch_team_target_date, 'YYYY-MM-DD') AS dispatch_team_target_date,
            to_char(o.dispatch_target_date, 'YYYY-MM-DD') AS dispatch_target_date,
            to_char(o.dispatch_target_revised_date, 'YYYY-MM-DD')
              AS dispatch_target_revised_date,
            it.seq::int AS ec_seq`;

const OVERVIEW_FROM = `FROM orders o
       LEFT JOIN order_items it             ON it.order_id = o.id
       LEFT JOIN order_billing b            ON b.order_id = o.id
       LEFT JOIN order_accounts a           ON a.order_id = o.id
       LEFT JOIN order_drawing dr           ON dr.item_id = it.id
       LEFT JOIN order_qc qc                ON qc.item_id = it.id
       LEFT JOIN order_planning pl          ON pl.item_id = it.id
       LEFT JOIN order_assembly_dispatch ad ON ad.item_id = it.id`;

export async function listOrdersOverview(
  // A department's own dashboard passes itself, so orders it has nothing to do
  // with are out of its rows and out of its figures. Omitted (Central, Admin)
  // returns every order.
  dept?: DeptKey
): Promise<OrderOverviewRow[]> {
  const result = await query<OrderOverviewRow>(
    `SELECT ${overviewColumns()}
       ${OVERVIEW_FROM}
      WHERE ${
        // Drawing's rows are ECs: a Spare EC is out, whatever the SO around it.
        dept === "drawing"
          ? `NOT (${spareEcSql("it", "o")}) AND ${orderOpenSql("o")} AND ${releasedSql("o")} AND NOT ${onlyBillingSql("o")}`
          : dept
            ? deptQueueSql(dept)
            : "TRUE"
      }
      ORDER BY o.sl_no ASC, it.seq ASC NULLS FIRST`
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Payment holds (SO level)
// ---------------------------------------------------------------------------

export type PaymentHoldRow = {
  id: string;
  sl_no: number;
  so_no: string | null;
  client_name: string | null;
  hold_reason: string | null;
  order_value: string | null;
  order_currency: string | null;
  discount_percent: string | null;
  packing_forwarding_percent: string | null;
  gst_percent: string | null;
  gross_value_usd: string | null;
  taxable_value: string | null;
};

/** Payment Holds show this many per page. */
export const HOLDS_PAGE_SIZE = 25;

/** One page of the SOs whose payment is on Hold (escalated to Central Visibility). */
export async function listPaymentHoldsPage(page: number): Promise<PageResult<PaymentHoldRow>> {
  const from = `FROM orders o
                 JOIN order_accounts a ON a.order_id = o.id
                WHERE lower(a.payment_status) = 'outstanding hold'
                  AND ${orderOpenSql("o")}`;
  return pageWithTotal(
    page,
    (p) =>
      query<PaymentHoldRow & { total_count: string }>(
        `SELECT o.id,
                o.sl_no::int AS sl_no,
                o.so_no,
                to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
                o.order_type,
                o.spare_type,
                o.client_name,
                o.order_value::text AS order_value,
                o.order_currency,
                o.discount_percent::text AS discount_percent,
                o.packing_forwarding_percent::text AS packing_forwarding_percent,
                o.gst_percent::text AS gst_percent,
                o.gross_value_usd::text AS gross_value_usd,
                o.taxable_value::text AS taxable_value,
                a.hold_reason,
                count(*) OVER ()::text AS total_count
           ${from}
          ORDER BY o.sl_no ASC, o.id ASC
          LIMIT $1 OFFSET $2`,
        [HOLDS_PAGE_SIZE, offsetFor(p, HOLDS_PAGE_SIZE)]
      ),
    async () => {
      const r = await query<{ count: string }>(`SELECT count(*)::text AS count ${from}`);
      return Number(r.rows[0]?.count ?? 0);
    },
    HOLDS_PAGE_SIZE
  );
}

// ---------------------------------------------------------------------------
// Department workspace queues
// ---------------------------------------------------------------------------

type ContextColumn = { column: string; type: string; from?: OrderTable };

function contextTypeCast(type: string): string {
  return type === "date" ? "date" : "text";
}

/**
 * SO-keyed workspace queue (Billing & Operations, Accounts): one row per SO
 * plus that section's fields. Date/number columns are returned as strings.
 */
export async function listOrdersForSection(
  table: OrderTable,
  contextColumns: ContextColumn[] = [],
  // When given, only these SOs are read — how the paged wrapper keeps the
  // query to one page instead of scanning the whole queue.
  orderIds?: string[]
): Promise<Row[]> {
  const section = SECTION_BY_TABLE.get(table);
  if (!section || section.scope !== "so" || table === "orders") return [];

  const detailSelects = section.fields
    .map((f) =>
      // Accounts: the balance as it stands — the value with GST less what came
      // in — even on an SO Accounts has not opened yet (no row stored).
      table === "order_accounts" && f.column === "balance_of_payment"
        ? `(${ORDER_GROSS_INR_SQL("o")} - COALESCE(d.amount_received, 0))::text AS balance_of_payment`
        : detailSelect("d", f)
    )
    .join(", ");

  const extraJoins = new Map<string, string>();
  const contextSelects = contextColumns
    .map((f) => {
      const from = f.from ?? "orders";
      if (from === "orders" && DROPPED_ORDER_COLUMNS.has(f.column)) {
        return `, NULL::${contextTypeCast(f.type)} AS ${f.column}`;
      }
      if (from === "orders" && f.column === "payment_terms") {
        return `, ${PAYMENT_TERMS_SQL("o")} AS payment_terms`;
      }
      // The Order Type brings the Spare Type (Retrofit shown under it).
      if (from === "orders" && f.column === "order_type") return ", o.order_type, o.spare_type";
      // Accounts: the order value to its gross (as Dispatch shows it), and the
      // gross in INR its balance counts against.
      if (f.column === "order_value_details") {
        return `, o.order_value::text AS order_value, o.order_currency,
                  o.discount_percent::text AS discount_percent,
                  o.packing_forwarding_percent::text AS packing_forwarding_percent,
                  o.gst_percent::text AS gst_percent, o.taxable_value::text AS taxable_value,
                  o.gross_value_usd::text AS gross_value_usd,
                  (${ORDER_GROSS_INR_SQL("o")})::text AS order_value_gst, NULL::text AS order_value_details`;
      }
      let alias: string;
      if (from === "orders") alias = "o";
      else if (from === table) alias = "d";
      else {
        alias = from;
        extraJoins.set(from, alias);
      }
      return f.type === "date"
        ? `, to_char(${alias}.${f.column}, 'YYYY-MM-DD') AS ${f.column}`
        : `, ${alias}.${f.column}`;
    })
    .join("");

  const extraJoinSql = [...extraJoins.entries()]
    .map(([t, a]) => `LEFT JOIN ${t} ${a} ON ${a}.order_id = o.id`)
    .join("\n       ");

  // Accounts sees FR (Challan) SOs too: its queue (deptQueueSql) decides which.
  const clauses: string[] = [];
  if (orderIds) clauses.push(`o.id = ANY($1)`);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  const result = await query<Row>(
    `SELECT o.id,
            o.sl_no::int AS sl_no,
            o.so_no,
            NULL::text AS ec_no,
            o.client_name,
            o.clearance_status, o.clearance_hold_reason, o.clearance_remarks,
            ${DISPATCH_STATUS} AS so_dispatch_status,
            o.version_no, o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks,
            -- Dispatch's Hold reason ("reason · remarks"), under Accounts' Dispatch Status.
            o.status_override, o.status_reason,
            -- Dispatch has it (a numbered packing slip): before that, Not at Dispatch yet.
            ${SO_REACHED_DISPATCH} AS in_dispatch,
            -- With the holds above, the SO's Order Status (Accounts' column).
            o.om_status,
            -- Central Visibility's To Be Dispatch Date and its lots' (every department's column).
            to_char(o.final_dispatch_target_date, 'YYYY-MM-DD') AS final_dispatch_target_date,
            ${lotTbdJsonSql("o")} AS lot_tbd,
            -- Accounts sees Dispatch's dispatches (read-only).
            ${table === "order_accounts" ? `${DISPATCH_INVOICES_SQL()}, o.bill_type AS dispatch_bill_type,` : ""}
            -- The order value's currency, shown beside it (Accounts).
            o.order_currency,
            -- Accounts: the payment term lines and the PI raised against each.
            ${table === "order_accounts" ? `COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', t.id, 'term', t.term, 'percent', t.percent::text,
                        'days', t.days, 'documents', t.documents,
                        'term_payment_status', t.term_payment_status,
                        'term_confirmed_date', to_char(t.term_confirmed_date, 'YYYY-MM-DD'),
                        'term_amount_received', t.term_amount_received::text,
                        'term_hold_reason', t.term_hold_reason) ORDER BY t.seq)
                      FROM order_payment_terms t WHERE t.order_id = o.id), '[]'::jsonb) AS term_lines,
            COALESCE((SELECT jsonb_agg(to_jsonb(pd) ORDER BY pd.seq)
                      FROM order_billing_docs pd WHERE pd.order_id = o.id), '[]'::jsonb) AS pi_docs,` : ""}
            -- What the payment terms say about whether this department
            -- still has anything to record here (lib/order-lock).
            ${AFTER_RECEIPT_ONLY} AS after_receipt_only${detailSelects ? `,\n            ${detailSelects}` : ""}${contextSelects}
       FROM orders o
       LEFT JOIN ${table} d ON d.order_id = o.id
       ${extraJoinSql}
       ${whereSql}
      ORDER BY o.sl_no ASC`,
    orderIds ? [orderIds] : []
  );
  return result.rows;
}

/**
 * Item-keyed workspace queue (Drawing, Purchase, QC, Planning, Assembly &
 * Dispatch): one row per EC joined to its parent SO plus that section's fields.
 * The row `id` is the item_id (edit target). Date/number columns are strings.
 */
export async function listItemsForSection(
  table: OrderTable,
  contextColumns: ContextColumn[] = [],
  // When given, only these SOs are read — how the paged wrapper keeps the
  // query to one page instead of scanning the whole queue.
  orderIds?: string[]
): Promise<Row[]> {
  const section = SECTION_BY_TABLE.get(table);
  if (!section || section.scope !== "item" || table === "order_items") return [];

  const detailSelects = section.fields.map((f) => detailSelect("d", f)).join(", ");

  // Context columns come from the item (it), the parent SO (o), the section
  // table (d), or another item-keyed detail table joined by its own alias.
  const extraJoins = new Map<string, string>();
  const contextSelects = contextColumns
    .map((f) => {
      const from = f.from ?? "order_items";
      if (from === "orders" && f.column === "payment_terms") {
        return `, ${PAYMENT_TERMS_SQL("o")} AS payment_terms`;
      }
      // The Order Type brings the Spare Type (Retrofit shown under it).
      if (from === "orders" && f.column === "order_type") return ", o.order_type, o.spare_type";
      let alias: string;
      if (from === "orders") alias = "o";
      else if (from === "order_items") alias = "it";
      else if (from === table) alias = "d";
      else {
        alias = from;
        extraJoins.set(from, alias);
      }
      return f.type === "date"
        ? `, to_char(${alias}.${f.column}, 'YYYY-MM-DD') AS ${f.column}`
        : `, ${alias}.${f.column}`;
    })
    .join("");

  const extraJoinSql = [...extraJoins.entries()]
    .map(([t, a]) => `LEFT JOIN ${t} ${a} ON ${a}.item_id = it.id`)
    .join("\n       ");

  // QC is involved only when the SO's Quality Required is Yes; Drawing not on
  // a Spare EC.
  const clauses: string[] = [];
  // (Quality's page reads its own SOs, Quality Yes or No: by id.)
  if (table === "order_qc" && !orderIds) {
    clauses.push(`o.qc_required = 'Yes'`);
  }
  if (deptForTable(table) === "drawing") {
    clauses.push(`NOT (${spareEcSql("it", "o")})`);
  }
  if (deptForTable(table) === "assembly") {
    clauses.push(SPARE_READY_FOR_ASSEMBLY("it"));
  }
  if (orderIds) clauses.push(`it.order_id = ANY($1)`);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  // Sections backed by a per-EC child list (Planning/Packing → packing slips)
  // carry those rows inline so the workspace can edit them without a round
  // trip. `client_type` rides along for the export-only column gate.
  // childKind is a schema constant, never user input — still pinned to the
  // known values so it can never widen what goes into the SQL text.
  const slipKind = section.childKind === "tentative" ? "tentative" : "actual";
  const childSelect =
    section.childTable === "order_packing_slips"
      ? `, o.market_type, o.packing_details_required,
         COALESCE((SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.seq)
                     FROM order_packing_slips ps
                    WHERE ps.item_id = it.id
                      AND ps.kind = '${slipKind}'),
                  '[]'::jsonb) AS child_rows`
      : section.childTable === "order_drawing_revisions"
        ? `, COALESCE((SELECT jsonb_agg(to_jsonb(rv) || jsonb_build_object('doc_count', (SELECT count(*) FROM order_drawing_documents dd WHERE dd.revision_id = rv.id)) ORDER BY rv.seq)
                         FROM order_drawing_revisions rv
                        WHERE rv.item_id = it.id),
                      '[]'::jsonb) AS child_rows,
           -- Part drawings, when Drawing has called the GAD Non Standard.
           (SELECT pl.part_drawing FROM order_planning pl WHERE pl.item_id = it.id) AS part_drawing,
           COALESCE((SELECT jsonb_agg(to_jsonb(pd) || ${PART_FILES_SQL} ORDER BY pd.seq)
                             FROM order_part_drawings pd WHERE pd.item_id = it.id), '[]'::jsonb) AS part_drawings`
        : "";
  // Quality: each EC's document links, its GAD versions and its part drawings.
  const qcSelect =
    table === "order_qc"
      ? `, COALESCE((SELECT jsonb_agg(jsonb_build_object('doc_type', ql.doc_type, 'link', ql.link, 'lot_id', ql.lot_id,
                     'submitted_date', to_char(ql.submitted_date, 'YYYY-MM-DD'), 'remarks', ql.remarks))
                     FROM order_qc_doc_links ql WHERE ql.item_id = it.id), '[]'::jsonb) AS qc_links,
         (${spareEcSql("it", "o")}) AS is_spare, o.qc_tpi, o.qc_required, o.qap_required_kinds,
         COALESCE((SELECT jsonb_agg(to_jsonb(rv) ORDER BY rv.seq)
                     FROM order_drawing_revisions rv
                    WHERE rv.item_id = it.id AND rv.doc_type = 'GAD'), '[]'::jsonb) AS gad_versions,
         (SELECT pl.part_drawing FROM order_planning pl WHERE pl.item_id = it.id) AS part_drawing,
         COALESCE((SELECT jsonb_agg(to_jsonb(pd) || ${PART_FILES_SQL} ORDER BY pd.seq)
                     FROM order_part_drawings pd WHERE pd.item_id = it.id), '[]'::jsonb) AS part_drawings`
      : "";
  const soChildSelect =
    section.soChild?.table === "order_packing_slips"
      ? `, o.market_type, o.packing_details_required,
         COALESCE((SELECT jsonb_agg(to_jsonb(ps) || jsonb_build_object('picture_links', ${SLIP_PICTURES_SQL("ps")}) ORDER BY ps.seq)
                     FROM order_packing_slips ps
                    WHERE ps.order_id = it.order_id
                      AND ps.kind = '${section.soChild.kind === "tentative" ? "tentative" : "actual"}'),
                  '[]'::jsonb) AS so_child_rows`
      : "";
  const readyLotsSelect =
    table === "order_planning" || table === "order_assembly_dispatch"
      ? `, COALESCE((SELECT jsonb_agg(to_jsonb(rl) || jsonb_build_object('plan_moves',
                       (SELECT count(*) FROM order_packing_plan_history ph
                         WHERE ph.lot_id = rl.id AND ph.prev_plan_date IS NOT NULL
                           AND ph.plan_date IS DISTINCT FROM ph.prev_plan_date),
                       -- A pump lot's assembly entries, EC by EC.
                       'asm', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', la.id, 'qty', la.qty,
                         'plan_date', la.plan_date, 'shift', la.shift, 'assembled_date', la.assembled_date) ORDER BY la.seq)
                       FROM order_lot_assembly la WHERE la.lot_row_id = rl.id), '[]'::jsonb)) ORDER BY rl.seq)
                     FROM order_ready_lots rl WHERE rl.item_id = it.id),
                  '[]'::jsonb) AS ready_lots${
           table === "order_planning"
             ? // …and where Assembly & Packing has got to on it, and the SO's packing slips.
               `, d.readiness_date_status, ${ASSEMBLY_STATE_SQL("it")} AS assembly_state,
                 -- A Spare's reason for its readiness date past 5 days (given on the list).
                 d.readiness_delay_reason, d.readiness_delay_other,
                 -- A Pump SO's reason for no readiness date 3 days after PPC (given on the list).
                 o.awaited_delay_reason, o.awaited_delay_other,
                 to_jsonb(it) - 'order_copy_file_data' AS ec,
                 -- The EC's GAD versions: Planning sees where it stands and,
                 -- once issued to them, its date and SharePoint link.
                 COALESCE((SELECT jsonb_agg(to_jsonb(rv) ORDER BY rv.seq)
                             FROM order_drawing_revisions rv
                            WHERE rv.item_id = it.id AND rv.doc_type = 'GAD'), '[]'::jsonb) AS gad_versions,
                 -- Part drawings: whether Drawing called the GAD Non Standard, and the parts.
                 d.part_drawing,
                 -- The parts the EC is short of.
                 COALESCE((SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.seq)
                             FROM order_part_shortages ps WHERE ps.item_id = it.id), '[]'::jsonb) AS part_shortages,
                 -- …and Planning's remarks on that shortage, one for the EC.
                 d.shortage_remarks,
                 -- Its bought-out items, as Purchase has them (Planning reads them).
                 COALESCE((SELECT jsonb_agg(to_jsonb(bi) ORDER BY bi.created_at)
                             FROM order_boi_items bi WHERE bi.item_id = it.id), '[]'::jsonb) AS boi_items,
                 COALESCE((SELECT jsonb_agg(to_jsonb(pd) || ${PART_FILES_SQL} ORDER BY pd.seq)
                             FROM order_part_drawings pd WHERE pd.item_id = it.id), '[]'::jsonb) AS part_drawings,
                 (SELECT to_char(pad.actual_packing_date, 'YYYY-MM-DD')
                    FROM order_assembly_dispatch pad WHERE pad.item_id = it.id) AS actual_packing_date,
                 COALESCE((SELECT jsonb_agg(jsonb_build_object(
                             'packing_slip_no', ps.packing_slip_no,
                             'packing_slip_date', to_char(ps.packing_slip_date, 'YYYY-MM-DD'),
                             'lot_nos', ps.lot_nos) ORDER BY ps.seq)
                             FROM order_packing_slips ps
                            WHERE ps.order_id = it.order_id AND ps.kind = 'actual'
                              AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL), '[]'::jsonb) AS so_slips`
             : // Assembly & Packing is overdue against Planning's readiness date.
               `, (SELECT to_char(rpl.planning_readiness_date, 'YYYY-MM-DD')
                    FROM order_planning rpl WHERE rpl.item_id = it.id) AS planning_readiness_date,
                 -- A pump: the EC itself, what Planning has ready on it and its
                 -- SO status there, and its assembly plan entries.
                 to_jsonb(it) - 'order_copy_file_data' AS ec,
                 (SELECT rpl.ready_qty FROM order_planning rpl WHERE rpl.item_id = it.id) AS ready_qty,
                 -- Planning changed lots Assembly had recorded on: the Lots dialog says so.
                 to_char(o.lots_changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS lots_changed_at,
                 o.lots_changed_by, o.lots_changed_note,
                 -- Its bought-out items, as Purchase has them (as on Planning).
                 COALESCE((SELECT jsonb_agg(to_jsonb(bi) ORDER BY bi.created_at)
                             FROM order_boi_items bi WHERE bi.item_id = it.id), '[]'::jsonb) AS boi_items,
                 (SELECT rpl.actual_spare_status FROM order_planning rpl WHERE rpl.item_id = it.id) AS ppc_status,
                 -- Drawing, as Planning reads it: the GAD versions, and the part drawings.
                 COALESCE((SELECT jsonb_agg(to_jsonb(rv) ORDER BY rv.seq)
                             FROM order_drawing_revisions rv
                            WHERE rv.item_id = it.id AND rv.doc_type = 'GAD'), '[]'::jsonb) AS gad_versions,
                 (SELECT rpl.part_drawing FROM order_planning rpl WHERE rpl.item_id = it.id) AS part_drawing,
                 COALESCE((SELECT jsonb_agg(to_jsonb(pd) || ${PART_FILES_SQL} ORDER BY pd.seq)
                             FROM order_part_drawings pd WHERE pd.item_id = it.id), '[]'::jsonb) AS part_drawings,
                 -- The SO's Alignment: base plate and wooden box, whether needed and where each stands.
                 (SELECT jsonb_build_object('base_plate', ${basePlateSql("oa")}, 'base_plate_status', oa.base_plate_status,
                                            'base_plate_date', to_char(oa.base_plate_date, 'YYYY-MM-DD'),
                                            -- Every step it reached, each with its day.
                                            'base_plate_steps', ${basePlateStepsSql("oa")},
                                            'base_plate_remarks', oa.base_plate_remarks,
                                            -- Its alignment lots: ECs, and each lot's own base plate and wooden box.
                                            'lots', ${alignmentLotsSql("oa")},
                                            'wooden_box', ${woodenBoxSql("oa")},
                                            -- A row per way: in house, bought out.
                                            'wooden_boxes', (SELECT jsonb_agg(jsonb_build_object(
                                                                'source', wb.source, 'required_qty', wb.required_qty,
                                                                'stock_qty', wb.stock_qty, 'status', wb.status,
                                                                'received_date', to_char(wb.received_date, 'YYYY-MM-DD'),
                                                                'received_qty', wb.received_qty, 'remarks', wb.remarks)
                                                              ORDER BY wb.source DESC)
                                                               FROM order_wooden_boxes wb WHERE wb.order_id = oa.id))
                    FROM orders oa WHERE oa.id = it.order_id) AS alignment`
         }`
      : "";

  const result = await query<Row>(
    `SELECT it.id,
            it.order_id,
            it.seq::int AS seq,
            o.sl_no::int AS sl_no,
            o.so_no,
            it.ec_no,
            it.ec_link,
            it.ec_link_at,
            it.ec_links,
            it.item_type,
            -- Drawing says no GAD is needed on the EC ('No').
            it.gad_required,
            it.gad_remarks,
            o.client_name,
            -- The SO's Rep(s) and Zone, beside the client.
            o.reps, o.secondary_reps, o.zone,
            o.clearance_status, o.clearance_hold_reason, o.clearance_remarks,
            ${DISPATCH_STATUS} AS so_dispatch_status,
            -- Dispatch's Hold / Final lot pending and why, under the Dispatch Status.
            o.status_override, o.status_reason,
            -- Dispatch has it (a numbered packing slip): before that, Not at Dispatch yet.
            ${SO_REACHED_DISPATCH} AS in_dispatch,
            -- Central Visibility's To Be Dispatch Date (Dispatch Plan), and its lots' (every department's column).
            to_char(o.final_dispatch_target_date, 'YYYY-MM-DD') AS final_dispatch_target_date,
            ${lotTbdJsonSql("o")} AS lot_tbd,
            o.version_no, o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks
            ${childSelect}${qcSelect}${soChildSelect}${readyLotsSelect}${detailSelects ? `,\n            ${detailSelects}` : ""}${contextSelects}
       FROM order_items it
       JOIN orders o ON o.id = it.order_id
       LEFT JOIN ${table} d ON d.item_id = it.id
       ${extraJoinSql}
      ${whereSql}
      ORDER BY o.sl_no ASC, it.seq ASC`,
    orderIds ? [orderIds] : []
  );
  return result.rows;
}

export type BillingQueueRow = {
  /** A pump SO's lots as Dispatch reads them: each one's packing status, day and remarks. */
  pump_lots?: { n: number; status: string | null; packed_date: string | null; remarks: string | null }[];
  id: string;
  /** Dispatch: the SO's stage in Invoice → Dispatch → Docket & LR. */
  dispatch_stage?: string | null;
  /** Billing: Fully raised / Partially raised / Pending / N/A. */
  billing_state?: string | null;
  sl_no: number;
  so_no: string | null;
  so_date: string | null;
  order_type: string | null;
  client_name: string | null;
  bill_type: string | null;
  bill_mode?: string | null;
  /** Dispatch keeps the SO for stock: 'Yes', with remarks, who and when (day). */
  dispatch_for_stock?: string | null;
  dispatch_for_stock_remarks?: string | null;
  dispatch_for_stock_by?: string | null;
  dispatch_for_stock_at?: string | null;
  payment_terms: string | null;
  // Closes the PI list on this order (lib/order-lock).
  after_receipt_only: boolean;
  freight_terms: string | null;
  packing_requirement: string | null;
  order_value: string | null;
  order_currency: string | null;
  discount_percent: string | null;
  packing_forwarding_percent: string | null;
  gst_percent: string | null;
  /** The Gross Order Value: the value less discount, plus packing & forwarding, plus GST (in INR for a USD order). */
  taxable_value: string | null;
  /** A USD order's gross in USD. */
  gross_value_usd: string | null;
  /** The SO's invoices' (or challans') values, added up; null before any. */
  invoiced_value: string | null;
  /** Its invoices' Other Charges, added up; shown, not counted in Order in Hand. */
  other_charges_value?: string | null;
  // Challan-only, when bill_type = Challan (used by the flat edit modal).
  challan_no: string | null;
  challan_date: string | null;
  challan_value: string | null;
  fr_reason: string | null;
  dispatch_status: string | null;
  /** Set by hand (Central or Dispatch); null while it follows the invoices. */
  status_override: string | null;
  /** Why it was set by hand (Hold: one of DISPATCH_HOLD_REASONS). */
  status_reason?: string | null;
  /** Central Visibility's To Be Dispatch Date (Dispatch Plan). */
  final_dispatch_target_date?: string | null;
  /** What the invoices alone make of it. */
  invoice_dispatch_status: string | null;
  pi_docs: Row[];
  /** The SO's payment term lines, in order — each takes one PI (Billing). */
  term_lines: Row[];
  /** Planning's readiness across the SO's ECs: earliest and latest date, and the status when every EC shares it. */
  readiness_from: string | null;
  readiness_to: string | null;
  readiness_status: string | null;
  invoices: Row[];
  /** The SO's actual packing slips, each with the dispatch it went out on. */
  packing_slips: Row[];
  /** Dispatch's 24-hour TAT: the earliest packed date of its packed lots no sent dispatch carries. */
  unsent_packed_on?: string | null;
  /** Whether that TAT applies (open, not Fully dispatched, not held by Central or Accounts); a Dispatch hold pauses it. */
  dispatch_tat_on?: boolean;
  /** The SO's Dispatch holds (they pause Dispatch's clock). */
  dispatch_holds?: { from: string; to: string | null }[];
};

/** A pump SO's (alias o) lots as Assembly & Packing has them (pump_lots). */
const PUMP_LOTS_SQL = () => `
            (SELECT jsonb_agg(jsonb_build_object('n', pz.n, 'status', pz.status, 'packed_date', pz.packed_date, 'remarks', pz.remarks) ORDER BY pz.n)
               FROM (SELECT py.n, max(py.st) AS status, to_char(max(py.packed_date), 'YYYY-MM-DD') AS packed_date, max(py.packing_remarks) AS remarks
                       FROM (SELECT row_number() OVER (PARTITION BY pr.item_id ORDER BY pr.seq)::int AS n, pr.packed_date, pr.packing_remarks,
                                    COALESCE(pr.pump_packing_status, CASE WHEN pr.packed_date IS NOT NULL THEN 'Packed' END) AS st
                               FROM order_ready_lots pr JOIN order_items pit ON pit.id = pr.item_id
                              WHERE pit.order_id = o.id AND pit.item_type IN ('Pump', 'ROLB')) py
                      GROUP BY py.n) pz) AS pump_lots`;

/** The SO's (alias o) dispatches with their slips (invoices), and its numbered packing slips (packing_slips). */
const DISPATCH_INVOICES_SQL = () => `
            COALESCE((SELECT jsonb_agg((to_jsonb(inv) - 'lr_file_data') || jsonb_build_object(
                        -- Dispatch's 24-hour TAT counts from it.
                        'packed_on', to_char(${INVOICE_PACKED_ON_SQL("inv")}, 'YYYY-MM-DD'),
                        'slips', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                         'id', ps.id, 'packing_slip_no', ps.packing_slip_no,
                         'packing_slip_date', ps.packing_slip_date, 'quantity', ps.quantity, 'lot_nos', ps.lot_nos,
                         'picture_links', ${SLIP_PICTURES_SQL("ps")}, 'picture_not_needed', ps.picture_not_needed)
                         ORDER BY ps.seq)
                       FROM order_invoice_slips l JOIN order_packing_slips ps ON ps.id = l.packing_slip_id
                      WHERE l.invoice_id = inv.id), '[]'::jsonb)) ORDER BY inv.seq)
                      FROM order_invoices inv WHERE inv.order_id = o.id),
                     '[]'::jsonb) AS invoices,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', ps.id, 'packing_slip_no', ps.packing_slip_no,
                        'packing_slip_date', ps.packing_slip_date, 'quantity', ps.quantity, 'lot_nos', ps.lot_nos,
                        'picture_links', ${SLIP_PICTURES_SQL("ps")}, 'picture_not_needed', ps.picture_not_needed,
                        'packed_on', to_char(${SLIP_PACKED_ON_SQL("ps")}, 'YYYY-MM-DD'),
                        'invoice_id', (SELECT l.invoice_id FROM order_invoice_slips l WHERE l.packing_slip_id = ps.id))
                        ORDER BY ps.seq)
                      FROM order_packing_slips ps WHERE ps.order_id = o.id AND ps.kind = 'actual'
                       -- A blank slip (no number yet) is not ready to go; one already on a
                       -- dispatch still shows there.
                       AND (NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL
                            OR EXISTS (SELECT 1 FROM order_invoice_slips l WHERE l.packing_slip_id = ps.id))),
                     '[]'::jsonb) AS packing_slips`;

/**
 * Billing, Accounts and Dispatch queue: one row per SO, with the read-only
 * SO context and
 * that SO's list of PIs (order_billing_docs) for inline management.
 */
export async function listOrdersForBilling(
  orderIds?: string[]
): Promise<BillingQueueRow[]> {
  const result = await query<BillingQueueRow>(
    `SELECT o.id,
            o.sl_no::int AS sl_no,
            o.so_no,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            o.order_type,
            o.spare_type,
            o.client_name,
            o.clearance_status, o.clearance_hold_reason, o.clearance_remarks,
            ${DISPATCH_STATUS} AS so_dispatch_status,
            ${dispatchStageSql("o")} AS dispatch_stage,
            ${BILLING_STATE} AS billing_state,
            o.version_no, o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks,
            o.bill_type, o.bill_mode,
            o.dispatch_for_stock, o.dispatch_for_stock_remarks, o.dispatch_for_stock_by,
            to_char(o.dispatch_for_stock_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS dispatch_for_stock_at,
            ${PAYMENT_TERMS_SQL("o")} AS payment_terms,
            ${AFTER_RECEIPT_ONLY} AS after_receipt_only,
            o.freight_terms,
            o.packing_requirement,
            o.order_value::text AS order_value,
            o.order_currency,
            -- How the order value comes to its gross, and how much of that is invoiced.
            o.discount_percent::text AS discount_percent,
            o.packing_forwarding_percent::text AS packing_forwarding_percent,
            o.gst_percent::text AS gst_percent,
            o.taxable_value::text AS taxable_value,
            o.gross_value_usd::text AS gross_value_usd,
            (SELECT sum(COALESCE(iv.invoice_value, iv.challan_value))::text
               FROM order_invoices iv WHERE iv.order_id = o.id) AS invoiced_value,
            (SELECT sum(iv.other_value)::text FROM order_invoices iv WHERE iv.order_id = o.id) AS other_charges_value,
            ${PUMP_LOTS_SQL()},
            b.challan_no,
            to_char(b.challan_date, 'YYYY-MM-DD') AS challan_date,
            b.challan_value::text AS challan_value,
            b.fr_reason,
            ${DISPATCH_STATUS} AS dispatch_status,
            NULLIF(o.status_override, '') AS status_override,
            o.status_reason,
            to_char(o.final_dispatch_target_date, 'YYYY-MM-DD') AS final_dispatch_target_date,
            ${lotTbdJsonSql("o")} AS lot_tbd,
            COALESCE(NULLIF(o.invoice_dispatch_status, ''), NULLIF(o.dispatch_status, ''), 'Pending') AS invoice_dispatch_status,
            COALESCE((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.seq)
                      FROM order_billing_docs d WHERE d.order_id = o.id),
                     '[]'::jsonb) AS pi_docs,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', t.id, 'term', t.term, 'percent', t.percent::text,
                        'days', t.days, 'documents', t.documents,
                        'term_payment_status', t.term_payment_status,
                        'term_confirmed_date', to_char(t.term_confirmed_date, 'YYYY-MM-DD'),
                        'term_amount_received', t.term_amount_received::text,
                        'term_hold_reason', t.term_hold_reason) ORDER BY t.seq)
                      FROM order_payment_terms t WHERE t.order_id = o.id),
                     '[]'::jsonb) AS term_lines,
            -- Planning's readiness, for Billing to see when the SO will be ready.
            (SELECT to_char(min(rp.planning_readiness_date), 'YYYY-MM-DD')
               FROM order_items ri JOIN order_planning rp ON rp.item_id = ri.id
              WHERE ri.order_id = o.id) AS readiness_from,
            (SELECT to_char(max(rp.planning_readiness_date), 'YYYY-MM-DD')
               FROM order_items ri JOIN order_planning rp ON rp.item_id = ri.id
              WHERE ri.order_id = o.id) AS readiness_to,
            (SELECT CASE WHEN count(DISTINCT st) = 1 AND count(st) = count(*) THEN max(st) END
               FROM (SELECT COALESCE(NULLIF(rp.actual_spare_status, ''), NULLIF(rp.actual_pump_status, ''),
                                     NULLIF(rp.planning_status, ''), 'Date awaited') AS st
                       FROM order_items ri LEFT JOIN order_planning rp ON rp.item_id = ri.id
                      WHERE ri.order_id = o.id) s) AS readiness_status,
            -- Dispatch's 24-hour TAT on what is packed and not gone yet: from the earliest of it.
            to_char(${UNSENT_PACKED_ON_SQL("o")}, 'YYYY-MM-DD') AS unsent_packed_on,
            (${orderOpenSql("o")} AND ${orderStatusSql("o")} <> 'Fully dispatch'
              AND NOT ${holdBySql("cv")} AND NOT ${holdBySql("accounts")}) AS dispatch_tat_on,
            -- Its Dispatch holds, which pause that clock.
            COALESCE((SELECT jsonb_agg(jsonb_build_object('from', to_char(dh.held_from, 'YYYY-MM-DD'), 'to', to_char(dh.held_to, 'YYYY-MM-DD')) ORDER BY dh.held_from)
                        FROM order_dispatch_holds dh WHERE dh.order_id = o.id), '[]'::jsonb) AS dispatch_holds,
            ${DISPATCH_INVOICES_SQL()}
       FROM orders o
       LEFT JOIN order_billing b ON b.order_id = o.id
      WHERE ($1::uuid[] IS NULL OR o.id = ANY($1))
      ORDER BY o.sl_no ASC`,
    [orderIds ?? null]
  );
  return result.rows;
}

export type PurchaseQueueRow = {
  id: string;
  order_id: string;
  /** Set by the Purchase page from all the SO's / EC's items, before its filters narrow them. */
  pur_so_state?: string;
  pur_ec_state?: string;
  sl_no: number;
  so_no: string | null;
  so_date: string | null;
  order_type: string | null;
  ec_no: string | null;
  /** The EC's attachment (SharePoint link). */
  ec_link?: string | null;
  /** When that link was attached. */
  ec_link_at?: Date | string | null;
  /** Each attachment with when it was attached. */
  ec_links?: { link: string; at: string }[] | null;
  boi: string | null;
  ld: string | null;
  ld_date: string | null;
  purchase_target_date: string | null;
  /** Central Visibility's To Be Dispatch Date (Dispatch Plan). */
  final_dispatch_target_date?: string | null;
  boi_items: Row[];
  so_category?: string | null;
  project_details?: string | null;
  /** Drawing's word on the EC's GAD: Yes = Non Standard, No = Standard. */
  part_drawing?: string | null;
  /** The purchase documents Drawing sends the client, and where each stands (Purchase page). */
  purchase_docs_status?: import("@/lib/purchase-docs").PurchaseDocState[];
  /** The EC itself: its type, model, qty and own BOI. */
  item_type?: string | null;
  model_no?: string | null;
  pump_type?: string | null;
  quantity?: number | null;
  ec_boi?: string | null;
  ec_date?: string | null;
  /** The SO's dispatch status, and what Dispatch set by hand (Hold, Final lot pending) with why. */
  so_dispatch_status?: string | null;
  status_override?: string | null;
  status_reason?: string | null;
  /** Dispatch has the SO (a numbered packing slip). */
  in_dispatch?: boolean;
};

/**
 * Purchase workspace queue: one row per EC with the SO's BOI flag, the purchase
 * target date, and that EC's BOI items (for the manage-items list).
 */
export async function listItemsForPurchase(
  orderIds?: string[]
): Promise<PurchaseQueueRow[]> {
  // BOI = No SOs don't need Purchase involvement — hide them from the queue.
  const result = await query<PurchaseQueueRow>(
    `SELECT it.id,
            it.order_id,
            o.sl_no::int AS sl_no,
            o.so_no,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            o.order_type,
            o.spare_type,
            it.ec_no,
            it.ec_link,
            it.ec_link_at,
            it.ec_links,
            it.item_type, it.model_no, it.pump_type, it.quantity, it.boi AS ec_boi,
            to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date,
            o.clearance_status, o.clearance_hold_reason, o.clearance_remarks,
            ${DISPATCH_STATUS} AS so_dispatch_status,
            -- Dispatch's Hold / Final lot pending and why, under the Dispatch Status.
            o.status_override, o.status_reason,
            -- Dispatch has it (a numbered packing slip): before that, Not at Dispatch yet.
            ${SO_REACHED_DISPATCH} AS in_dispatch,
            o.version_no, o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks,
            o.boi,
            o.ld,
            -- Project or Regular order, a Project's details, and the EC's GAD Standard / Non Standard (Drawing's).
            o.so_category, o.project_details,
            (SELECT pl.part_drawing FROM order_planning pl WHERE pl.item_id = it.id) AS part_drawing,
            to_char(o.ld_date, 'YYYY-MM-DD') AS ld_date,
            to_char(o.purchase_target_date, 'YYYY-MM-DD') AS purchase_target_date,
            to_char(o.final_dispatch_target_date, 'YYYY-MM-DD') AS final_dispatch_target_date,
            ${lotTbdJsonSql("o")} AS lot_tbd,
            COALESCE((SELECT jsonb_agg(to_jsonb(bi) || jsonb_build_object('expected_history', COALESCE((
                        SELECT jsonb_agg(jsonb_build_object(
                                 'prev', to_char(h.prev_date, 'YYYY-MM-DD'),
                                 'next', to_char(h.new_date, 'YYYY-MM-DD'),
                                 'by', u.full_name, 'role', h.changed_by_role,
                                 'at', to_char(h.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
                                 ORDER BY h.changed_at DESC)
                          FROM order_boi_expected_history h LEFT JOIN users u ON u.id = h.changed_by
                         WHERE h.boi_item_id = bi.id), '[]'::jsonb)) ORDER BY bi.created_at)
                      FROM order_boi_items bi WHERE bi.item_id = it.id), '[]'::jsonb) AS boi_items
       FROM order_items it
       JOIN orders o ON o.id = it.order_id
      WHERE o.boi = 'Yes'
        AND ($1::uuid[] IS NULL OR it.order_id = ANY($1))
      ORDER BY o.sl_no ASC, it.seq ASC`,
    [orderIds ?? null]
  );
  return result.rows;
}

function detailSelect(
  alias: string,
  f: { column: string; type: string; defaultValue?: string }
): string {
  // A field with a default shows it while nothing is stored (GST 18%).
  if (f.defaultValue !== undefined && (f.type === "int" || f.type === "number")) {
    return `COALESCE(${alias}.${f.column}, ${Number(f.defaultValue)})::text AS ${f.column}`;
  }
  if (f.type === "date") {
    return `to_char(${alias}.${f.column}, 'YYYY-MM-DD') AS ${f.column}`;
  }
  if (f.type === "int" || f.type === "number") {
    return `${alias}.${f.column}::text AS ${f.column}`;
  }
  return `${alias}.${f.column}`;
}

/**
 * Dispatch status, with "nothing dispatched" spelled the same way everywhere.
 *
 * The column is derived — recomputeDispatchStatus writes 'Pending' when no
 * invoice has been filled in — but it is stored, so an order the recompute has
 * never run for keeps NULL. Both mean the same thing, and an order with no
 * invoices has no other state it could be in, so a blank reads as Pending
 * rather than as an unknown.
 */
// The order status as everyone sees it: what Central Visibility set (cancelled,
// diverted, or a dispatch state), else what the invoices say.
const DISPATCH_STATUS = orderStatusSql("o");

/**
 * An order's value in INR: its own value when priced in INR (or with no
 * currency given), its recorded conversion otherwise. What totals add up.
 */
const ORDER_VALUE_INR = `CASE WHEN upper(COALESCE(NULLIF(o.order_currency, ''), 'INR')) = 'INR'
                             THEN o.order_value ELSE o.order_value_inr END`;

/**
 * Whether Billing has actually raised a PI (or filed a challan) on this SO.
 *
 * Adding a PI inserts a blank row, so testing that a row exists reported an
 * untouched card as done. The PI number is what identifies a PI — the same
 * field the "PI created" notification waits for — so that is the test.
 *
 * Self-contained subqueries rather than a joined alias, so every caller can
 * drop it in wherever `o` is the order.
 */
const BILLING_RAISED = `(EXISTS (SELECT 1 FROM order_billing_docs d
                                 WHERE d.order_id = o.id
                                   AND COALESCE(d.pi_no, '') <> '')
                         OR EXISTS (SELECT 1 FROM order_billing bl
                                     WHERE bl.order_id = o.id
                                       AND COALESCE(bl.challan_no, '') <> ''))`;

/**
 * How far Billing has raised the SO's PIs, against its payment terms:
 *   Fully raised      every term line that takes a PI has one (with a number)
 *   Partially raised  some do
 *   Pending           none do
 *   N/A               every term line is After Receipt — no PI is due
 * After Receipt lines are not counted. An SO with no term lines yet reads
 * Fully raised once any PI has a number, else Pending. A Challan order is
 * Challan filed once its challan has a number. A Pending SO whose Planning
 * status is Date awaited (no readiness date yet) reads Readiness date awaited.
 */
const PI_RAISE_STATE = `(CASE
    WHEN btrim(COALESCE(o.bill_type, '')) = 'Challan' THEN
      CASE WHEN EXISTS (SELECT 1 FROM order_billing bl WHERE bl.order_id = o.id AND COALESCE(bl.challan_no, '') <> '')
           THEN 'Challan filed' ELSE 'Pending' END
    WHEN NOT EXISTS (SELECT 1 FROM order_payment_terms bt WHERE bt.order_id = o.id) THEN
      CASE WHEN EXISTS (SELECT 1 FROM order_billing_docs d WHERE d.order_id = o.id AND COALESCE(d.pi_no, '') <> '')
           THEN 'Fully raised' ELSE 'Pending' END
    WHEN NOT EXISTS (SELECT 1 FROM order_payment_terms bt WHERE bt.order_id = o.id
                       AND btrim(COALESCE(bt.term, '')) <> 'After Receipt') THEN 'N/A'
    WHEN NOT EXISTS (SELECT 1 FROM order_payment_terms bt WHERE bt.order_id = o.id
                       AND btrim(COALESCE(bt.term, '')) <> 'After Receipt'
                       AND NOT EXISTS (SELECT 1 FROM order_billing_docs d
                                        WHERE d.payment_term_id = bt.id AND COALESCE(d.pi_no, '') <> '')) THEN 'Fully raised'
    WHEN EXISTS (SELECT 1 FROM order_payment_terms bt WHERE bt.order_id = o.id
                   AND btrim(COALESCE(bt.term, '')) <> 'After Receipt'
                   AND EXISTS (SELECT 1 FROM order_billing_docs d
                                WHERE d.payment_term_id = bt.id AND COALESCE(d.pi_no, '') <> '')) THEN 'Partially raised'
    ELSE 'Pending' END)`;

export const BILLING_STATE = `(CASE
    WHEN btrim(COALESCE(o.bill_type, '')) <> 'Challan'
     AND ${PI_RAISE_STATE} = 'Pending'
     AND EXISTS (SELECT 1 FROM order_items bi WHERE bi.order_id = o.id)
     AND COALESCE((SELECT NULLIF(bpl.actual_spare_status, '')
                     FROM order_items bs JOIN order_planning bpl ON bpl.item_id = bs.id
                    WHERE bs.order_id = o.id AND NULLIF(bpl.actual_spare_status, '') IS NOT NULL
                    ORDER BY bs.seq NULLS LAST LIMIT 1), 'Date awaited') = 'Date awaited'
    THEN 'Readiness date awaited'
    ELSE ${PI_RAISE_STATE} END)`;

// ---------------------------------------------------------------------------
// Master SO list
// ---------------------------------------------------------------------------

/** All SOs for the master table, each with its EC items, ordered by Sl. No. */
/**
 * One page of the orders list, filtered in SQL.
 *
 * Search covers the SO's own columns plus its ECs (an EC number or model is
 * how people find an order), so it has to run here — filtering the 30 rows
 * already on screen would miss matches on every other page.
 */
// The orders-list filter, shared by the paged table and the Excel export so
// "Export N filtered" can never disagree with the rows on screen.
// $1 = zones (null for all), $2 = search pattern (null for all).
/** The free-text search on the orders list, against placeholder `p`. */
function orderSearchSql(p: string): string {
  return `(o.so_no ILIKE ${p} OR o.client_name ILIKE ${p}
          OR o.client_code ILIKE ${p} OR o.po_no ILIKE ${p}
          OR o.sl_no::text ILIKE ${p}
          OR EXISTS (SELECT 1 FROM order_items s
                      WHERE s.order_id = o.id
                        AND (s.ec_no ILIKE ${p} OR s.item_type ILIKE ${p}
                             OR s.model_no ILIKE ${p})))`;
}

/**
 * SQL for "this SO is <status> in <dept>", where <status> is the department's
 * own word for it — Drawing's "Approved", Accounts' payment status — not a
 * flattened done/pending. Each arm mirrors getOrderDeptStatus, so a row the
 * filter returns is a row whose "Departments" popup says the same thing.
 *
 * Per-EC departments match when ANY EC is in that state: one unfinished EC is
 * what actually holds an order up.
 */

/** Values come from fixed lists, but never interpolate one unescaped. */
function lit(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const BOI_RECEIVED = `EXISTS (SELECT 1 FROM order_boi_items bi WHERE bi.item_id = it.id)
                      AND NOT EXISTS (SELECT 1 FROM order_boi_items bi
                                       WHERE bi.item_id = it.id
                                         AND NOT ${boiReceivedSql("bi")})`;
const QC_SUBMITTED = `EXISTS (SELECT 1 FROM order_qc q
                              WHERE q.item_id = it.id
                                AND q.qc_doc_actual_date IS NOT NULL)`;
/**
 * Something on this order is packed and it has not all gone out yet — what
 * Dispatch can act on today. Reads Assembly & Packing's own packing date, so
 * the two departments agree on what "packed" means.
 */
/**
 * The SO has been packed, as far as Dispatch is concerned: Assembly & Packing
 * has filed a packing slip for it (the slip is what raises Dispatch's card),
 * or packed one of its ECs. Dispatch works the SO, not the EC.
 */
const SO_PACKED_SQL = (o: string) => `(EXISTS (SELECT 1 FROM order_packing_slips sps
                    WHERE sps.order_id = ${o}.id AND sps.kind = 'actual'
                      AND (NULLIF(btrim(sps.packing_slip_no), '') IS NOT NULL
                           OR sps.packing_slip_date IS NOT NULL))
         OR EXISTS (SELECT 1 FROM order_items it2
                      JOIN order_assembly_dispatch ad2 ON ad2.item_id = it2.id
                     WHERE it2.order_id = ${o}.id AND ad2.actual_packing_date IS NOT NULL))`;

/**
 * The SO (alias o) has reached Dispatch: Assembly & Packing has filed a
 * numbered packing slip for it — what puts it on Dispatch's queue. Until
 * then it has no status there, so the Orders page's Dispatch cards count
 * what Dispatch's own do.
 */
const SO_REACHED_DISPATCH = `EXISTS (SELECT 1 FROM order_packing_slips rps
    WHERE rps.order_id = o.id AND rps.kind = 'actual' AND NULLIF(btrim(rps.packing_slip_no), '') IS NOT NULL)`;

const READY_TO_DISPATCH = `(${SO_PACKED_SQL("o")}
                            AND lower(${orderStatusSql("o")}) <> 'fully dispatch'
                            AND ${orderOpenSql("o")})`;

/**
 * The ECs of an SO that one department works on, in EC order, with their
 * type and readiness lots (ids by position) — what an SO-level edit in
 * Planning or Assembly & Packing writes to.
 */
export async function listSoEcsForSection(
  orderId: string,
  table: OrderTable
): Promise<{ id: string; ec_no: string | null; spare: boolean; lot_ids: string[] }[]> {
  if (!UUID_RE.test(orderId)) return [];
  const r = await query<{ id: string; ec_no: string | null; spare: boolean; lot_ids: string[] }>(
    `SELECT it.id, it.ec_no, (${spareEcSql("it", "o")}) AS spare,
            ARRAY(SELECT rl.id::text FROM order_ready_lots rl
                   WHERE rl.item_id = it.id ORDER BY rl.seq) AS lot_ids
       FROM order_items it JOIN orders o ON o.id = it.order_id
      WHERE it.order_id = $1
        ${table === "order_assembly_dispatch" ? `AND ${SPARE_READY_FOR_ASSEMBLY("it")}` : ""}
      ORDER BY it.seq`,
    [orderId]
  );
  return r.rows;
}

/**
 * Where an EC stands for Assembly & Packing. A Spare with readiness lots is
 * its latest lot: "Partial ready" / "Fully ready" until packed, then
 * "Partially packed" / "Fully packed". Otherwise "Fully packed" once the
 * packing date is in, else "Pending". One expression, so the status column,
 * the filter and the dashboards agree.
 */
export const ASSEMBLY_STATE_SQL = (it: string) => `(CASE
    WHEN EXISTS (SELECT 1 FROM order_ready_lots asl WHERE asl.item_id = ${it}.id AND COALESCE(asl.status, '') NOT IN ('In plan', 'Hold'))
      THEN (SELECT COALESCE(asl.packing_status, 'In Progress') FROM order_ready_lots asl
             WHERE asl.item_id = ${it}.id AND COALESCE(asl.status, '') NOT IN ('In plan', 'Hold') ORDER BY asl.seq DESC LIMIT 1)
    WHEN EXISTS (SELECT 1 FROM order_assembly_dispatch asd
                  WHERE asd.item_id = ${it}.id AND asd.actual_packing_date IS NOT NULL)
      THEN 'Fully packed'
    ELSE 'Pending' END)`;

/**
 * An EC Assembly & Packing works on: any Pump, and a Spare only once Planning
 * has a readiness lot for it (Partial or Fully ready).
 */
const SPARE_READY_FOR_ASSEMBLY = (it: string) =>
  `(NOT (${spareEcSql(it, "o")})
     OR EXISTS (SELECT 1 FROM order_ready_lots rl WHERE rl.item_id = ${it}.id AND COALESCE(rl.status, '') NOT IN ('In plan', 'Hold')))`;

const PACKED = `EXISTS (SELECT 1 FROM order_assembly_dispatch ad
                        WHERE ad.item_id = it.id
                          AND ad.actual_packing_date IS NOT NULL)`;
// Planning files its status on whichever of the three columns applies.
const PLANNING_STATUS = `COALESCE(NULLIF(pl.actual_pump_status, ''),
                                  NULLIF(pl.actual_spare_status, ''),
                                  NULLIF(pl.planning_status, ''))`;
const planningIs = (value: string) =>
  `EXISTS (SELECT 1 FROM order_planning pl
            WHERE pl.item_id = it.id AND ${PLANNING_STATUS} = ${lit(value)})`;
const PLANNING_ANY = `EXISTS (SELECT 1 FROM order_planning pl
                              WHERE pl.item_id = it.id
                                AND ${PLANNING_STATUS} IS NOT NULL)`;

const NO_BOI = `COALESCE(o.boi, '') <> 'Yes'`;
const NO_QC = `COALESCE(o.qc_required, '') <> 'Yes'`;
// A Spare EC is supplied as it is: Drawing has nothing to draw.
const NO_DRG = spareEcSql("it", "o");
// Paid only on receipt: no PI is due and Accounts has nothing to confirm, so
// both departments read N/A on these orders. Read from the order's payment
// terms — every line counted from receipt, and at least one line — which is
// the SQL twin of isAfterReceiptOnly. A line with no term chosen yet counts
// against, since the terms are not fully stated.
/**
 * The SO's payment terms in one line, from its term lines — the prose column
 * is no longer typed into — falling back to the terms as written on an older
 * SO. Same wording as paymentTermsText.
 */
const PAYMENT_TERMS_SQL = (a: string) => `COALESCE(
  (SELECT string_agg(
            concat_ws(' ',
              CASE WHEN ptx.percent IS NOT NULL
                   THEN rtrim(rtrim(ptx.percent::text, '0'), '.') || '%' END,
              NULLIF(TRIM(ptx.term), ''))
            || CASE WHEN NULLIF(TRIM(ptx.documents), '') IS NOT NULL THEN ' (' || TRIM(ptx.documents) || ')' ELSE '' END
            || CASE WHEN ptx.days IS NOT NULL THEN ', ' || ptx.days || ' days' ELSE '' END,
            ' + ' ORDER BY ptx.seq)
     FROM order_payment_terms ptx
    WHERE ptx.order_id = ${a}.id
      AND (NULLIF(TRIM(ptx.term), '') IS NOT NULL OR ptx.percent IS NOT NULL)),
  NULLIF(TRIM(${a}.payment_terms), ''))`;

const AFTER_RECEIPT_ONLY = `(EXISTS (SELECT 1 FROM order_payment_terms pt
                                      WHERE pt.order_id = o.id)
                            AND NOT EXISTS (SELECT 1 FROM order_payment_terms pt
                                             WHERE pt.order_id = o.id
                                               AND btrim(coalesce(pt.term, ''))
                                                     NOT IN ('After Receipt')))`;
// Paid after receipt used to make Billing and Accounts N/A; they now record a
// PI and a payment on every order, so it matches nothing.
const PAID_AFTER_RECEIPT = "FALSE";
const IS_CHALLAN = `COALESCE(o.bill_type, '') = 'Challan'`;
const BILL_RAISED = BILLING_RAISED;
const PAYMENT_SET = `EXISTS (SELECT 1 FROM order_accounts a
                             WHERE a.order_id = o.id
                               AND COALESCE(a.payment_status, '') <> '')`;

/**
 * Whether a department has any work on this order — the same rule its queue
 * uses. Lets a notice skip a department with nothing to do: a Drawing target
 * on an order of Spares only, say.
 */
export async function deptInvolvedInOrder(dept: DeptKey, orderId: string): Promise<boolean> {
  if (!UUID_RE.test(orderId)) return false;
  const r = await query<{ involved: boolean }>(
    `SELECT (${deptInvolvementSql(dept, "o")}) AS involved FROM orders o WHERE o.id = $1`,
    [orderId]
  );
  return r.rows[0]?.involved === true;
}

/** The state of one EC (`it`) for a per-EC department. */
function ecState(dept: DeptFilterKey, status: string): string {
  switch (dept) {
    case "drawing": {
      // As the EC's tag reads: Closed once its drawings are all done; else the
      // GAD's status — once issued to Planning, its curve or parts to come.
      if (status === NOT_APPLICABLE) return NO_DRG;
      const applies = `NOT (${NO_DRG})`;
      const done = ecDrawingDoneSql("it", "o");
      if (status === "Closed") return `${applies} AND ${done}`;
      const gad = status === "Curve / parts pending" ? "Issued to planning" : status;
      return `${applies} AND NOT ${done} AND ${ecGadStatusSql("it")} = ${lit(gad)}`;
    }
    case "purchase": {
      // Open while a bought-out item of the EC is still to come in.
      if (status === NOT_APPLICABLE) return NO_BOI;
      const open = `EXISTS (SELECT 1 FROM order_boi_items bi WHERE bi.item_id = it.id AND NOT ${boiReceivedSql("bi")})`;
      return `NOT (${NO_BOI}) AND ${status === "Closed" ? `NOT ${open}` : open}`;
    }
    case "quality":
      // The EC's QC documents, as Quality reads them.
      if (status === NOT_APPLICABLE) return NO_QC;
      // Overdue is no status (an old link may ask it): the ECs past their 24 hours.
      if (status === "Overdue") return `NOT (${NO_QC}) AND ${ecQcOverdueSql("it", "o")}`;
      return `NOT (${NO_QC}) AND ${ecQcStatusSql("it", "o")} = ${lit(status)}`;
    case "planning":
      return status === PENDING ? `NOT ${PLANNING_ANY}` : planningIs(status);
    default:
      // Assembly & Packing: the same reading as its status column.
      return `${ASSEMBLY_STATE_SQL("it")} = ${lit(status === "Packed" ? "Fully packed" : status)}`;
  }
}

/**
 * The SO's own Planning status (alias o): an SO is planned as one — Date
 * awaited, In plan, Partial ready, Fully ready — kept on its ECs' planning;
 * Date awaited until it is set. Planning's cards and Status filter read it.
 */
export const SO_PLANNING_STATUS = `COALESCE((SELECT NULLIF(spl.actual_spare_status, '')
                                         FROM order_items ss JOIN order_planning spl ON spl.item_id = ss.id
                                        WHERE ss.order_id = o.id AND NULLIF(spl.actual_spare_status, '') IS NOT NULL
                                        ORDER BY ss.seq NULLS LAST LIMIT 1), 'Date awaited')`;

/**
 * The SO's own Assembly & Packing status (alias o), over the ECs it works on:
 * Fully packed once every one is, Partially packed once any is packed, else
 * In Progress (shown as Pending). Its cards and Status filter read it.
 */
/**
 * Planning has sent the SO (alias o) on to Assembly & Packing: an EC with a
 * readiness lot past In plan, one Partial or Fully ready (or some ready
 * quantity), or one packed already. Until then it has no status there.
 */
const SO_REACHED_ASSEMBLY = `EXISTS (SELECT 1 FROM order_items ri WHERE ri.order_id = o.id AND (
    EXISTS (SELECT 1 FROM order_ready_lots rrl WHERE rrl.item_id = ri.id AND COALESCE(rrl.status, '') NOT IN ('In plan', 'Hold'))
    OR EXISTS (SELECT 1 FROM order_planning rpl WHERE rpl.item_id = ri.id
                 AND (rpl.actual_spare_status IN ('Partial ready', 'Fully ready')
                      OR rpl.actual_pump_status IN ('Partially ready', 'Fully ready')
                      OR COALESCE(rpl.ready_qty, 0) > 0))
    OR EXISTS (SELECT 1 FROM order_assembly_dispatch rad WHERE rad.item_id = ri.id AND rad.actual_packing_date IS NOT NULL)))`;

const SO_ASSEMBLY_STATUS = `(CASE
    WHEN NOT ${SO_REACHED_ASSEMBLY} THEN 'Not sent'
    WHEN EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND ${SPARE_READY_FOR_ASSEMBLY("it")})
     AND NOT EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND ${SPARE_READY_FOR_ASSEMBLY("it")}
                       AND ${ASSEMBLY_STATE_SQL("it")} <> 'Fully packed') THEN 'Fully packed'
    WHEN EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND ${SPARE_READY_FOR_ASSEMBLY("it")}
                   AND ${ASSEMBLY_STATE_SQL("it")} IN ('Partially packed', 'Fully packed')) THEN 'Partially packed'
    ELSE 'In Progress' END)`;

/** An EC's Assembly & Packing state, for Planning's packing sub-filter. */
function packingState(status: string): string {
  return status === "Not packed"
    ? `${ASSEMBLY_STATE_SQL("it")} NOT IN ('Partially packed', 'Fully packed')`
    : `${ASSEMBLY_STATE_SQL("it")} = ${lit(status)}`;
}

/** Planning's SO status as asked, and an EC of it at the packing asked (Fully ready, not packed). */
function planningPacking(f: OrderListFilter): string {
  const plan = f.deptStatuses.length
    ? `(${f.deptStatuses.map((s) => deptStatusPredicate("planning", s)).join(" OR ")})`
    : "TRUE";
  // A Pump SO: Assembly & Packing's own SO statuses — any assembly status
  // asked, and any packing status asked.
  if (f.types.length > 0 && f.types.every((t) => /^(pump|rolb)$/i.test(t))) {
    const asm = f.packingStatuses.filter((s) => PLANNING_PUMP_ASSEMBLY_OPTIONS.includes(s));
    const pkg = f.packingStatuses.filter((s) => PLANNING_PUMP_PACKING_OPTIONS.includes(s));
    const parts = [plan];
    const stage = (s: string) => lit(PLANNING_PUMP_STAGE_STATUS[s] ?? s);
    if (asm.length) parts.push(`${soStageStatusSql("assembly", "o")} IN (${asm.map(stage).join(", ")})`);
    if (pkg.length) parts.push(`${soStageStatusSql("packing", "o")} IN (${pkg.map(stage).join(", ")})`);
    return parts.join(" AND ");
  }
  return `${plan} AND EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id
                               AND (${f.packingStatuses.map((s) => `(${packingState(s)})`).join(" OR ")}))`;
}

/** The state of the SO itself for an SO-scope department. */
/** A department status on an EC (alias it, its SO o) / on an SO, as the Status filters read them. */
export function ecDeptStateSql(dept: DeptFilterKey, status: string): string {
  return ecState(dept, status);
}
export function soDeptStateSql(dept: DeptFilterKey, status: string): string {
  return soState(dept, status);
}

function soState(dept: DeptFilterKey, status: string): string {
  if (dept === "billing") {
    // The same reading as the status column (BILLING_STATE).
    return `${BILLING_STATE} = ${lit(status === NOT_APPLICABLE ? "N/A" : status)}`;
  }
  if (dept === "accounts") {
    if (status === NOT_APPLICABLE) return `(${IS_CHALLAN} OR ${PAID_AFTER_RECEIPT})`;
    if (status === PENDING) {
      // Every term after receipt: nothing pending with Accounts (it reads After Receipt).
      return `NOT (${IS_CHALLAN}) AND NOT ${PAID_AFTER_RECEIPT} AND NOT ${AFTER_RECEIPT_ONLY} AND NOT ${PAYMENT_SET}`;
    }
    return `NOT (${IS_CHALLAN}) AND NOT ${PAID_AFTER_RECEIPT}
            AND (EXISTS (SELECT 1 FROM order_accounts a
                          WHERE a.order_id = o.id
                            AND a.payment_status = ${lit(status)})${
              status === "After Receipt" ? ` OR (${AFTER_RECEIPT_ONLY} AND NOT ${PAYMENT_SET})` : ""
            })`;
  }
  // Not at Dispatch yet: an open SO with no numbered packing slip.
  if (status === NOT_AT_DISPATCH) return `${orderOpenSql("o")} AND NOT ${SO_REACHED_DISPATCH}`;
  // Dispatch: "Pending" is itself a stored value, so it also covers a blank —
  // every status once the SO has reached Dispatch; before that it has none there.
  return status === PENDING
    ? `${orderStatusSql("o")} = ${lit(PENDING)} AND ${SO_REACHED_DISPATCH}`
    : `${orderStatusSql("o")} = ${lit(status)} AND ${SO_REACHED_DISPATCH}`;
}

/** The target column a department is judged against, if it has one. */
const DEPT_TARGET_COLUMN: Partial<Record<DeptFilterKey, string>> = {
  drawing: "o.drg_target_date",
  purchase: "o.purchase_target_date",
  quality: "o.qc_doc_target_date",
  assembly: "o.dispatch_team_target_date",
  // Planning schedules to the dispatch date; a revision supersedes it.
  planning: "COALESCE(o.dispatch_target_revised_date, o.dispatch_target_date)",
  dispatch: "COALESCE(o.dispatch_target_revised_date, o.dispatch_target_date)",
};

/**
 * Finished, in the sense the department itself would recognise — the SQL twin
 * of DEPT_VIEWS[dept].done, per EC (`it`) for the per-EC departments. An EC
 * the department has nothing to do with counts as finished: it is not work
 * anyone is waiting on.
 */
function ecDonePredicate(dept: DeptFilterKey): string {
  switch (dept) {
    case "drawing":
      // Done once Drawing has closed the EC (lib/drawing-filter).
      return `((${NO_DRG}) OR ${ecDrawingDoneSql("it", "o")})`;
    case "purchase":
      return `((${NO_BOI}) OR (${BOI_RECEIVED}))`;
    case "quality":
      return `((${NO_QC}) OR ${QC_SUBMITTED})`;
    case "planning":
      return PLANNING_ANY;
    default:
      return PACKED;
  }
}

/**
 * Past its target with work still outstanding. "Outstanding" is the
 * department's own idea of unfinished — not merely "nothing recorded yet", or
 * a drawing issued but not approved would read as on time while the
 * escalation list chased it.
 */
function deptOverduePredicate(dept: DeptFilterKey): string {
  // Held by Central Visibility, no department may work on it: nothing is late.
  return `(COALESCE(o.clearance_status, '') <> 'Hold' AND ${deptOverdueOwn(dept)})`;
}

function deptOverdueOwn(dept: DeptFilterKey): string {
  // Planning is late against its own readiness date: an EC whose date has
  // passed and that is not ready as planned — a Spare Fully ready, a Pump
  // at least Partial ready (its date is its lot's).
  if (dept === "planning") {
    return `EXISTS (SELECT 1 FROM order_items it JOIN order_planning opl ON opl.item_id = it.id
                    WHERE it.order_id = o.id
                      AND opl.planning_readiness_date < ${TODAY_IST}
                      AND NOT ${PLANNING_DATE_MET_SQL("it", "opl")})`;
  }
  // Assembly & Packing is late against Planning's readiness date: an EC (or
  // a readiness lot of it) past that date and not packed yet.
  if (dept === "assembly") {
    return `EXISTS (SELECT 1 FROM order_items it
                    WHERE it.order_id = o.id
                      AND ${assemblyDueSql("it")} < ${TODAY_IST})`;
  }
  // Drawing is late against its own readiness date only (none set, not late),
  // while an EC still waits on it to send its GAD, curve (where asked) or part
  // drawings — not on the client's approval, nor the SO's Open / Closed.
  if (dept === "drawing") {
    return `(o.drg_readiness_date < ${TODAY_IST}
             AND EXISTS (SELECT 1 FROM order_items it
                          WHERE it.order_id = o.id AND NOT (${NO_DRG}) AND NOT ${ecDrawingSentSql("it", "o")}))`;
  }
  // Purchase is late against its target date while the SO is still Open on
  // its page (an EC with no BOI items has nothing to buy): a Closed SO is
  // never overdue.
  if (dept === "purchase") {
    return `(o.purchase_target_date < ${TODAY_IST} AND ${soPurchaseStateSql("o")} = 'Open')`;
  }
  // Quality is late on an EC aligned more than 24 hours ago with its documents not all in.
  if (dept === "quality") {
    return `(NOT (${NO_QC}) AND EXISTS (SELECT 1 FROM order_items it
                                       WHERE it.order_id = o.id AND ${ecQcOverdueSql("it", "o")}))`;
  }
  const column = DEPT_TARGET_COLUMN[dept];
  if (!column) return "FALSE";
  const outstanding = isPerEcDept(dept)
    ? `EXISTS (SELECT 1 FROM order_items it
                WHERE it.order_id = o.id AND NOT (${ecDonePredicate(dept)}))`
    : `lower(${orderStatusSql("o")}) <> 'fully dispatch'`;
  return `(${column} < ${TODAY_IST} AND ${outstanding})`;
}

/** A Spare SO with an EC still to be made ready whose readiness date is past 5 days of the SO Sent to PPC Date. */
const SPARE_OVER_FIVE_SQL = `EXISTS (SELECT 1 FROM order_items s5 JOIN order_planning p5 ON p5.item_id = s5.id
                                    WHERE s5.order_id = o.id AND ${spareEcSql("s5", "o")} AND ${readinessOverSql("p5", "o")})`;

/** A Spare SO with an EC still Date awaited past 24 hours of the SO Sent to PPC Date. */
const SPARE_AWAITED_LATE_SQL = `EXISTS (SELECT 1 FROM order_items s24 LEFT JOIN order_planning p24 ON p24.item_id = s24.id
                                       WHERE s24.order_id = o.id AND ${spareEcSql("s24", "o")} AND ${dateAwaitedLateSql("p24", "o")})`;

/** A Pump SO with a pump EC still Date awaited past 3 days of the SO Sent to PPC Date. */
const PUMP_AWAITED_LATE_SQL = `EXISTS (SELECT 1 FROM order_items pw LEFT JOIN order_planning ppw ON ppw.item_id = pw.id
                                      WHERE pw.order_id = o.id AND NOT (${spareEcSql("pw", "o")}) AND ${pumpAwaitedLateSql("ppw", "o")})`;

/** A Pump SO with a pump EC still to be made ready whose readiness date is past 3 weeks (6 Non Standard). */
const PUMP_OVER_SQL = `EXISTS (SELECT 1 FROM order_items pv JOIN order_planning ppv ON ppv.item_id = pv.id
                              WHERE pv.order_id = o.id AND NOT (${spareEcSql("pv", "o")}) AND ${pumpReadinessOverSql("ppv", "o")})`;

/**
 * A Spare SO Fully ready with every EC fully packed, yet not all gone out:
 * what holds it is then a hold (CV, Accounts, Dispatch) or Dispatch itself.
 */
const SPARE_PACKED_UNDISPATCHED_SQL = `(${SO_PLANNING_STATUS} = 'Fully ready'
       AND EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id)
       AND NOT EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id
                        AND ${ASSEMBLY_STATE_SQL("it")} IS DISTINCT FROM 'Fully packed')
       AND lower(${orderStatusSql("o")}) <> 'fully dispatch')`;

/**
 * Packing: the SO (alias o) Fully packed — a Pump's packing, a Spare's lots —
 * and not Fully dispatch yet.
 */
/** A Stock SO at Dispatch: marked For stock by Dispatch, or of Bill Mode Stock. */
export const STOCK_SO_SQL = `(COALESCE(o.dispatch_for_stock, '') = 'Yes' OR COALESCE(o.bill_mode, '') = 'Stock')`;

/** Packing slips made from this day (IST) are counted when they have no picture link. */
export const SLIP_PICTURE_FROM = "2026-12-24";

/**
 * The SO (alias o) has a packing slip made from SLIP_PICTURE_FROM with no picture link yet.
 * A slip Assembly & Packing marked "Picture not needed" is not counted.
 */
export const SLIP_WITHOUT_PICTURE_SQL = `EXISTS (
  SELECT 1 FROM order_packing_slips nps
   WHERE nps.order_id = o.id AND nps.kind = 'actual'
     AND (nps.created_at AT TIME ZONE 'Asia/Kolkata')::date >= DATE '${SLIP_PICTURE_FROM}'
     AND NOT nps.picture_not_needed
     AND NOT EXISTS (SELECT 1 FROM order_picture_links npl WHERE npl.packing_slip_id = nps.id))`;

/** Packing's card: SOs with a slip from SLIP_PICTURE_FROM that has no picture. */
export function slipNoPictureCard(clear: Record<string, string | null>): KpiCardDef {
  return {
    key: "nopic",
    label: "Slip without picture",
    sql: SLIP_WITHOUT_PICTURE_SQL,
    params: { ...clear, nopic: "1" },
    tone: "danger",
    note: "Slips from 24 Dec",
  };
}

export function packedUndispatchedSql(): string {
  return `(${ownDeptStatusPredicate("assembly", "Fully packed")} AND lower(${orderStatusSql("o")}) <> 'fully dispatch')`;
}

/** Central Visibility (Mitali) holds the SO. */
const CV_HOLD_SQL = `COALESCE(o.clearance_status, '') = 'Hold'`;

/**
 * A department status. Central Visibility's hold is a badge on the SO, not a
 * status: the department's status stays what its work says, held or not
 * ("Hold" — from an old link — still finds the SOs CV holds; Dispatch's Hold
 * is its own). An SO on a work hold (Accounts, Dispatch) keeps its status too: the hold cards count it as well.
 */
function withCvHold(dept: DeptFilterKey, status: string, own: () => string): string {
  if (status === NOT_APPLICABLE) return own();
  // Dispatch's Hold and Planning's Hold are their own statuses; elsewhere Hold is Central Visibility's.
  if (status === HOLD) return dept === "dispatch" || dept === "planning" ? own() : CV_HOLD_SQL;
  return `(${own()})`;
}

function deptStatusPredicate(dept: DeptFilterKey, status: string): string {
  return withCvHold(dept, status, () => ownDeptStatusPredicate(dept, status));
}

/**
 * A status on the Orders list, where Assembly and Packing are two: Assembly a
 * Pump SO's assembly alone (whatever its packing), Packing a Pump's packing or
 * a Spare's lots being packed — once the SO has reached them.
 */
function listDeptStatusPredicate(dept: ListDeptKey, status: string): string {
  if (dept !== "assembly" && dept !== "packing") return deptStatusPredicate(dept, status);
  const pumpSo = `EXISTS (SELECT 1 FROM order_items ps WHERE ps.order_id = o.id AND NOT (${spareEcSql("ps", "o")}))`;
  return withCvHold("assembly", status, () => {
    if (dept === "assembly") return `${SO_REACHED_ASSEMBLY} AND ${pumpSo} AND ${soStageStatusSql("assembly", "o")} = ${lit(status)}`;
    const spareWord = status === "Pending" ? "In Progress" : status;
    return `${SO_REACHED_ASSEMBLY} AND ((${pumpSo} AND ${soStageStatusSql("packing", "o")} = ${lit(status)})
             OR (NOT ${pumpSo} AND ${SO_ASSEMBLY_STATUS} = ${lit(spareWord)}))`;
  });
}

/** The SO (alias o) has an EC: until it does it reaches Drawing, Purchase, Quality and Planning not at all. */
const HAS_EC_SQL = `EXISTS (SELECT 1 FROM order_items hi WHERE hi.order_id = o.id)`;

function ownDeptStatusPredicate(dept: DeptFilterKey, status: string): string {
  if (!isPerEcDept(dept)) return `(${soState(dept, status)})`;
  // Planning and Assembly & Packing go by the SO's own status, not any one EC's.
  if (dept === "planning") return `${HAS_EC_SQL} AND ${SO_PLANNING_STATUS} = ${lit(status)}`;
  if (dept === "assembly") {
    // As the SO's tag reads, once it has reached Assembly & Packing: a Pump its
    // assembly until its packing starts, then its packing; a Spare its lots
    // (Pending until packed).
    const pumpSo = `EXISTS (SELECT 1 FROM order_items ps WHERE ps.order_id = o.id AND NOT (${spareEcSql("ps", "o")}))`;
    const pump = `(CASE WHEN ${soStageStatusSql("packing", "o")} <> 'Packing pending' THEN ${soStageStatusSql("packing", "o")}
                        ELSE ${soStageStatusSql("assembly", "o")} END)`;
    const word = status === "Packed" ? "Fully packed" : status;
    const spareWord = word === "Pending" ? "In Progress" : word;
    return `${SO_REACHED_ASSEMBLY} AND ((${pumpSo} AND ${pump} = ${lit(word)})
             OR (NOT ${pumpSo} AND ${SO_ASSEMBLY_STATUS} = ${lit(spareWord)}))`;
  }
  return `EXISTS (SELECT 1 FROM order_items it
                   WHERE it.order_id = o.id AND (${ecState(dept, status)}))`;
}

/**
 * Whether a department has signed this SO off. Per-EC departments sign off
 * each EC, and an SO qualifies when any of its ECs does — the same "any EC"
 * reading the status filter uses, so an SO that is part-way through shows up
 * under both answers.
 */
function signOffPredicate(dept: DeptFilterKey, signOff: SignOff): string {
  const d = lit(dept);
  if (!isPerEcDept(dept)) {
    const signed = `EXISTS (SELECT 1 FROM order_dept_completions c
                             WHERE c.order_id = o.id AND c.item_id IS NULL
                               AND c.dept = ${d})`;
    return signOff === "completed" ? signed : `NOT ${signed}`;
  }
  return signOff === "completed"
    ? `EXISTS (SELECT 1 FROM order_items it
                JOIN order_dept_completions c ON c.item_id = it.id AND c.dept = ${d}
               WHERE it.order_id = o.id)`
    : `EXISTS (SELECT 1 FROM order_items it
               WHERE it.order_id = o.id
                 AND NOT EXISTS (SELECT 1 FROM order_dept_completions c
                                  WHERE c.item_id = it.id AND c.dept = ${d}))`;
}

/**
 * The WHERE clause for an orders-list filter, with its parameters numbered
 * from $1. Values go in as parameters; the only inlined text is department
 * keys and statuses, which come from fixed lists and pass through lit().
 */
/**
 * The filter as clauses over an `orders o` alias, with parameters numbered
 * from `startAt` — so a queue that already has parameters of its own can AND
 * this in rather than growing a second dialect of the same filter.
 */
/**
 * A test SO, kept out of every count: its SO No. names TEST (SO26/1/TEST,
 * SO26/1/TEST-SPARE), or a 360° View account made it (lib/test-orders).
 */
export const TEST_SO_SQL = (o: string) => `(${o}.is_test OR upper(COALESCE(${o}.so_no, '')) LIKE '%/TEST%')`;
/** The same, for a row already read. */
export const isTestSo = (soNo: unknown) => String(soNo ?? "").toUpperCase().includes("/TEST");

/** The SO is on hold, as this department reads it (soHoldSql). */
export function onHoldSql(dept?: string | null): string {
  return soHoldSql("o", dept);
}

/**
 * A department's hold card: its open SOs Central Visibility holds. An SO on
 * an Accounts or Dispatch hold has no card of its own: it counts at its status.
 */
export function totalHoldCard(dept: string, clear: Record<string, string | null>, group?: string): KpiCardDef[] {
  const g = group ? { group } : {};
  return [
    // Only Central Visibility's hold has a card: an SO on any other hold counts at its status.
    // Assembly and Packing have all three: CV's, Accounts' and Dispatch's.
    ...HOLD_BY.filter((by) => by === "cv" || dept === "assembly").map(
      (by): KpiCardDef => ({
        key: `hold:${by}`,
        label: HOLD_BY_LABEL[by],
        ...g,
        sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
        params: { ...clear, hold: by },
        tone: "danger",
      })
    ),
  ];
}

/** No test SO in a card or the list a card gives — unless the page lists test SOs only (its Test SOs switch). */
const noTestSql = (f: OrderListFilter | undefined) => (f?.testOnly ? "TRUE" : `NOT ${TEST_SO_SQL("o")}`);

function orderListClauses(
  f: OrderListFilter,
  startAt = 0
): { clauses: string[]; params: unknown[] } {
  const params: unknown[] = [];
  const p = (value: unknown) => {
    params.push(value);
    return `$${startAt + params.length}`;
  };
  const clauses: string[] = [];
  // Facets match the trimmed value, the same way their options are listed.
  const facet = (column: string, values: string[]) =>
    `TRIM(COALESCE(${column}, '')) = ANY(${p(values)}::text[])`;

  if (f.search) clauses.push(orderSearchSql(p(likePattern(f.search))));
  if (f.zones.length) clauses.push(facet("o.zone", f.zones));
  // The SO's primary rep, unless "Rep as" asks for either or the secondary.
  if (f.reps.length) clauses.push(repMatchSql("o", p(repKeys(f.reps)), repAsOf(f.repAs)));
  if (f.markets.length) clauses.push(facet("o.market_type", f.markets));
  if (f.clients?.length) clauses.push(facet("o.client_name", f.clients));
  // How the SO is paid: any of the chosen terms among its lines, or "Not set"
  // — no term lines and no terms written out either. An FR or Stock SO is a
  // replacement: it has no payment terms by design (REPLACEMENT), never Not set.
  if (f.paymentTerms.length) {
    const terms = f.paymentTerms.filter((t) => t !== NOT_SET && t !== REPLACEMENT);
    const any: string[] = [];
    if (terms.length) {
      any.push(`EXISTS (SELECT 1 FROM order_payment_terms ptf
                         WHERE ptf.order_id = o.id
                           AND TRIM(COALESCE(ptf.term, '')) = ANY(${p(terms)}::text[]))`);
    }
    // Replacement: an FR or Stock SO.
    if (f.paymentTerms.includes(REPLACEMENT)) {
      any.push(`COALESCE(TRIM(o.bill_mode), '') IN (${CHALLAN_MODES.map((m) => `'${m}'`).join(", ")})`);
    }
    if (f.paymentTerms.includes(NOT_SET)) {
      any.push(`(NOT EXISTS (SELECT 1 FROM order_payment_terms ptf
                              WHERE ptf.order_id = o.id AND NULLIF(TRIM(ptf.term), '') IS NOT NULL)
                AND NULLIF(TRIM(o.payment_terms), '') IS NULL
                AND COALESCE(TRIM(o.bill_mode), '') NOT IN (${CHALLAN_MODES.map((m) => `'${m}'`).join(", ")}))`);
    }
    clauses.push(`(${any.join(" OR ")})`);
  }
  // Clearance: Clear (blank counts as Clear) or Hold; and the reasons for a Hold.
  if (f.clearance.length) {
    clauses.push(`COALESCE(NULLIF(TRIM(o.clearance_status), ''), 'Clear') = ANY(${p(f.clearance)}::text[])`);
  }
  if (f.holdReasons.length) {
    clauses.push(`(COALESCE(o.clearance_status, '') = 'Hold' AND ${facet("o.clearance_hold_reason", f.holdReasons)})`);
  }
  // Accounts' own Hold / Clear (blank counts as Clear), and its reasons for a Hold.
  if (f.accountsHold.length) {
    // Blank is Not set: Accounts has said neither Clear nor Hold.
    clauses.push(`COALESCE(NULLIF(TRIM(o.accounts_hold_status), ''), ${lit(NOT_SET)}) = ANY(${p(f.accountsHold)}::text[])`);
  }
  // Dispatch's own Hold (the SO's status), by its reason ("reason · remarks" saved).
  if (f.dispatchHoldReasons?.length) {
    clauses.push(`(COALESCE(o.status_override, '') = 'Hold' AND (${f.dispatchHoldReasons
      // The reasons are a fixed list (no % or _), so LIKE needs no escaping.
      .map((r) => `(btrim(COALESCE(o.status_reason, '')) = ${lit(r)} OR btrim(COALESCE(o.status_reason, '')) LIKE ${lit(`${r} · %`)})`)
      .join(" OR ")}))`);
  }
  if (f.accountsHoldReasons.length) {
    clauses.push(`(COALESCE(o.accounts_hold_status, '') = 'Hold' AND ${facet("o.accounts_hold_reason", f.accountsHoldReasons)})`);
  }
  if (f.paymentStatuses.length) {
    const statuses = f.paymentStatuses.filter((m) => m !== NOT_SET);
    const any: string[] = [];
    if (statuses.length) any.push(`EXISTS (SELECT 1 FROM order_accounts pa WHERE pa.order_id = o.id AND ${facet("pa.payment_status", statuses)})`);
    if (f.paymentStatuses.includes(NOT_SET)) {
      any.push(`NOT EXISTS (SELECT 1 FROM order_accounts pa WHERE pa.order_id = o.id AND NULLIF(TRIM(pa.payment_status), '') IS NOT NULL)`);
    }
    clauses.push(`(${any.join(" OR ")})`);
  }
  // The SO's dispatch status, as Dispatch sets it.
  // Where Dispatch has got to, as Dispatch reads it: Pending only once the SO is
  // at Dispatch (a numbered packing slip); Not at Dispatch yet before that.
  if (f.dispatchStatuses.length) clauses.push(`(${f.dispatchStatuses.map((st) => soState("dispatch", st)).join(" OR ")})`);
  // The Orders list (Pump): the SO's base plate and wooden box stage.
  if (f.basePlate?.length || f.woodenBox?.length || f.alignment?.length)
    clauses.push(alignmentRestrict({ basePlate: f.basePlate ?? [], woodenBox: f.woodenBox ?? [], alignment: f.alignment ?? [] }));
  // Dispatch's queue: where Proforma Invoice and Accounts have got to on the SO.
  if (f.piStatuses?.length) clauses.push(`(${f.piStatuses.map((st) => soState("billing", st)).join(" OR ")})`);
  if (f.accountsStatuses?.length) clauses.push(`(${f.accountsStatuses.map((st) => soState("accounts", st)).join(" OR ")})`);
  // Dispatch: the SO's stage in Invoice → Dispatch → Docket & LR.
  if (f.dispatchStages.length) clauses.push(`${dispatchStageSql("o")} = ANY(${p(f.dispatchStages)}::text[])`);
  // The Orders list: the SO's own Order Status, as its column reads it.
  if (f.orderStatuses?.length) clauses.push(`${ORDER_STATUS_SQL} = ANY(${p(f.orderStatuses)}::text[])`);
  // Planning's Pump view: a pump EC that is all of what is picked.
  if (f.pumpTypes?.length || f.models?.length || f.internalModels?.length) {
    const on = [
      f.pumpTypes?.length ? `TRIM(COALESCE(s.pump_type, '')) = ANY(${p(f.pumpTypes)}::text[])` : "",
      f.models?.length ? `TRIM(COALESCE(s.model_no, '')) = ANY(${p(f.models)}::text[])` : "",
      f.internalModels?.length ? `TRIM(COALESCE(s.internal_model, '')) = ANY(${p(f.internalModels)}::text[])` : "",
    ].filter(Boolean);
    clauses.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB') AND ${on.join(" AND ")})`);
  }
  if (f.categories?.length) {
    const cats = f.categories.filter((m) => m !== NOT_SET);
    const any: string[] = [];
    if (cats.length) any.push(facet("o.so_category", cats));
    if (f.categories.includes(NOT_SET)) any.push(`NULLIF(TRIM(o.so_category), '') IS NULL`);
    clauses.push(`(${any.join(" OR ")})`);
  }
  if (f.billModes.length) {
    const modes = f.billModes.filter((m) => m !== NOT_SET);
    const any: string[] = [];
    if (modes.length) any.push(facet("o.bill_mode", modes));
    if (f.billModes.includes(NOT_SET)) any.push(`NULLIF(TRIM(o.bill_mode), '') IS NULL`);
    clauses.push(`(${any.join(" OR ")})`);
  }
  if (f.types.length) {
    // The type is the SO's, or any of its ECs' — the pipeline reads each EC
    // by its own item type, falling back to the order's.
    const t = p(f.types);
    clauses.push(`(TRIM(COALESCE(o.order_type, '')) = ANY(${t}::text[])
                   OR EXISTS (SELECT 1 FROM order_items s
                               WHERE s.order_id = o.id
                                 AND TRIM(COALESCE(s.item_type, '')) = ANY(${t}::text[])))`);
  }
  if (f.dept === "planning" && f.packingStatuses.length) {
    // The SO at Planning's status, with an EC at the packing asked.
    clauses.push(planningPacking(f));
  } else if (f.dept && f.deptStatuses.length) {
    const dept = f.dept;
    clauses.push(`(${f.deptStatuses.map((s) => deptStatusPredicate(dept, s)).join(" OR ")})`);
  }
  // A department status is no Only Billing SO's — not even Billing's.
  if (f.dept && (f.deptStatuses.length || f.packingStatuses.length)) {
    clauses.push(`NOT ${onlyBillingSql("o")}`);
  }
  // The Orders list: several departments at once — any ticked status within
  // a department, every department ticked.
  for (const [k, statuses] of Object.entries(f.deptStatusMulti ?? {})) {
    if (!statuses?.length) continue;
    const dept = k as ListDeptKey;
    clauses.push(`(${statuses.map((s) => listDeptStatusPredicate(dept, s)).join(" OR ")})`);
  }
  if (f.dept && f.signOff) clauses.push(signOffPredicate(f.dept, f.signOff));
  if (f.dept && f.overdue) clauses.push(deptOverduePredicate(f.dept));
  if (f.dept === "planning" && f.over5) clauses.push(SPARE_OVER_FIVE_SQL);
  if (f.dept === "planning" && f.await24) clauses.push(SPARE_AWAITED_LATE_SQL);
  if (f.dept === "planning" && f.pumpAwait3) clauses.push(PUMP_AWAITED_LATE_SQL);
  if (f.dept === "planning" && f.pumpOver) clauses.push(PUMP_OVER_SQL);
  if (f.dept === "planning" && f.packedUndispatched) clauses.push(SPARE_PACKED_UNDISPATCHED_SQL);
  if (f.dept === "assembly" && f.packedUndispatched) clauses.push(packedUndispatchedSql());
  if (f.dept === "assembly" && f.slipNoPicture) clauses.push(SLIP_WITHOUT_PICTURE_SQL);
  if (f.dept === "dispatch" && f.stockSo) clauses.push(STOCK_SO_SQL);
  // A cancelled or diverted SO has no department work left: a department's
  // status (or overdue) never matches it, whatever its status was left at.
  if (
    (f.dept && (f.deptStatuses.length || f.packingStatuses.length || f.overdue)) ||
    Object.values(f.deptStatusMulti ?? {}).some((v) => v?.length)
  ) {
    clauses.push(orderOpenSql("o"));
  }
  // Packed by Assembly & Packing and not yet gone: Dispatch's own shortlist.
  if (f.ready) clauses.push(READY_TO_DISPATCH);
  // A Spare lot packed but on no packing slip: nothing for Dispatch to send.
  if (f.noSlip) clauses.push(`EXISTS (${PACKED_LOT_WITHOUT_SLIP_SQL("o")})`);
  // On hold, by Central Visibility or by Accounts.
  // A cancelled or diverted SO is on no hold that matters.
  if (f.onHold) clauses.push(`${f.holdBy ? holdBySql(f.holdBy) : onHoldSql(f.dept)} AND ${orderOpenSql("o")}`);
  // Only Billing: sent to Billing alone.
  if (f.onlyBilling) clauses.push(`COALESCE(o.only_billing, '') = 'Yes'`);
  // SO Sent to PPC: Yes once its date is entered; blank is No. Never an Only Billing SO.
  if (f.sentPpc === "yes") clauses.push(`o.so_handover_date IS NOT NULL AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)}`);
  // Not sent to PPC: a cancelled or diverted SO no longer has to be, and an Only Billing one never goes.
  if (f.sentPpc === "no") clauses.push(`o.so_handover_date IS NULL AND ${orderOpenSql("o")} AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)}`);
  // Central Visibility's 24-hour TAT: any of those picked.
  if (f.cvTat?.length) clauses.push(`(${f.cvTat.map(cvTatSql).join(" OR ")})`);
  // Dispatch's 24-hour TAT: any of those picked.
  if (f.dispatchTat?.length) clauses.push(`(${f.dispatchTat.map(dispatchTatSql).join(" OR ")})`);
  if (f.packingTat?.length) {
    // Packing's Spare view: its lots' clock starts at ready; the Pump view's at alignment.
    const kind = f.types.length > 0 && f.types.every((t) => t.toLowerCase() === "spare") ? "spare" : "pump";
    clauses.push(`(${f.packingTat.map((v) => packingTatSql(v, kind)).join(" OR ")})`);
  }
  // Alignment's TAT (To Be Dispatch Date − 1 working day): any of those picked.
  if (f.alignmentTat?.length) clauses.push(`(${f.alignmentTat.map(alignmentTatSql).join(" OR ")})`);
  // Versioned: a new version made of the SO (v1 on); Not versioned: still v0.
  if (f.versioned === "yes") clauses.push(`COALESCE(o.version_no, 0) > 0`);
  if (f.versioned === "no") clauses.push(`COALESCE(o.version_no, 0) = 0`);
  // The PO / Quotation search (its own box on the Orders list).
  if (f.refSearch) {
    const t = p(likePattern(f.refSearch));
    clauses.push(`(o.po_no ILIKE ${t} OR o.quotation_no ILIKE ${t})`);
  }
  // One SO field, filled or pending. Pending is blank where the field applies.
  if (f.field) {
    const def = FIELD_FILTER_FIELDS.find((x) => x.column === f.field!.column);
    if (def) {
      clauses.push(
        f.field.state === "filled"
          ? `(${filledSql(def)})`
          : `((${appliesSql(def)}) AND NOT (${filledSql(def)}))`
      );
    }
  }

  if (f.from || f.to) {
    const range = (column: string) =>
      [
        f.from ? `${column} >= ${p(f.from)}::date` : null,
        f.to ? `${column} <= ${p(f.to)}::date` : null,
      ]
        .filter(Boolean)
        .join(" AND ");
    if (f.dateField === "dept_target") {
      // The chosen department own target column. Billing and Accounts have
      // none, so a date range on their queue matches nothing rather than
      // quietly falling through to somebody else date.
      const column = f.dept ? DEPT_TARGET_COLUMN[f.dept] : undefined;
      clauses.push(column ? range(column) : "FALSE");
    } else if (f.dateField === "so_date") clauses.push(range("o.so_date"));
    else if (f.dateField === "dispatch_target") clauses.push(range("o.dispatch_target_date"));
    else if (f.dateField === "to_be_dispatch") clauses.push(tbdRangeSql("o", range));
    else if (f.dateField === "dispatch_date") {
      // Any of the SO's dispatches that went out in the range.
      clauses.push(`EXISTS (SELECT 1 FROM order_invoices dd WHERE dd.order_id = o.id AND ${range("dd.dispatch_date")})`);
    } else if (f.dateField === "invoice_date") {
      // Any of the SO's invoices dated in the range.
      clauses.push(`EXISTS (SELECT 1 FROM order_invoices di WHERE di.order_id = o.id AND ${range("di.invoice_date")})`);
    }
    else if (f.dateField === "readiness") {
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_planning rpl ON rpl.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("rpl.planning_readiness_date")})`);
    } else if (f.dateField === "assembly_plan") {
      // Assembly & Packing's planned assembly date on any of the SO's pump lots.
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_lot_assembly pla ON pla.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("pla.plan_date")})`);
    } else if (f.dateField === "assembly_actual") {
      // The day any of the SO's pump lots was assembled (an assembly entry ticked done).
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_lot_assembly ala ON ala.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("ala.assembled_date")})`);
    } else if (f.dateField === "packing") {
      // Assembly & Packing's planned packing date on any of the SO's lots.
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_ready_lots prl ON prl.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("prl.packing_plan_date")})`);
    } else if (f.dateField === "packing_actual") {
      // The day any of the SO's lots was packed.
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_ready_lots pkl ON pkl.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("pkl.packed_date")})`);
    } else if (f.dateField === "alignment_plan" || f.dateField === "alignment_actual") {
      // A pump lot needing alignment: its planned day, or the day it was aligned.
      const col = f.dateField === "alignment_plan" ? "arl.alignment_plan_date" : "arl.alignment_date";
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_ready_lots arl ON arl.item_id = s.id
                             WHERE s.order_id = o.id AND arl.final_alignment = 'Yes' AND ${range(col)})`);
    } else if (f.dateField === "drg_readiness") clauses.push(range("o.drg_readiness_date"));
    else if (f.dateField === "versioned") {
      // The day a new version of the SO was made (any of its versions), India time.
      clauses.push(`EXISTS (SELECT 1 FROM order_versions vv WHERE vv.order_id = o.id AND ${range("(vv.created_at AT TIME ZONE 'Asia/Kolkata')::date")})`);
    }
    else if (f.dateField === "sent_ops") clauses.push(range("o.ec_sent_operation_date"));
    else if (f.dateField === "po_date") clauses.push(range("o.customer_po_date"));
    else if (f.dateField === "complaint_date") clauses.push(range("o.complaint_date"));
    else if (f.dateField === "boi_expected") {
      // A bought-out item's expected receipt date (the vendor's), on any EC of the SO.
      clauses.push(`EXISTS (SELECT 1 FROM order_items s JOIN order_boi_items xb ON xb.item_id = s.id
                             WHERE s.order_id = o.id AND ${range("xb.expected_receipt_date")})`);
    }
    else if (f.dateField === "payment_confirmed") {
      // A payment confirmed in the range: on any PI, any term line, or the SO itself.
      clauses.push(`(EXISTS (SELECT 1 FROM order_billing_docs pcd WHERE pcd.order_id = o.id AND ${range("pcd.pi_confirmed_date")})
                OR EXISTS (SELECT 1 FROM order_payment_terms pct WHERE pct.order_id = o.id AND ${range("pct.term_confirmed_date")})
                OR EXISTS (SELECT 1 FROM order_accounts pca WHERE pca.order_id = o.id AND ${range("pca.payment_confirmed_date")}))`);
    }
    else if (f.dateField === "ec_date") {
      clauses.push(`EXISTS (SELECT 1 FROM order_items s
                             WHERE s.order_id = o.id AND ${range("s.ec_date")})`);
    } else {
      // Completed on: the chosen department's sign-off, or — with none chosen
      // — any department's, which answers "what got finished this week?".
      const dept = f.dept ? ` AND c.dept = ${lit(f.dept)}` : "";
      clauses.push(`EXISTS (SELECT 1 FROM order_dept_completions c
                             WHERE c.order_id = o.id${dept}
                               AND ${range("c.completed_on")})`);
    }
  }
  // A department page's Test SOs switch: test orders only.
  if (f.testOnly) clauses.push("o.is_test");

  return { clauses, params };
}

/**
 * A Rep Manager picked in the Rep filter stands for their team too: the
 * reps who report to them in the sales portal (manager_reps), as Rep Manager
 * accounts see them — or, picked in the second filter, only those of them
 * named there (themself, some of their reps). A Rep or Rep Manager's own
 * login is already settled by scopeToRep. Fails narrow: the sales portal
 * unread, the names stay as picked.
 */
async function withRepTeams<F extends { reps: string[]; repTeam?: string[]; repScope?: string[] }>(f: F): Promise<F> {
  if (f.repScope || !f.reps.length) return f;
  const managers = await query<{ email: string; name: string }>(
    `SELECT lower(trim(email)) AS email, trim(full_name) AS name FROM users
      WHERE role = 'rep_manager' AND lower(trim(full_name)) = ANY($1::text[])`,
    [f.reps.map((r) => r.trim().toLowerCase())]
  );
  if (managers.rows.length === 0) return f;
  let teams: Map<string, string[]>;
  try {
    teams = await listTeams();
  } catch (error) {
    console.error("withRepTeams: could not read teams:", error);
    return f;
  }
  const key = (n: string) => n.trim().toLowerCase();
  const chosen = new Set((f.repTeam ?? []).map(key));
  const names = new Map(f.reps.map((r) => [key(r), r]));
  for (const m of managers.rows) {
    const team = (teams.get(m.email) ?? []).map((n) => n.trim());
    const members = [m.name, ...team];
    // Who of theirs was picked; none of them, all of them.
    const some = members.filter((n) => chosen.has(key(n)));
    if (some.length) names.delete(key(m.name));
    for (const n of some.length ? some : team) names.set(key(n), n);
  }
  return { ...f, reps: [...names.values()] };
}

/**
 * Whether an SO is a Spare or a Pump one, by its ECs — so a link to it opens
 * a Spare / Pump queue on the side that holds it. Null when it has both, or
 * none.
 */
export async function orderEcKind(orderId: string | null | undefined): Promise<"spare" | "pump" | null> {
  if (!orderId || !UUID_RE.test(orderId)) return null;
  const r = await query<{ spare: boolean; pump: boolean }>(
    `SELECT bool_or(${spareEcSql("it", "o")}) AS spare, bool_or(NOT (${spareEcSql("it", "o")})) AS pump
       FROM orders o JOIN order_items it ON it.order_id = o.id WHERE o.id = $1`,
    [orderId]
  );
  const k = r.rows[0];
  if (!k) return null;
  if (k.pump && !k.spare) return "pump";
  if (k.spare && !k.pump) return "spare";
  return null;
}

/** The filter as a WHERE clause of its own, for the queries it owns. */
/**
 * The Orders list (its page, cards, PDF and exports): only SOs with an SO No.
 * One still without is Order Making's, not yet an order to follow.
 */
const HAS_SO_NO = `NULLIF(btrim(o.so_no), '') IS NOT NULL`;

/**
 * The SO's (alias o) own Order Status, as the Orders list's column works it
 * out (orderStatusOf): Canceled or Diverted as closed, Closed once fully
 * dispatched, Active-Hold under any hold, else Active.
 */
export const ORDER_STATUS_SQL = `(CASE
    WHEN ${orderStatusSql("o")} = 'Cancelled by client' THEN 'Canceled'
    WHEN ${orderStatusSql("o")} = 'Diverted' THEN 'Diverted'
    WHEN ${orderStatusSql("o")} = 'Fully dispatch' THEN 'Closed'
    WHEN ${soHoldSql("o")} THEN 'Active-Hold'
    ELSE 'Active' END)`;

/** A column of the Orders list that filters from its header. */
export type OrderColumnKey = "bill_mode" | "order_status" | `dept:${ListDeptKey}`;

/**
 * What a column of the Orders list holds, for its header's filter: each value
 * it can take, and how many SOs of the list as filtered (less the column's
 * own pick) have it.
 */
export async function orderListColumnFacets(
  filter: OrderListFilter,
  column: OrderColumnKey,
  extraRestrict?: string | null
): Promise<{ value: string; count: number }[]> {
  let f: OrderListFilter = { ...filter };
  let options: { value: string; sql: string }[];
  if (column === "bill_mode") {
    f = { ...f, billModes: [] };
    options = BILL_MODE_FILTER_OPTIONS.map((v) => ({
      value: v,
      sql: v === NOT_SET ? `NULLIF(TRIM(o.bill_mode), '') IS NULL` : `TRIM(COALESCE(o.bill_mode, '')) = ${lit(v)}`,
    }));
  } else if (column === "order_status") {
    f = { ...f, orderStatuses: [] };
    options = ORDER_STATUS_OPTIONS.map((v) => ({ value: v, sql: `${ORDER_STATUS_SQL} = ${lit(v)}` }));
  } else {
    const dept = column.slice(5) as ListDeptKey;
    if (!LIST_DEPT_KEYS.includes(dept)) return [];
    const rest = { ...f.deptStatusMulti };
    delete rest[dept];
    f = { ...f, deptStatusMulti: rest };
    // As the Departments filter reads them: an open SO at that status.
    options = listStatusesFor(dept, f.types).map((v) => ({ value: v, sql: `(${listDeptStatusPredicate(dept, v)}) AND ${orderOpenSql("o")}` }));
  }
  const listed = orderListWhere(await withRepTeams(f));
  const where = extraRestrict
    ? listed.where
      ? `${listed.where}\n        AND (${extraRestrict})`
      : `WHERE ${extraRestrict}`
    : listed.where;
  const r = await query<Record<string, string>>(
    `SELECT ${options.map((o, i) => `count(*) FILTER (WHERE ${o.sql}) AS c${i}`).join(", ")} FROM orders o ${where}`,
    listed.params
  );
  const row = r.rows[0] ?? {};
  return options.map((o, i) => ({ value: o.value, count: Number(row[`c${i}`] ?? 0) }));
}

function orderListWhere(f: OrderListFilter): { where: string; params: unknown[] } {
  const { clauses, params } = orderListClauses(f);
  clauses.push(HAS_SO_NO);
  // Test orders (lib/test-orders): on the list only for those who see them.
  if (!f.showTest) clauses.push("NOT o.is_test");
  return {
    where: clauses.length ? `WHERE ${clauses.join("\n        AND ")}` : "",
    params,
  };
}

/**
 * Every SO id matching the list filter — the whole result set, not one page.
 * The export needs this because the table only holds the current page's rows.
 */
export async function listOrderIdsMatching(filter: OrderListFilter): Promise<string[]> {
  const { where, params } = orderListWhere(await withRepTeams(filter));
  const result = await query<{ id: string }>(
    `SELECT o.id FROM orders o ${where} ORDER BY o.sl_no ASC`,
    params
  );
  return result.rows.map((r) => r.id);
}

/** The values each facet can take, from the whole table rather than a page. */
export type OrderListOptions = {
  zones: string[];
  reps: string[];
  markets: string[];
  types: string[];
  /** Client names. */
  clients: string[];
  /** Planning's Pump view: the pump ECs' Pump Types, Model Nos. and Internal Models. */
  pumpTypes: string[];
  models: string[];
  internalModels: string[];
  /** A Rep's names (their own, then a Rep Manager's team): the only reps offered. */
  repScope?: string[];
  /** Each Rep Manager with a team: themself, then the reps under them — what the second Rep filter offers. */
  repTeams?: Record<string, string[]>;
};

/** Each facet's distinct trimmed values, in one trip. */
export async function listOrderListOptions(scope?: { repScope?: string[] }): Promise<OrderListOptions> {
  const options = await allOrderListOptions();
  if (scope?.repScope) return { ...options, reps: scope.repScope, repScope: scope.repScope };
  return { ...options, repTeams: await repTeamOptions() };
}

/** Rep Managers with a team, for the second Rep filter. The sales portal unread, none: the first still works. */
async function repTeamOptions(): Promise<Record<string, string[]>> {
  try {
    const [managers, teams] = await Promise.all([
      query<{ email: string; name: string }>(
        `SELECT lower(trim(email)) AS email, trim(full_name) AS name FROM users
          WHERE role = 'rep_manager' AND trim(COALESCE(full_name, '')) <> ''`
      ),
      listTeams(),
    ]);
    const out: Record<string, string[]> = {};
    for (const m of managers.rows) {
      const team = (teams.get(m.email) ?? []).map((n) => n.trim()).filter((n) => n.toLowerCase() !== m.name.toLowerCase());
      if (team.length) out[m.name] = [m.name, ...team];
    }
    return out;
  } catch (error) {
    console.error("repTeamOptions: could not read teams:", error);
    return {};
  }
}

async function allOrderListOptions(): Promise<OrderListOptions> {
  const r = await query<{ facet: string; value: string }>(
    `SELECT DISTINCT 'zone' AS facet, TRIM(zone) AS value FROM orders WHERE TRIM(COALESCE(zone, '')) <> ''
     UNION SELECT DISTINCT 'rep', TRIM(reps) FROM orders WHERE TRIM(COALESCE(reps, '')) <> ''
     -- A secondary rep too: picking them shows the SOs they are on.
     UNION SELECT DISTINCT 'rep', TRIM(sr.n) FROM orders, unnest(string_to_array(secondary_reps, ',')) AS sr(n) WHERE TRIM(sr.n) <> ''
     -- A Rep Manager, even with no SOs of their own: picking them shows their team's.
     UNION SELECT DISTINCT 'rep', TRIM(full_name) FROM users WHERE role = 'rep_manager' AND TRIM(COALESCE(full_name, '')) <> ''
     UNION SELECT DISTINCT 'market', TRIM(market_type) FROM orders WHERE TRIM(COALESCE(market_type, '')) <> ''
     UNION SELECT DISTINCT 'client', TRIM(client_name) FROM orders WHERE TRIM(COALESCE(client_name, '')) <> ''
     UNION SELECT DISTINCT 'type', TRIM(order_type) FROM orders WHERE TRIM(COALESCE(order_type, '')) <> ''
     UNION SELECT DISTINCT 'type', TRIM(item_type) FROM order_items WHERE TRIM(COALESCE(item_type, '')) <> ''
     UNION SELECT DISTINCT 'ptype', TRIM(pump_type) FROM order_items WHERE item_type IN ('Pump', 'ROLB') AND TRIM(COALESCE(pump_type, '')) <> ''
     UNION SELECT DISTINCT 'model', TRIM(model_no) FROM order_items WHERE item_type IN ('Pump', 'ROLB') AND TRIM(COALESCE(model_no, '')) <> ''
     UNION SELECT DISTINCT 'imodel', TRIM(internal_model) FROM order_items WHERE item_type IN ('Pump', 'ROLB') AND TRIM(COALESCE(internal_model, '')) <> ''
     ORDER BY 1, 2`
  );
  const of = (facet: string) => r.rows.filter((x) => x.facet === facet).map((x) => x.value);
  return {
    zones: of("zone"), reps: of("rep"), markets: of("market"), types: of("type"), clients: of("client"),
    // Every Pump Type the form offers, and any other on an EC.
    pumpTypes: [...new Set([...PUMP_TYPE_OPTIONS.map((o) => o.value), ...of("ptype")])], models: of("model"), internalModels: of("imodel"),
  };
}

/** The most SOs one PDF carries. */
const ALL_ROWS_CAP = 5000;

export async function listOrdersPage(opts: {
  page: number;
  filter: OrderListFilter;
  /** Sl. No. or SO date; newest Sl. No. first when not given. */
  sort?: QueueSort | null;
  /** Every matching SO on one page (the PDF), up to a safety cap. */
  all?: boolean;
  /** Summary cards over the list as filtered, before its department statuses. */
  kpis?: KpiCardDef[];
  /** More SQL over o for the list (not the cards): the Pump card picked. */
  extraRestrict?: string | null;
  /** Add up what is still to invoice over every matching SO. */
  inHand?: boolean;
}): Promise<PageResult<OrderListRow> & { options: OrderListOptions; kpis?: KpiCard[]; inHand?: number }> {
  // A card clicked: the list is exactly what it counted (as pageOfOrderIds) —
  // the card's own condition over the filter less what it sets, SOs with an
  // SO No. and no test SO, as the cards count.
  const kf = opts.filter.kpiFilter;
  const picked =
    opts.kpis && opts.filter.kpiPicked && kf
      ? opts.kpis.find((c) => !c.measure && pickedValue(c.params) === opts.filter.kpiPicked)
      : undefined;
  const listFilter =
    picked && kf
      ? {
          ...opts.filter,
          dept: kf.dept,
          deptStatuses: kf.deptStatuses,
          deptStatusMulti: kf.deptStatusMulti,
          packingStatuses: kf.packingStatuses,
          dispatchStatuses: kf.dispatchStatuses,
          overdue: kf.overdue,
          onHold: kf.onHold,
          holdBy: kf.holdBy ?? null,
          accountsHold: kf.accountsHold,
        }
      : opts.filter;
  const listed = orderListWhere(await withRepTeams(listFilter));
  const params = listed.params;
  const more = picked
    ? `${HAS_SO_NO} AND (${picked.sql ?? "TRUE"}) AND NOT ${TEST_SO_SQL("o")}`
    : opts.extraRestrict ?? null;
  const where = more ? (listed.where ? `${listed.where}\n        AND (${more})` : `WHERE ${more}`) : listed.where;
  const kpisQ = opts.kpis
    ? countKpis(
        // The cards count what the list shows: SOs with an SO No.
        { restrict: HAS_SO_NO, cards: opts.kpis },
        { ...opts.filter, dept: null, search: "" },
        opts.filter.search ? likePattern(opts.filter.search) : null,
        (t) => orderSearchSql(t)
      )
    : Promise.resolve(undefined);
  const limit = `$${params.length + 1}`;
  const offset = `$${params.length + 2}`;

  const [totals, optionRows, inHand] = await Promise.all([
    query<{ count: string }>(`SELECT count(*) AS count FROM orders o ${where}`, params),
    listOrderListOptions(opts.filter),
    opts.inHand ? cumulativeInHand(where, params) : undefined,
  ]);

  const total = Number(totals.rows[0]?.count ?? 0);
  const page = clampPage(opts.page, total);

  const rows = await (async () =>
    query<OrderListRow>(
      `SELECT o.id,
            o.sl_no::int AS sl_no,
            o.so_no,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            o.client_name,
            o.client_code,
            o.reps, o.secondary_reps,
            o.zone,
            o.clearance_status,
            o.clearance_hold_reason, o.only_billing, o.only_billing_remarks,
            o.om_status, o.om_hold_reason, o.om_hold_remarks,
            o.po_no,
            to_char(o.customer_po_date, 'YYYY-MM-DD') AS customer_po_date,
            o.complaint_no,
            to_char(o.complaint_date, 'YYYY-MM-DD') AS complaint_date,
            o.quotation_no,
            o.order_type,
            o.spare_type,
            -- A Pump SO's version (v0 until a new one is made).
            o.version_no,
            -- When the SO went to PPC (Central fills it).
            to_char(o.so_handover_date, 'YYYY-MM-DD') AS so_handover_date,
            -- Central's 24-hour TAT: from Sent to Operation; why, when sent past it.
            to_char(o.ec_sent_operation_date, 'YYYY-MM-DD') AS ec_sent_operation_date,
            o.cv_tat_reason, o.cv_tat_remarks,
            -- No TAT runs: an Only Billing SO never goes to PPC; a closed one no longer has to.
            (${onlyBillingSql("o")} OR COALESCE(o.bill_mode, '') = 'Only Billing' OR (o.so_handover_date IS NULL AND NOT ${orderOpenSql("o")})) AS cv_tat_off,
            -- A 360° View account's test order (lib/test-orders).
            o.is_test,
            o.order_value::text AS order_value,
            o.order_currency,
            o.order_value_inr::text AS order_value_inr,
            o.gross_value_usd::text AS gross_value_usd,
            o.taxable_value::text AS taxable_value,
            o.discount_percent::text AS discount_percent,
            o.packing_forwarding_percent::text AS packing_forwarding_percent,
            o.gst_percent::text AS gst_percent,
            (SELECT sum(COALESCE(iv.invoice_value, iv.challan_value))::text
               FROM order_invoices iv WHERE iv.order_id = o.id) AS invoiced_value,
            (SELECT sum(iv.other_value)::text FROM order_invoices iv WHERE iv.order_id = o.id) AS other_charges_value,
            o.boi,
            -- A QAP SO (Quality required, not Test Report alone), the documents Central picked and those in.
            o.qc_required, o.qc_documents, o.qap_required_kinds,
            (SELECT array_agg(ql.kind) FROM order_qap_links ql WHERE ql.order_id = o.id AND btrim(ql.link) <> '') AS qap_files,
            a.payment_status,
            ${DISPATCH_STATUS} AS dispatch_status,
            COALESCE(ic.cnt, 0)::int AS ec_count,
            COALESCE((
              SELECT jsonb_agg(to_jsonb(x) ORDER BY x.seq)
                FROM (
                  SELECT it.id,
                         it.seq::int AS seq,
                         it.ec_no,
                         to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date,
                         it.item_type,
                         it.pump_type,
                         it.model_no,
                         it.internal_model,
                         it.version,
                         it.quantity::text AS quantity
                    FROM order_items it
                   WHERE it.order_id = o.id
                ) x
            ), '[]'::jsonb) AS items,
            o.clearance_remarks,
            o.bill_mode, o.bill_type,
            o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', t.id, 'term', t.term, 'percent', t.percent::text,
                        'days', t.days, 'documents', t.documents,
                        'term_payment_status', t.term_payment_status,
                        'term_confirmed_date', to_char(t.term_confirmed_date, 'YYYY-MM-DD'),
                        'term_amount_received', t.term_amount_received::text,
                        'term_hold_reason', t.term_hold_reason) ORDER BY t.seq)
                      FROM order_payment_terms t WHERE t.order_id = o.id), '[]'::jsonb) AS term_lines,
            COALESCE((SELECT jsonb_agg(to_jsonb(pd) ORDER BY pd.seq)
                      FROM order_billing_docs pd WHERE pd.order_id = o.id), '[]'::jsonb) AS pi_docs,
            (SELECT to_jsonb(x) FROM (
               SELECT to_char(fu.followup_date, 'YYYY-MM-DD') AS followup_date, fu.remarks,
                      to_char(fu.next_followup_date, 'YYYY-MM-DD') AS next_followup_date,
                      (SELECT count(*)::int FROM order_followups c WHERE c.order_id = o.id) AS count
                 FROM order_followups fu WHERE fu.order_id = o.id
                ORDER BY fu.created_at DESC LIMIT 1) x) AS last_followup,
            (SELECT to_char(min(rp.planning_readiness_date), 'YYYY-MM-DD')
               FROM order_items ri JOIN order_planning rp ON rp.item_id = ri.id
              WHERE ri.order_id = o.id) AS readiness_from,
            (SELECT to_char(max(rp.planning_readiness_date), 'YYYY-MM-DD')
               FROM order_items ri JOIN order_planning rp ON rp.item_id = ri.id
              WHERE ri.order_id = o.id) AS readiness_to,
            (SELECT CASE WHEN count(DISTINCT st) = 1 AND count(st) = count(*) THEN max(st) END
               FROM (SELECT COALESCE(NULLIF(rp.actual_spare_status, ''), NULLIF(rp.actual_pump_status, ''),
                                     NULLIF(rp.planning_status, '')) AS st
                       FROM order_items ri LEFT JOIN order_planning rp ON rp.item_id = ri.id
                      WHERE ri.order_id = o.id) s) AS readiness_status,
            (SELECT to_char(max(rl.ready_date), 'YYYY-MM-DD')
               FROM order_ready_lots rl JOIN order_items ri ON ri.id = rl.item_id
              WHERE ri.order_id = o.id) AS ready_on,
            -- Assembly & Packing's next plan: the earliest packing date among
            -- the SO's lots not packed yet, with its shift and PDI.
            (SELECT jsonb_build_object('date', to_char(rl.packing_plan_date, 'YYYY-MM-DD'),
                                       'shift', rl.packing_shift, 'pdi', rl.pdi)
               FROM order_ready_lots rl JOIN order_items ri ON ri.id = rl.item_id
              WHERE ri.order_id = o.id AND rl.packed_date IS NULL AND rl.packing_plan_date IS NOT NULL
              ORDER BY rl.packing_plan_date LIMIT 1) AS packing_plan,
            (SELECT to_char(max(d), 'YYYY-MM-DD') FROM (
               SELECT rl.packed_date AS d FROM order_ready_lots rl JOIN order_items ri ON ri.id = rl.item_id
                WHERE ri.order_id = o.id
               UNION ALL
               SELECT ad.actual_packing_date FROM order_assembly_dispatch ad JOIN order_items ri ON ri.id = ad.item_id
                WHERE ri.order_id = o.id) x) AS packed_on,
            EXISTS (SELECT 1 FROM order_packing_slips ps
                     WHERE ps.order_id = o.id AND ps.kind = 'actual'
                       AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL) AS in_dispatch,
            -- Lot n across the SO's ECs (Lot 1 is Lot 1 of every EC): the first
            -- EC's values stand for all; "differ" says when they do not.
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'n', z.n, 'status', z.status, 'ready_date', z.ready_date,
                        'packing_plan_date', z.packing_plan_date, 'packing_shift', z.packing_shift,
                        'pdi', z.pdi, 'packed_date', z.packed_date, 'ecs', z.ecs,
                        'differ', z.differ, 'slips', z.slips,
                        'packed_ecs', z.packed_ecs, 'total_ecs', z.total_ecs, 'recheck', z.recheck,
                        'last_packed_date', z.last_packed_date) ORDER BY z.n)
               FROM (SELECT lt.n,
                            (array_agg(lt.status ORDER BY lt.ec_no))[1] AS status,
                            (array_agg(to_char(lt.ready_date, 'YYYY-MM-DD') ORDER BY lt.ec_no))[1] AS ready_date,
                            (array_agg(to_char(lt.packing_plan_date, 'YYYY-MM-DD') ORDER BY lt.ec_no))[1] AS packing_plan_date,
                            (array_agg(lt.packing_shift ORDER BY lt.ec_no))[1] AS packing_shift,
                            (array_agg(lt.pdi ORDER BY lt.ec_no))[1] AS pdi,
                            -- Packed only once every EC of the SO is (a new EC not packed, or
                            -- not planned yet, keeps the lot open); the latest date then.
                            CASE WHEN count(lt.packed_date) >= z_all.n
                                 THEN to_char(max(lt.packed_date), 'YYYY-MM-DD') END AS packed_date,
                            to_char(max(lt.packed_date), 'YYYY-MM-DD') AS last_packed_date,
                            count(*)::int AS ecs,
                            count(DISTINCT (lt.status, lt.ready_date, lt.packed_date)) > 1 AS differ,
                            count(lt.packed_date)::int AS packed_ecs,
                            z_all.n AS total_ecs,
                            bool_or(lt.recheck_at IS NOT NULL) AS recheck,
                            COALESCE((SELECT jsonb_agg(btrim(ps.packing_slip_no) ORDER BY ps.seq)
                                        FROM order_packing_slips ps
                                       WHERE ps.order_id = o.id AND ps.kind = 'actual'
                                         AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL
                                         AND lt.n = ANY(ps.lot_nos)), '[]'::jsonb) AS slips
                       FROM (SELECT rl.status, rl.ready_date, rl.packing_plan_date, rl.packing_shift, rl.pdi,
                                    rl.packed_date, rl.recheck_at, ri.ec_no,
                                    row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq)::int AS n
                               FROM order_ready_lots rl JOIN order_items ri ON ri.id = rl.item_id
                              WHERE ri.order_id = o.id) lt
                       -- The SO's ECs a lot is owed by: its Spare ECs (a new one with no
                       -- lots yet among them) and any EC in lots.
                       CROSS JOIN (SELECT count(*)::int AS n FROM order_items ti
                                    WHERE ti.order_id = o.id
                                      AND (${spareEcSql("ti", "o")}
                                           OR EXISTS (SELECT 1 FROM order_ready_lots tr WHERE tr.item_id = ti.id))) z_all
                      GROUP BY lt.n, z_all.n) z), '[]'::jsonb) AS lots
       FROM orders o
       LEFT JOIN order_accounts a ON a.order_id = o.id
       LEFT JOIN (
         SELECT order_id, COUNT(*) AS cnt FROM order_items GROUP BY order_id
       ) ic ON ic.order_id = o.id
      ${where}
      ORDER BY ${queueOrderBy(opts.sort) ?? "o.sl_no DESC"}
      LIMIT ${limit} OFFSET ${offset}`,
      opts.all ? [...params, ALL_ROWS_CAP, 0] : [...params, PAGE_SIZE, offsetFor(page)]
    ))();

  const kpis = await kpisQ;
  return {
    kpis,
    ...pageResult(rows.rows, total, opts.all ? 1 : page),
    options: optionRows,
    inHand,
  };
}
export async function listOrders(): Promise<OrderListRow[]> {
  const result = await query<OrderListRow>(
    `SELECT o.id,
            o.sl_no::int AS sl_no,
            o.so_no,
            to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            o.client_name,
            o.client_code,
            o.reps, o.secondary_reps,
            o.zone,
            o.clearance_status,
            o.clearance_hold_reason, o.only_billing, o.only_billing_remarks,
            o.om_status, o.om_hold_reason, o.om_hold_remarks,
            o.po_no,
            to_char(o.customer_po_date, 'YYYY-MM-DD') AS customer_po_date,
            o.complaint_no,
            to_char(o.complaint_date, 'YYYY-MM-DD') AS complaint_date,
            o.quotation_no,
            o.order_type,
            o.spare_type,
            -- A Pump SO's version (v0 until a new one is made).
            o.version_no,
            -- When the SO went to PPC (Central fills it).
            to_char(o.so_handover_date, 'YYYY-MM-DD') AS so_handover_date,
            -- Central's 24-hour TAT: from Sent to Operation; why, when sent past it.
            to_char(o.ec_sent_operation_date, 'YYYY-MM-DD') AS ec_sent_operation_date,
            o.cv_tat_reason, o.cv_tat_remarks,
            -- No TAT runs: an Only Billing SO never goes to PPC; a closed one no longer has to.
            (${onlyBillingSql("o")} OR COALESCE(o.bill_mode, '') = 'Only Billing' OR (o.so_handover_date IS NULL AND NOT ${orderOpenSql("o")})) AS cv_tat_off,
            -- A 360° View account's test order (lib/test-orders).
            o.is_test,
            o.order_value::text AS order_value,
            o.order_currency,
            o.order_value_inr::text AS order_value_inr,
            o.gross_value_usd::text AS gross_value_usd,
            o.taxable_value::text AS taxable_value,
            o.discount_percent::text AS discount_percent,
            o.packing_forwarding_percent::text AS packing_forwarding_percent,
            o.gst_percent::text AS gst_percent,
            (SELECT sum(COALESCE(iv.invoice_value, iv.challan_value))::text
               FROM order_invoices iv WHERE iv.order_id = o.id) AS invoiced_value,
            (SELECT sum(iv.other_value)::text FROM order_invoices iv WHERE iv.order_id = o.id) AS other_charges_value,
            o.boi,
            -- A QAP SO (Quality required, not Test Report alone), the documents Central picked and those in.
            o.qc_required, o.qc_documents, o.qap_required_kinds,
            (SELECT array_agg(ql.kind) FROM order_qap_links ql WHERE ql.order_id = o.id AND btrim(ql.link) <> '') AS qap_files,
            a.payment_status,
            ${DISPATCH_STATUS} AS dispatch_status,
            COALESCE(ic.cnt, 0)::int AS ec_count,
            COALESCE((
              SELECT jsonb_agg(to_jsonb(x) ORDER BY x.seq)
                FROM (
                  SELECT it.id,
                         it.seq::int AS seq,
                         it.ec_no,
                         to_char(it.ec_date, 'YYYY-MM-DD') AS ec_date,
                         it.item_type,
                         it.pump_type,
                         it.model_no,
                         it.internal_model,
                         it.version,
                         it.quantity::text AS quantity
                    FROM order_items it
                   WHERE it.order_id = o.id
                ) x
            ), '[]'::jsonb) AS items
       FROM orders o
       LEFT JOIN order_accounts a ON a.order_id = o.id
       LEFT JOIN (
         SELECT order_id, COUNT(*) AS cnt FROM order_items GROUP BY order_id
       ) ic ON ic.order_id = o.id
      ORDER BY o.sl_no ASC`
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// Paged department queues
//
// These page on *SOs*, never on ECs: the workspaces render one card per SO
// with its ECs inside, so paging on EC rows would split an SO across two
// pages. Each query therefore picks the SO ids for the page first, then
// pulls every EC belonging to them.
// ---------------------------------------------------------------------------

/** SO ids for one page of a queue, plus how many SOs matched in total. */
/**
 * What is left to invoice, in INR, over the SOs a list selects, SO by SO: under
 * a rupee is nothing left, an SO invoiced past its gross has nothing left rather
 * than taking from the others, and a Challan / FR SO, one with no gross, a
 * cancelled or diverted SO and a test SO have none.
 */
/** A packing slip's order pictures: its SharePoint links, oldest first. */
/**
 * A part drawing's files, PDFs and images (alias pd), without their contents: "files" those
 * there now, "removed_files" those deleted (name, who, when).
 */
const PART_FILES_SQL = `jsonb_build_object(
  'files', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name, 'file_size', f.file_size, 'mime_type', f.mime_type,
                       'uploaded_by_name', f.uploaded_by_name,
                       'uploaded_at', to_char(f.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY f.uploaded_at)
                     FROM order_part_drawing_files f WHERE f.part_id = pd.id AND f.deleted_at IS NULL), '[]'::jsonb),
  'removed_files', COALESCE((SELECT jsonb_agg(jsonb_build_object('file_name', f.file_name, 'deleted_by_name', f.deleted_by_name,
                       'deleted_at', to_char(f.deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY f.deleted_at)
                     FROM order_part_drawing_files f WHERE f.part_id = pd.id AND f.deleted_at IS NOT NULL), '[]'::jsonb))`;

const SLIP_PICTURES_SQL = (ps: string) =>
  `COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'link', pl.link) ORDER BY pl.created_at, pl.id)
              FROM order_picture_links pl WHERE pl.packing_slip_id = ${ps}.id), '[]'::jsonb)`;

async function cumulativeInHand(where: string, params: unknown[]): Promise<number> {
  const res = await query<{ amount: string | null }>(
    `SELECT sum(CASE WHEN h.diff < 1 THEN 0 ELSE h.diff END)::text AS amount
       FROM orders o
       CROSS JOIN LATERAL (
         SELECT o.taxable_value - COALESCE((SELECT sum(COALESCE(iv.invoice_value, iv.challan_value))
                                              FROM order_invoices iv WHERE iv.order_id = o.id), 0) AS diff
       ) h
       ${where ? `${where}\n        AND` : "WHERE"} o.taxable_value IS NOT NULL
        AND COALESCE(btrim(o.bill_type), '') <> 'Challan'
        AND ${orderOpenSql("o")}
        AND NOT ${TEST_SO_SQL("o")}`,
    params
  );
  return Number(res.rows[0]?.amount ?? 0);
}

async function pageOfOrderIds(opts: {
  page: number;
  search: string;
  /** Extra SQL restricting which SOs belong in this queue. */
  restrict: string;
  /**
   * Extra SQL matching the search against the SO and its ECs, given the
   * placeholder the term ended up on — the filter's parameters are numbered
   * first, so it is not always $1.
   */
  searchable: (term: string) => string;
  /**
   * Deep link target (from a notification). When this SO is in the queue,
   * the page holding it wins over the requested page — otherwise following
   * a notification for an SO on page 3 would silently land on page 1.
   */
  focusOrderId?: string | null;
  /**
   * The department's own filter bar. Its clauses are numbered first so this
   * queue's own parameters can follow them, and its `search` is skipped —
   * the queue already has the same term, matched against its own columns.
   */
  filter?: OrderListFilter;
  /** The queue's order, as SQL over `o`; newest Sl. No. first when not given. */
  orderBy?: string;
  /** Every matching SO rather than one page — for a printed report. */
  all?: boolean;
  /** The summary cards to count over this queue. */
  kpis?: KpiRequest;
  /** Dispatch: add up what is still to invoice over every matching SO. */
  inHand?: boolean;
  /** The card clicked, where the filter is not an OrderListFilter (Order Making). */
  kpiPicked?: string | null;
}): Promise<{ ids: string[]; total: number; page: number; kpis?: KpiCard[]; inHand?: number }> {
  const search = opts.search ? likePattern(opts.search) : null;
  const kpis = opts.kpis ? await countKpis(opts.kpis, opts.filter, search, opts.searchable) : undefined;
  // A card clicked: the list is exactly what it counted — the card's own
  // condition over the filter bar less what the card sets (as countKpis reads
  // it), and no test SO (no card counts one). Otherwise a card and the list
  // after clicking it could read a status two different ways.
  const f = opts.filter;
  const pickedKey = opts.kpiPicked ?? (f?.kpiFilter ? f.kpiPicked : null);
  const pickedAny = opts.kpis && pickedKey ? opts.kpis.cards.find((c) => pickedValue(c.params) === pickedKey) : undefined;
  // An EC / BOI item card (it counts ECs or items) lists the SOs holding them, by its filter.
  const picked = pickedAny && !pickedAny.measure ? pickedAny : undefined;
  const kf = f?.kpiFilter;
  const listFilter =
    picked && f && kf
      ? {
          ...f,
          dept: kf.dept,
          deptStatuses: kf.deptStatuses,
          deptStatusMulti: kf.deptStatusMulti,
          packingStatuses: kf.packingStatuses,
          dispatchStatuses: kf.dispatchStatuses,
          overdue: kf.overdue,
          onHold: kf.onHold,
          holdBy: kf.holdBy ?? null,
          accountsHold: kf.accountsHold,
        }
      : f;
  // …over the cards' own condition (kpiRestrict, not the list's), so the list is
  // the very count the card shows, whatever the page's own filters.
  const restrict =
    picked && opts.kpis
      ? `${opts.kpis.restrict} AND (${picked.sql ?? "TRUE"}) AND ${noTestSql(f)}`
      : // …and, as no card counts a test SO, an EC / item card lists none either.
        pickedAny
        ? `${opts.restrict} AND ${noTestSql(f)}`
        : opts.restrict;
  const facets = listFilter
    ? orderListClauses({ ...(await withRepTeams(listFilter)), search: "" })
    : { clauses: [], params: [] };
  const own = (n: number) => `$${facets.params.length + n}`;
  const where = `WHERE ${restrict}
        ${facets.clauses.map((c) => `AND ${c}`).join("\n        ")}
        AND (${own(1)}::text IS NULL OR ${opts.searchable(own(1))})`;

  const totals = await query<{ count: string }>(
    `SELECT count(*) AS count FROM orders o ${where}`,
    [...facets.params, search]
  );
  const total = Number(totals.rows[0]?.count ?? 0);

  const inHand = opts.inHand ? await cumulativeInHand(where, [...facets.params, search]) : undefined;

  // Rank the target inside this queue's own ordering (sl_no ASC), then
  // convert that position to a page. Rank 0 means it isn't in the queue at
  // all (wrong department, or filtered out by the current search) — then we
  // just honour the requested page.
  let requested = opts.page;
  // (The rank is by Sl. No.; in a queue sorted otherwise the page asked for stands.)
  if (!opts.orderBy && opts.focusOrderId && UUID_RE.test(opts.focusOrderId)) {
    const rank = await query<{ n: string }>(
      `SELECT count(*) AS n FROM orders o ${where}
         AND o.sl_no >= (SELECT sl_no FROM orders WHERE id = ${own(2)})`,
      [...facets.params, search, opts.focusOrderId]
    );
    const n = Number(rank.rows[0]?.n ?? 0);
    if (n > 0) requested = Math.ceil(n / PAGE_SIZE);
  }
  const page = clampPage(requested, total);

  const ids = await query<{ id: string }>(
    `SELECT o.id FROM orders o ${where}
      ORDER BY ${opts.orderBy ?? "o.sl_no DESC"}
      LIMIT ${own(2)} OFFSET ${own(3)}`,
    [...facets.params, search, opts.all ? REPORT_LIMIT : PAGE_SIZE, opts.all ? 0 : offsetFor(page)]
  );

  return { ids: ids.rows.map((r) => r.id), total, page, kpis, inHand };
}

/**
 * The summary cards over a queue: its own condition, the filter bar as set
 * but before any status (so a card counts what clicking it would show), and
 * the search. One query, one count per card.
 */
async function countKpis(
  req: KpiRequest,
  filter: OrderListFilter | undefined,
  search: string | null,
  searchable: (term: string) => string
): Promise<KpiCard[]> {
  // The filter bar as set, less the card clicked (what a card sets, from
  // kpiFilter); without it, less every status a card sets.
  const kf = filter?.kpiFilter;
  const base = filter && kf
    ? orderListClauses({
        ...(await withRepTeams(filter)),
        search: "",
        dept: kf.dept,
        deptStatuses: kf.deptStatuses,
        deptStatusMulti: kf.deptStatusMulti,
        packingStatuses: kf.packingStatuses,
        dispatchStatuses: kf.dispatchStatuses,
        overdue: kf.overdue,
        onHold: kf.onHold,
        holdBy: kf.holdBy ?? null,
        accountsHold: kf.accountsHold,
      })
    : filter
    ? orderListClauses({
        ...(await withRepTeams(filter)),
        search: "",
        deptStatuses: [],
        deptStatusMulti: {},
        packingStatuses: [],
        overdue: false,
        // The SO hold and Accounts hold cards are cards too, not the bar.
        onHold: false,
        holdBy: null,
        accountsHold: [],
      })
    : { clauses: [], params: [] };
  const own = `$${base.params.length + 1}`;
  // A test SO (SO No. with "TEST" after its prefix) counts in no card.
  const where = `WHERE ${req.restrict} AND ${noTestSql(filter)}
        ${base.clauses.map((c) => `AND ${c}`).join("\n        ")}
        AND (${own}::text IS NULL OR ${searchable(own)})`;
  // Worked out once per SO in a fenced subquery (OFFSET 0), not again in
  // every figure that needs it: a card's rule its other figures filter on
  // too, and a figure many cards share (the pumps on their SOs). One only
  // two cards use stays in them: worked out just for their own SOs.
  const uses = new Map<string, number>();
  for (const c of req.cards) {
    for (const x of [c.also?.measure, c.also2?.measure, c.split?.done.measure, c.split?.pending.measure]) {
      if (x) uses.set(x, (uses.get(x) ?? 0) + 1);
    }
  }
  const inner: string[] = [];
  const named = new Map<string, string>();
  const once = (x: string, prefix: string) => {
    if (!named.has(x)) {
      named.set(x, `${prefix}${named.size}`);
      inner.push(`(${x}) AS ${named.get(x)}`);
    }
    return `o.${named.get(x)}`;
  };
  for (const [x, n] of uses) if (n > 2) once(x, "__m");
  const m = (x: string) => (named.has(x) ? `o.${named.get(x)}` : x);
  const many = (c: KpiCardDef) => !!(c.also || c.also2 || c.split || c.held || c.late);
  // A card's rule: once, when its other figures filter on it as well.
  const rule = req.cards.map((c) => (c.sql && !c.measure && many(c) ? once(c.sql, "__f") : c.sql));
  const from = inner.length ? `(SELECT o.*, ${inner.join(", ")} FROM orders o ${where} OFFSET 0) o` : `orders o ${where}`;
  const cols = req.cards.flatMap((c0, i) => {
    const c = { ...c0, sql: rule[i] };
    return [
      c.measure
        ? `COALESCE(round(sum(${c.measure})), 0)::${c.money ? "bigint" : "int"} AS k${i}`
        : c.sql
          ? `count(*) FILTER (WHERE ${c.sql})::int AS k${i}`
          : `count(*)::int AS k${i}`,
      // The card's second figure, summed over the same SOs.
      ...(c.also ? [`COALESCE(round(sum(${m(c.also.measure)})${c.sql ? ` FILTER (WHERE ${c.sql})` : ""}), 0)::${c.also.money ? "bigint" : "int"} AS a${i}`] : []),
      ...(c.also2 ? [`COALESCE(round(sum(${m(c.also2.measure)})${c.sql ? ` FILTER (WHERE ${c.sql})` : ""}), 0)::${c.also2.money ? "bigint" : "int"} AS b${i}`] : []),
      // Its SOs' pumps split in two (Partial assembled: assembled, pending).
      ...(c.split
        ? [c.split.done, c.split.pending].map(
            (s, j) => `COALESCE(sum(${m(s.measure)})${c.sql ? ` FILTER (WHERE ${c.sql})` : ""}, 0)::int AS s${j}_${i}`
          )
        : []),
      // How many of the card's SOs Central Visibility holds (still counted in it: the hold is a badge).
      ...(c.held
        ? [
            c.measure
              ? // A sum card (ECs, BOI items): those of the held SOs.
                `COALESCE(sum(${c.measure}) FILTER (WHERE ${c.held}), 0)::int AS h${i}`
              : `count(*) FILTER (WHERE (${c.sql ?? "TRUE"}) AND (${c.held}))::int AS h${i}`,
          ]
        : []),
      // How many of the card's ECs / pumps are overdue.
      ...(c.late ? [`COALESCE(sum(${c.late})${c.sql ? ` FILTER (WHERE ${c.sql})` : ""}, 0)::int AS l${i}`] : []),
    ];
  });
  try {
    const r = await query<Record<string, number>>(`SELECT ${cols.join(", ")} FROM ${from}`, [...base.params, search]);
    const row = r.rows[0] ?? {};
    return req.cards.map((c, i) => ({
      key: c.key,
      label: c.label,
      params: c.params,
      tone: c.tone,
      group: c.group,
      measure: c.measure ? "sum" : undefined,
      ...(c.money ? { money: true } : {}),
      count: Number(row[`k${i}`] ?? 0),
      ...(c.also ? { also: { label: c.also.label, count: Number(row[`a${i}`] ?? 0), ...(c.also.under ? { under: true } : {}), ...(c.also.money ? { money: true } : {}) } } : {}),
      ...(c.also2 ? { also2: { label: c.also2.label, count: Number(row[`b${i}`] ?? 0), ...(c.also2.money ? { money: true } : {}) } } : {}),
      ...(c.split
        ? {
            split: {
              done: { label: c.split.done.label, count: Number(row[`s0_${i}`] ?? 0) },
              pending: { label: c.split.pending.label, count: Number(row[`s1_${i}`] ?? 0) },
            },
          }
        : {}),
      ...(c.note ? { note: c.note } : {}),
      ...(c.held ? { heldCount: Number(row[`h${i}`] ?? 0) } : {}),
      ...(c.late ? { lateCount: Number(row[`l${i}`] ?? 0) } : {}),
    }));
  } catch (error) {
    console.error("countKpis failed:", error);
    return [];
  }
}

/**
 * Cards counted over the given SOs (a department's own rule on top), as a
 * department page counts them: the Orders page's department board.
 */
export async function countKpiCardsOver(orderIds: string[], restrict: string, cards: KpiCardDef[]): Promise<KpiCard[]> {
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  if (!ids.length) return [];
  return countKpis({ restrict: `o.id = ANY('{${ids.join(",")}}'::uuid[]) AND (${restrict})`, cards }, undefined, null, soAndEcSearch);
}

/**
 * A department queue's cards: all of it, each of its statuses (as its Status
 * filter reads them), and what is overdue against its target.
 */
/**
 * The Orders page's cards for Spare SOs, grouped by department: the SOs and
 * their ECs, then where each SO stands in Proforma Invoice, Planning,
 * Assembly & Packing and Dispatch. A card applies that department and status.
 */
/**
 * The Orders page's Pump cards, grouped as its columns: the SOs and their
 * ECs, then where they stand in Drawing, Purchase, Quality, Planning,
 * Assembly & Packing and Dispatch — each by its department's own rule. A card
 * picks its SOs through the `pk` URL param (pumpCardSql).
 */
export function pumpOrderCards(): KpiCardDef[] {
  const open = orderOpenSql("o");
  const clear = { pk: null, dept: null, dstatus: null, pack: null, dsm: null, overdue: null, hold: null, cvtat: null, dtat: null, ptat: null, atat: null } as Record<string, string | null>;
  const pumps = (cond: string) =>
    `EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id AND NOT (${spareEcSql("s", "o")}) AND ${cond})`;
  const drgOpen = pumps(`NOT ${ecDrawingDoneSql("s", "o")}`);
  const card = (group: string, key: string, label: string, sql: string, tone: KpiCardDef["tone"]): KpiCardDef => ({
    key,
    label,
    group,
    // An Only Billing SO is no department's — not even Billing's. Held by
    // Central Visibility it is Hold everywhere (Dispatch hold counts it). A
    // held SO keeps its status: it counts in its card and in the hold card.
    sql: `(${sql}) AND ${open} AND NOT ${onlyBillingSql("o")}${
      ["Purchase", "Quality", "Planning"].includes(group) ? ` AND ${HAS_EC_SQL}` : ""
    }`,
    params: { ...clear, pk: key },
    tone,
  });
  const [asmPending, asmPart, asmFull] = SO_ASSEMBLY_STATUSES;
  const [, pkgPart, pkgFull] = SO_PACKING_STATUSES;
  const cards: KpiCardDef[] = [
    { key: "all", label: "SOs", group: "Orders", sql: null, params: { ...clear }, tone: "neutral" },
    {
      key: "ecs",
      label: "ECs",
      group: "Orders",
      sql: null,
      params: {},
      tone: "neutral",
      measure: `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND NOT (${spareEcSql("s", "o")}))`,
    },
    {
      // The pumps themselves: every pump EC's quantity, added up.
      key: "pumps",
      label: "Pumps",
      group: "Orders",
      sql: null,
      params: {},
      tone: "neutral",
      measure: `(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE s.order_id = o.id AND NOT (${spareEcSql("s", "o")}))`,
    },
    ...soHoldCard(clear),
    ...cvTatCards(clear),
    // Proforma Invoice, as on the Spare cards: raised, partly, or not yet.
    card("Proforma Invoice", "pi_full", "Fully raised", deptStatusPredicate("billing", "Fully raised"), "done"),
    card("Proforma Invoice", "pi_part", "Partially raised", deptStatusPredicate("billing", "Partially raised"), "part"),
    card("Proforma Invoice", "pi_pending", "Pending", deptStatusPredicate("billing", PENDING), "pending"),
    card("Proforma Invoice", "pi_ready_awaited", "Readiness date awaited", deptStatusPredicate("billing", READINESS_AWAITED), "pending"),
    card("Drawing", "drg_open", "SO Open", drgOpen, "pending"),
    card("Drawing", "drg_closed", "SO Closed", `${pumps("TRUE")} AND NOT ${drgOpen}`, "done"),
    card("Purchase", "boi_open", "SO Open", `o.boi = 'Yes' AND ${soPurchaseStateSql("o")} = 'Open'`, "pending"),
    card("Purchase", "boi_closed", "SO Closed", `o.boi = 'Yes' AND ${soPurchaseStateSql("o")} = 'Closed'`, "done"),
    card("Quality", "qc_open", "SO Open", `COALESCE(o.qc_required, '') = 'Yes' AND ${soQcStateSql("o")} = 'Open'`, "pending"),
    card("Quality", "qc_closed", "SO Closed", `COALESCE(o.qc_required, '') = 'Yes' AND ${soQcStateSql("o")} = 'Closed'`, "done"),
    // A QAP SO without its QAP and technical datasheet both in: pending with Central.
    card("Quality", "qc_qap", "QAP docs pending", qapPendingSql("o"), "danger"),
    card("Planning", "pl_awaited", "Date awaited", `${SO_PLANNING_STATUS} = 'Date awaited'`, "pending"),
    card("Planning", "pl_plan", "In plan", `${SO_PLANNING_STATUS} = 'In plan'`, "part"),
    { ...card("Planning", "pl_partial", "Partial ready", `${SO_PLANNING_STATUS} = 'Partial ready'`, "part"), split: pumpSplit(soPumpsReadySql("o"), "ready", "not ready") },
    // Fully ready, split by what Assembly & Packing has done with it since.
    card(
      "Planning",
      "pl_ready_unasm",
      "Fully ready, not assembled",
      `${SO_PLANNING_STATUS} = 'Fully ready' AND ${soStageStatusSql("assembly", "o")} = 'Assembly pending'`,
      "done"
    ),
    card(
      "Planning",
      "pl_ready_unpkd",
      "Assembled, not packed",
      `${SO_PLANNING_STATUS} = 'Fully ready' AND ${soStageStatusSql("assembly", "o")} = '${asmFull}'
       AND ${soStageStatusSql("packing", "o")} = 'Packing pending'`,
      "done"
    ),
    // Planning's own Hold, after the ready ones.
    card("Planning", "pl_hold", "Planning hold", `${SO_PLANNING_STATUS} = 'Hold'`, "danger"),
    // Assembly and Packing, a group each (one team works both).
    card("Assembly", "asm_pending", "Assembly pending", `${soStageStatusSql("assembly", "o")} = '${asmPending}'`, "pending"),
    { ...card("Assembly", "asm_part", "Partial assembled", `${soStageStatusSql("assembly", "o")} = '${asmPart}'`, "part"), split: assembledSplit("o") },
    card("Assembly", "asm_full", "Fully assembled", `${soStageStatusSql("assembly", "o")} = '${asmFull}'`, "done"),
    // Assembled (some or all), nothing packed yet.
    card(
      "Packing",
      "pkg_pending",
      "Packing pending",
      `${soStageStatusSql("assembly", "o")} <> '${asmPending}' AND ${soStageStatusSql("packing", "o")} = 'Packing pending'`,
      "pending"
    ),
    { ...card("Packing", "pkg_part", "Partially packed", `${soStageStatusSql("packing", "o")} = '${pkgPart}'`, "part"), split: pumpSplit(soPumpsPackedSql("o"), "packed") },
    card("Packing", "pkg_full", "Fully packed", `${soStageStatusSql("packing", "o")} = '${pkgFull}'`, "done"),
    card("Dispatch", "dsp_pending", "Pending", deptStatusPredicate("dispatch", PENDING), "pending"),
    { ...card("Dispatch", "dsp_lot", "LOT dispatch", deptStatusPredicate("dispatch", "LOT dispatch"), "part"), split: pumpSplit(soPumpsDispatchedSql("o"), "dispatched") },
    {
      ...card("Dispatch", "dsp_final", LOT_DISPATCH_PENDING, deptStatusPredicate("dispatch", LOT_DISPATCH_PENDING), "part"),
      split: pumpSplit(soPumpsDispatchedSql("o"), "dispatched"),
    },
    card("Dispatch", "dsp_full", "Fully dispatch", deptStatusPredicate("dispatch", "Fully dispatch"), "done"),
    card("Dispatch", "dsp_hold", "Dispatch hold", deptStatusPredicate("dispatch", "Hold"), "danger"),
  ];
  return cards.map((c) =>
    // Under every card that picks SOs, the pumps on them (the Orders group's own figures excepted).
    c.measure || !c.sql ? c : { ...c, also: { label: "Pumps", measure: soPumpQtySql("o"), under: true } }
  );
}

/**
 * The Orders list's hold cards: its open SOs on each kind of hold, Order
 * Making's included (no card for all together). Dispatch hold is the Dispatch
 * group's own card there, so not twice.
 */
function soHoldCard(clear: Record<string, string | null>): KpiCardDef[] {
  return (["om", "cv", "accounts"] as HoldBy[]).map((by) => ({
    key: `hold:${by}`,
    label: HOLD_BY_LABEL[by],
    group: "Orders",
    sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
    params: { ...clear, hold: by },
    tone: "danger" as const,
  }));
}

/** The SQL a Pump card picks its SOs by, for the list (null for an unknown key). */
export function pumpCardSql(key: string | null | undefined): string | null {
  if (!key) return null;
  const c = pumpOrderCards().find((x) => x.key === key && x.sql && !x.measure);
  return c?.sql ?? null;
}

/** The Orders page's first card: the SOs' order value in rupees before GST, as the Dashboard adds it (a total, not a filter). */
const ORDER_VALUE_CARD: KpiCardDef = {
  key: "order_value",
  label: "Order value",
  group: "Orders",
  sql: null,
  params: {},
  tone: "neutral",
  measure: `COALESCE(${ORDER_VALUE_INR}, 0)`,
  money: true,
};

/** After it: the SOs' gross order value in rupees (with GST), as Accounts counts it. */
const GROSS_VALUE_CARD: KpiCardDef = {
  key: "gross_value",
  label: "Gross order value",
  group: "Orders",
  sql: null,
  params: {},
  tone: "neutral",
  measure: `COALESCE(${ORDER_GROSS_INR_SQL("o")}, 0)`,
  money: true,
};

/** The Orders list's cards; withValue: the Order value and Gross order value cards first (the Orders page itself). */
export function orderListKpiCards(kind: "spare" | "pump", withValue = false): KpiCardDef[] {
  return withValue ? [ORDER_VALUE_CARD, GROSS_VALUE_CARD, ...orderListStatusCards(kind)] : orderListStatusCards(kind);
}

function orderListStatusCards(kind: "spare" | "pump"): KpiCardDef[] {
  if (kind === "pump") return pumpOrderCards();
  const clear = { dept: null, dstatus: null, pack: null, dsm: null, overdue: null, hold: null, cvtat: null, dtat: null, ptat: null, atat: null } as Record<string, string | null>;
  const open = orderOpenSql("o");
  const card = (group: string, dept: DeptFilterKey, status: string, label: string, extra: Record<string, string> = {}, sql?: string): KpiCardDef => ({
    key: `${dept}:${status}:${extra.pack ?? ""}`,
    label,
    group,
    // An Only Billing SO is no department's — not even Billing's.
    sql: `(${sql ?? deptStatusPredicate(dept, status)}) AND ${open} AND NOT ${onlyBillingSql("o")}`,
    params: { ...clear, dept, dstatus: status, ...extra },
    tone: toneFor(status),
  });
  return [
    { key: "all", label: "SOs", group: "Orders", sql: null, params: { ...clear }, tone: "neutral" },
    {
      key: "ecs",
      label: "ECs",
      group: "Orders",
      sql: null,
      params: {},
      tone: "neutral",
      measure: `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND ${spareEcSql("s", "o")})`,
    },
    ...soHoldCard(clear),
    ...cvTatCards(clear),
    card("Proforma Invoice", "billing", "Fully raised", "Fully raised"),
    card("Proforma Invoice", "billing", "Partially raised", "Partially raised"),
    card("Proforma Invoice", "billing", PENDING, "Pending"),
    card("Proforma Invoice", "billing", READINESS_AWAITED, "Readiness date awaited"),
    card("Planning", "planning", "Date awaited", "Date awaited"),
    card("Planning", "planning", "In plan", "In plan"),
    card("Planning", "planning", "Partial ready", "Partial ready"),
    card(
      "Planning",
      "planning",
      "Fully ready",
      "Fully ready, not packed",
      { pack: "Not packed" },
      `${SO_PLANNING_STATUS} = 'Fully ready'
                AND EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND (${packingState("Not packed")})) AND ${open}`
    ),
    // Planning's own Hold, after the ready ones.
    card("Planning", "planning", "Hold", "Planning hold"),
    // A Spare is packed, never assembled: the Departments filter's Packing.
    ...(["Pending", "Partially packed", "Fully packed"] as const).map((status): KpiCardDef => ({
      key: `packing:${status}`,
      label: status,
      group: "Packing",
      sql: `(${listDeptStatusPredicate("packing", status)}) AND ${open} AND NOT ${onlyBillingSql("o")}`,
      params: { ...clear, dsm: `packing~${status}` },
      tone: toneFor(status),
    })),
    card("Dispatch", "dispatch", PENDING, "Pending"),
    card("Dispatch", "dispatch", "LOT dispatch", "LOT dispatch"),
    card("Dispatch", "dispatch", LOT_DISPATCH_PENDING, LOT_DISPATCH_PENDING),
    card("Dispatch", "dispatch", "Fully dispatch", "Fully dispatch"),
    card("Dispatch", "dispatch", "Hold", "Dispatch hold"),
  ];
}

/** Planning's group of Fully ready SOs still waiting on Assembly & Packing. */
export const READY_WAITING = "Fully ready, waiting on Assembly & Packing";

/**
 * Dispatch, Proforma Invoice and Accounts: beside every card's SOs, the pumps
 * they hold (Pump ECs' quantity; not in the Spare view) and their cumulative
 * Gross Order Value.
 */
function withPumpsAndGross(cards: KpiCardDef[], types: string[]): KpiCardDef[] {
  const spare = types.some((t) => t.toLowerCase() === "spare");
  const pump = types.some((t) => ["pump", "rolb"].includes(t.toLowerCase()));
  const pumps = `(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE s.order_id = o.id AND NOT (${spareEcSql("s", "o")}))`;
  const gross = "COALESCE(o.taxable_value, 0)";
  return cards.map((c) =>
    c.measure
      ? c
      : spare && !pump
        ? { ...c, also: { label: "gross", measure: gross, money: true } }
        : { ...c, also: { label: "pumps", measure: pumps }, also2: { label: "gross", measure: gross, money: true } }
  );
}

export function deptKpiCards(dept: DeptFilterKey, types: string[] = [], withOverdue = true): KpiCardDef[] {
  // Accounts: its SOs, and where its own Clear / Hold stands on them — nothing else.
  if (dept === "accounts") {
    const clear = { dstatus: null, overdue: null, hold: null, ahold: null };
    const acct = `COALESCE(NULLIF(TRIM(o.accounts_hold_status), ''), ${lit(NOT_SET)})`;
    const by = (value: string, label: string, tone: KpiCardDef["tone"]): KpiCardDef => ({
      key: `ahold:${value}`,
      label,
      sql: `${acct} = ${lit(value)}`,
      params: { ...clear, ahold: value },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HOLD_SQL,
      tone,
    });
    return withPumpsAndGross(
      [
        { key: "all", label: "SOs", sql: null, params: { ...clear }, tone: "neutral" },
        by("Clear", "Clear", "done"),
        by("Hold", "Hold", "danger"),
        by(NOT_SET, "Not set", "pending"),
        // The SO hold cards, as every department has them; Accounts hold is its own Hold card above.
        ...totalHoldCard("accounts", clear).filter((k) => k.key !== "hold:accounts"),
      ],
      types
    );
  }
  // Hold is no status card: the SO hold card counts it (Dispatch and Planning keep their own).
  // Not at Dispatch yet is the Orders list's filter, never a Dispatch card.
  const own = statusesFor(dept, types).filter((st) => (st !== HOLD || dept === "dispatch" || dept === "planning") && st !== NOT_AT_DISPATCH);
  // Dispatch: in the order an SO goes — Pending, LOT dispatch, Final lot pending, Fully dispatch — then its own Hold.
  const DISPATCH_ORDER = [PENDING, "LOT dispatch", LOT_DISPATCH_PENDING, "Fully dispatch", HOLD];
  const statuses =
    dept === "dispatch" ? [...DISPATCH_ORDER.filter((st) => own.includes(st)), ...own.filter((st) => !DISPATCH_ORDER.includes(st))] : own;
  const planning = dept === "planning";
  const clear = {
    dstatus: null,
    overdue: null,
    hold: null,
    ...(planning ? { pack: null, over5: null, await24: null, pkd: null, pawait: null, pover: null } : {}),
    ...(dept === "assembly" ? { pkd: null, nopic: null, ptat: null, atat: null } : {}),
    ...(dept === "dispatch" ? { dstock: null, dtat: null } : {}),
  } as Record<string, string | null>;
  // Planning, Assembly & Packing: how many ECs the SOs hold (of the kind shown), beside the SOs.
  const spare = types.some((t) => t.toLowerCase() === "spare");
  const pump = types.some((t) => ["pump", "rolb"].includes(t.toLowerCase()));
  const ecKind = spare && !pump ? spareEcSql("s", "o") : pump && !spare ? `NOT (${spareEcSql("s", "o")})` : "TRUE";
  // Planning's Pump view: the pumps (its ECs' quantity) — a card, and beside every card's SOs.
  const pumpPlanning = planning && pump && !spare;
  const pumpQty = `(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE s.order_id = o.id AND ${ecKind})`;
  const cards: KpiCardDef[] = [
    { key: "all", label: "All SOs", sql: null, params: { ...clear }, tone: "neutral" },
    ...(planning || dept === "assembly"
      ? [{
          key: "ecs",
          label: "ECs",
          sql: null,
          params: {},
          tone: "neutral" as const,
          measure: `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND ${ecKind})`,
        }]
      : []),
    ...statuses.flatMap((st): KpiCardDef[] => [
      {
        key: `s:${st}`,
        // Dispatch's own Hold reads as a dispatch hold, not a clearance one.
        label: dept === "dispatch" && st === "Hold" ? "Dispatch hold" : planning && st === "Hold" ? "Planning hold" : st,
        sql: `(${deptStatusPredicate(dept, st)}) AND ${orderOpenSql("o")}`,
        params: { ...clear, dstatus: st },
        tone: toneFor(st),
        // Dispatch's LOT dispatch cards: their SOs' pumps dispatched, and not yet.
        ...(dept === "dispatch" && !(spare && !pump) && (st === "LOT dispatch" || st === LOT_DISPATCH_PENDING)
          ? { split: pumpSplit(soPumpsDispatchedSql("o"), "dispatched", "not dispatched") }
          : {}),
      },
      // Packing's Spare view, after Fully packed: those not Fully dispatch yet.
      ...(dept === "assembly" && spare && !pump && st === "Fully packed"
        ? [
            {
              key: "pkd",
              label: "Fully packed, not dispatched",
              sql: `${packedUndispatchedSql()} AND ${orderOpenSql("o")}`,
              params: { ...clear, pkd: "1" },
              tone: "part" as const,
            },
            // …and the SOs with a packing slip still without its picture.
            slipNoPictureCard(clear),
          ]
        : []),
      // Planning's Spare view, under Date awaited: SOs still without a readiness date 24 hours after the SO Sent to PPC Date.
      ...(planning && spare && !pump && st === "Date awaited"
        ? [
            {
              key: "await24",
              label: "Date awaited > 24h",
              sql: `${SPARE_AWAITED_LATE_SQL} AND ${orderOpenSql("o")}`,
              params: { ...clear, await24: "1" },
              tone: "danger" as const,
            },
          ]
        : []),
      // Planning's Pump view, under Date awaited: SOs still without a readiness date 3 days after the SO Sent to PPC Date.
      ...(pumpPlanning && st === "Date awaited"
        ? [
            {
              key: "pawait",
              label: "No date > 3 days",
              sql: `${PUMP_AWAITED_LATE_SQL} AND ${orderOpenSql("o")}`,
              params: { ...clear, pawait: "1" },
              tone: "danger" as const,
            },
          ]
        : []),
      // …and under In plan: SOs whose readiness date is past 3 weeks (6 Non Standard).
      ...(pumpPlanning && st === "In plan"
        ? [
            {
              key: "pover",
              label: "Over 3 / 6 weeks",
              sql: `${PUMP_OVER_SQL} AND ${orderOpenSql("o")}`,
              params: { ...clear, pover: "1" },
              tone: "danger" as const,
            },
          ]
        : []),
      // Planning's Spare view, under In plan: SOs whose readiness date is past 5 days of the SO Sent to PPC Date.
      ...(planning && spare && !pump && st === "In plan"
        ? [
            {
              key: "over5",
              label: "Over 5 days",
              sql: `${SPARE_OVER_FIVE_SQL} AND ${orderOpenSql("o")}`,
              params: { ...clear, over5: "1" },
              tone: "danger" as const,
            },
          ]
        : []),
    ]),
    ...(withOverdue
      ? [{ key: "overdue", label: "Overdue", sql: `(${deptOverduePredicate(dept)}) AND ${orderOpenSql("o")}`, params: { ...clear, overdue: "1" }, tone: "danger" as const }]
      : []),
    // Every department: its SOs on any hold, and on each kind.
    ...totalHoldCard(dept, clear),
    // Dispatch: Accounts' hold too, after CV's (it is what keeps an SO from going out).
    ...(dept === "dispatch"
      ? [
          { key: "hold:accounts", label: HOLD_BY_LABEL.accounts, sql: `${holdBySql("accounts")} AND ${orderOpenSql("o")}`, params: { ...clear, hold: "accounts" }, tone: "danger" as const },
          // Kept for stock: marked by Dispatch, or a Bill Mode Stock SO.
          { key: "dstock", label: "Stock SO", sql: `${STOCK_SO_SQL} AND ${orderOpenSql("o")}`, params: { ...clear, dstock: "1" }, tone: "neutral" as const },
          // Its 24-hour TAT, packed to dispatched.
          ...dispatchTatCards(clear),
        ]
      : []),
    // Planning: of its Fully ready SOs, what still waits on Assembly & Packing —
    // after the holds, a group of their own (the page sets them a little apart).
    ...(planning && statuses.includes("Fully ready")
      ? pump && !spare
        ? [
            {
              key: "s:ready_unassembled",
              label: "Fully ready (not assembled)",
              group: READY_WAITING,
              sql: `${SO_PLANNING_STATUS} = 'Fully ready'
                    AND ${soStageStatusSql("assembly", "o")} = 'Assembly pending' AND ${orderOpenSql("o")}`,
              params: { ...clear, dstatus: "Fully ready", pack: "Not assembled" },
              tone: toneFor("Fully ready"),
            },
            {
              key: "s:ready_unpacked",
              label: "Fully ready & assembled (not packed)",
              group: READY_WAITING,
              sql: `${SO_PLANNING_STATUS} = 'Fully ready'
                    AND ${soStageStatusSql("assembly", "o")} = 'Fully assembled'
                    AND ${soStageStatusSql("packing", "o")} = 'Packing pending' AND ${orderOpenSql("o")}`,
              params: { ...clear, dstatus: "Fully ready", pack: "Fully assembled,Not packed" },
              tone: toneFor("Fully ready"),
            },
          ]
        : [
            {
              key: "s:ready_notpacked",
              label: "Fully ready (not packed)",
              group: READY_WAITING,
              sql: `${SO_PLANNING_STATUS} = 'Fully ready'
                  AND EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND (${packingState("Not packed")}))
                  AND ${orderOpenSql("o")}`,
              params: { ...clear, dstatus: "Fully ready", pack: "Not packed" },
              tone: toneFor("Fully ready"),
            },
          ]
      : []),
  ];
  // Planning's Pump view: Accounts' and Dispatch's holds beside CV's, as the Spare view.
  if (pumpPlanning) {
    cards.push(
      ...(["accounts", "dispatch"] as const).map((by) => ({
        key: `hold:${by}`,
        label: HOLD_BY_LABEL[by],
        sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
        params: { ...clear, hold: by },
        tone: "danger" as const,
      }))
    );
  }
  // Packing's Spare view: its 24-hour TAT, ready to packed.
  if (dept === "assembly" && spare && !pump) cards.push(...packingTatCards(clear, undefined, "spare"));
  if (planning && spare && !pump) {
    cards.push(
      {
        key: "pkd",
        label: "Packed, not dispatched",
        sql: `${SPARE_PACKED_UNDISPATCHED_SQL} AND ${orderOpenSql("o")}`,
        params: { ...clear, pkd: "1" },
        tone: toneFor("Fully ready"),
      },
      // Why a packed SO has not gone: Accounts' hold, or Dispatch's, beside CV's.
      ...(["accounts", "dispatch"] as const).map((by) => ({
        key: `hold:${by}`,
        label: HOLD_BY_LABEL[by],
        sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
        params: { ...clear, hold: by },
        tone: "danger" as const,
      }))
    );
  }
  // Each status card says how many of its SOs Central Visibility holds — counted in it, the hold a badge.
  const withHeld = (planning && spare && !pump ? groupSpareCards(cards) : pumpPlanning ? groupPumpCards(cards) : cards).map((c) =>
    c.key.startsWith("s:") ? { ...c, held: CV_HOLD_SQL } : c
  );
  if (dept === "dispatch" || dept === "billing") return withPumpsAndGross(withHeld, types);
  return pumpPlanning ? withHeld.map((c) => (c.measure ? c : { ...c, also: { label: "pumps", measure: pumpQty } })) : withHeld;
}

/**
 * Planning's Spare view, in the order an SO goes: Date awaited with its SOs
 * still without a date after 24 hours; In plan with those over 5 days and
 * those overdue; then Partial and Fully ready, with the Fully ready not
 * packed and those packed but not dispatched; then the CV, Accounts and
 * Dispatch holds.
 */
function groupSpareCards(cards: KpiCardDef[]): KpiCardDef[] {
  const left = new Map(cards.map((c) => [c.key, c]));
  const take = (key: string, group: string, label?: string): KpiCardDef[] => {
    const c = left.get(key);
    if (!c) return [];
    left.delete(key);
    return [{ ...c, group, ...(label ? { label } : {}) }];
  };
  const ordered = [
    ...take("all", "SOs"),
    ...take("ecs", "SOs"),
    ...take("s:Date awaited", "Date awaited"),
    ...take("await24", "Date awaited", "No date > 24h"),
    ...take("s:In plan", "In plan"),
    ...take("over5", "In plan"),
    ...take("overdue", "In plan", "In plan overdue"),
    ...take("s:Partial ready", "Ready"),
    ...take("s:Fully ready", "Ready"),
    // Of the Fully ready: not packed yet, and packed but not gone out.
    ...take("s:ready_notpacked", "Ready", "Fully ready, not packed"),
    ...take("pkd", "Ready"),
    ...take("s:Hold", "Planning hold"),
    ...take("hold:cv", "Hold"),
    ...take("hold:accounts", "Hold"),
    ...take("hold:dispatch", "Hold"),
  ];
  return [...ordered, ...[...left.values()].map((c) => (c.group ? c : { ...c, group: "Hold" }))];
}

/**
 * Planning's Pump view, as the Spare view: Date awaited with its SOs still
 * without a date after 3 days; In plan with those past 3 weeks (6 Non
 * Standard) and those overdue; then Partial and Fully ready, with the Fully
 * ready not assembled and those assembled but not packed; then the holds.
 */
function groupPumpCards(cards: KpiCardDef[]): KpiCardDef[] {
  const left = new Map(cards.map((c) => [c.key, c]));
  const take = (key: string, group: string, label?: string): KpiCardDef[] => {
    const c = left.get(key);
    if (!c) return [];
    left.delete(key);
    return [{ ...c, group, ...(label ? { label } : {}) }];
  };
  const ordered = [
    ...take("all", "SOs"),
    ...take("ecs", "SOs"),
    ...take("s:Date awaited", "Date awaited"),
    ...take("pawait", "Date awaited"),
    ...take("s:In plan", "In plan"),
    ...take("pover", "In plan"),
    ...take("overdue", "In plan", "In plan overdue"),
    ...take("s:Partial ready", "Ready"),
    ...take("s:Fully ready", "Ready"),
    ...take("s:ready_unassembled", "Ready", "Fully ready, not assembled"),
    ...take("s:ready_unpacked", "Ready", "Assembled, not packed"),
    ...take("s:Hold", "Planning hold"),
    ...take("hold:cv", "Hold"),
    ...take("hold:accounts", "Hold"),
    ...take("hold:dispatch", "Hold"),
  ];
  return [...ordered, ...[...left.values()].map((c) => (c.group ? c : { ...c, group: "Hold" }))];
}

// Matches the SO's own identity columns or any of its ECs.
/** SO No., Sl. No. and EC No. only: for a department that never sees who the client is (lib/client-visibility). */
const soAndEcSearchNoClient = (term: string) => `(o.so_no ILIKE ${term}
             OR o.sl_no::text ILIKE ${term}
             OR EXISTS (SELECT 1 FROM order_items s
                         WHERE s.order_id = o.id AND s.ec_no ILIKE ${term}))`;

const soAndEcSearch = (term: string) => `(o.so_no ILIKE ${term} OR o.client_name ILIKE ${term}
             OR o.sl_no::text ILIKE ${term}
             OR EXISTS (SELECT 1 FROM order_items s
                         WHERE s.order_id = o.id AND s.ec_no ILIKE ${term}))`;

export type OrderMakingRow = Record<string, unknown> & {
  id: string;
  sl_no: number;
  /** Client / Purchase Order fields that apply and are still blank. */
  missing: string[];
  /** Sales Order details that apply and are still blank. */
  so_missing: string[];
  so_assignee_id: string | null;
  so_assignee_name: string | null;
  /** A 360° View account's test order (lib/test-orders). */
  is_test?: boolean;
  /** How many steps its assignment history has. */
  so_assign_changes?: number;
  /** Carried in by the migration from Excel: assigned to no one. */
  so_migrated?: boolean;
  so_assigned_at: string | null;
  /** When the PO form (step 1) was saved: the day the SO was made in the portal. */
  po_saved_on: string | null;
  so_details_filled_at: string | null;
  /** How many ECs the SO has, and its BOI flag — for Order Making's Add-On. */
  ec_count: number;
  boi: string | null;
  /** The SO's ECs with their Add-On fields, for Order Making to edit or delete. */
  items: Record<string, unknown>[];
  /** The checklist on its current version: points answered and to answer, the SO team's and the PO team's. */
  ckl_so: number;
  ckl_so_total: number;
  ckl_po: number;
  ckl_po_total: number;
  /** Points Order Making PO has verified, of all of them (auto too). */
  ckl_ver: number;
  ckl_ver_total: number;
};

/**
 * Order Making's page: one page of SOs, newest first — only their Client and
 * Purchase Order details, and which of those are still blank (where they
 * apply: no PO on an FR order). `missingOnly` keeps the ones still lacking.
 */
/** Order Making's 48-hour TAT (2 working days, Sunday not counted): an SO past it and not yet sent to Operation (Only Billing never goes; closed SOs left out). */
const OM_TAT_PENDING_LATE = `o.po_received_date IS NOT NULL AND o.ec_sent_operation_date IS NULL
  AND ${workdaysBetweenSql("o.po_received_date", "(now() AT TIME ZONE 'Asia/Kolkata')::date")} > ${OM_TAT_DAYS}
  AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> 'Only Billing' AND ${orderOpenSql("o")}`;
/** …and one sent to Operation past it. */
const OM_TAT_SENT_LATE = `o.po_received_date IS NOT NULL AND o.ec_sent_operation_date IS NOT NULL
  AND ${workdaysBetweenSql("o.po_received_date", "o.ec_sent_operation_date")} > ${OM_TAT_DAYS}`;
/** Sent to Operation within it. */
const OM_TAT_MET = `o.po_received_date IS NOT NULL AND o.ec_sent_operation_date IS NOT NULL
  AND ${workdaysBetweenSql("o.po_received_date", "o.ec_sent_operation_date")} <= ${OM_TAT_DAYS}`;
/** Not sent yet, and still within it (the same SOs as past it, otherwise). */
const OM_TAT_RUNNING = `o.po_received_date IS NOT NULL AND o.ec_sent_operation_date IS NULL
  AND ${workdaysBetweenSql("o.po_received_date", "(now() AT TIME ZONE 'Asia/Kolkata')::date")} <= ${OM_TAT_DAYS}
  AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> 'Only Billing' AND ${orderOpenSql("o")}`;

/**
 * Central Visibility's 24-hour TAT (1 working day, Sunday not counted): SO Sent
 * to Operation to SO Sent to PPC. Only Billing never goes to PPC; an SO closed
 * before it went no longer runs one.
 */
const CV_TAT_GOES = `NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> 'Only Billing'`;
const CV_TAT_TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const CV_TAT_SQL = {
  /** Past it and not sent to PPC yet. */
  pending_late: `o.ec_sent_operation_date IS NOT NULL AND o.so_handover_date IS NULL
    AND ${workdaysBetweenSql("o.ec_sent_operation_date", CV_TAT_TODAY)} > ${CV_TAT_DAYS} AND ${CV_TAT_GOES} AND ${orderOpenSql("o")}`,
  /** Sent to PPC past it. */
  sent_late: `o.ec_sent_operation_date IS NOT NULL AND o.so_handover_date IS NOT NULL
    AND ${workdaysBetweenSql("o.ec_sent_operation_date", "o.so_handover_date")} > ${CV_TAT_DAYS} AND ${CV_TAT_GOES}`,
  /** Sent to PPC within it. */
  met: `o.ec_sent_operation_date IS NOT NULL AND o.so_handover_date IS NOT NULL
    AND ${workdaysBetweenSql("o.ec_sent_operation_date", "o.so_handover_date")} <= ${CV_TAT_DAYS} AND ${CV_TAT_GOES}`,
  /** Not sent yet, still within it. */
  running: `o.ec_sent_operation_date IS NOT NULL AND o.so_handover_date IS NULL
    AND ${workdaysBetweenSql("o.ec_sent_operation_date", CV_TAT_TODAY)} <= ${CV_TAT_DAYS} AND ${CV_TAT_GOES} AND ${orderOpenSql("o")}`,
};
/** The SOs a Central TAT filter picks. */
export function cvTatSql(f: NonNullable<OrderListFilter["cvTat"]>[number]): string {
  if (f === "reason_pending") return `(${CV_TAT_SQL.sent_late}) AND NULLIF(btrim(o.cv_tat_reason), '') IS NULL`;
  return `(${CV_TAT_SQL[f]})`;
}
/** The Orders page's Central Visibility TAT cards (Spare and Pump alike). */
function cvTatCards(clear: Record<string, string | null>): KpiCardDef[] {
  const card = (value: "running" | "pending_late" | "sent_late", label: string, tone: KpiCardDef["tone"], note: string): KpiCardDef => ({
    key: `cvtat:${value}`,
    label,
    group: "Central Visibility TAT (24h)",
    sql: cvTatSql(value),
    params: { ...clear, cvtat: value },
    tone,
    note,
  });
  return [
    card("running", "Within 24h, not sent", "pending", "Sent to Operation, PPC due"),
    card("pending_late", "Past 24h, not sent", "danger", "Still to send to PPC"),
    card("sent_late", "Sent after 24h", "part", "Sent to PPC late"),
  ];
}

/**
 * Working days the SO (alias o) spent on Dispatch hold between two DATE
 * expressions (Sunday not counted): a hold pauses Dispatch's clock. As
 * holdWorkdays in lib/order-schema.
 */
const DISPATCH_HOLD_WD_SQL = (o: string, start: string, end: string) => `(SELECT COALESCE(sum(GREATEST(0,
        ${workdaySql(`LEAST(COALESCE(dh.held_to, ${end}), ${end})`)} - ${workdaySql(`GREATEST(dh.held_from, ${start})`)})), 0)
       FROM order_dispatch_holds dh WHERE dh.order_id = ${o}.id)`;
/**
 * Dispatch's 24-hour TAT (1 working day, Sunday not counted, the days on
 * Dispatch hold not counted): from packing to the Dispatch Date. A dispatch
 * counts from its packed date (INVOICE_PACKED_ON_SQL); packed lots no sent
 * dispatch carries count from the earliest of them — not while the SO is on
 * Dispatch hold (its clock stands), closed, or Fully dispatched. Built on
 * call: the SQL it reads is defined further down.
 */
export function dispatchTatSql(f: NonNullable<OrderListFilter["dispatchTat"]>[number]): string {
  // Each sent dispatch with its packed date, read once.
  const sent = `FROM (SELECT tiv.dispatch_date AS dd, tiv.dispatch_tat_reason AS reason, ${INVOICE_PACKED_ON_SQL("tiv")} AS pk
                   FROM order_invoices tiv WHERE tiv.order_id = o.id AND tiv.dispatch_date IS NOT NULL) tx
          WHERE tx.pk IS NOT NULL`;
  const lateDispatch = `${workdaysBetweenSql("tx.pk", "tx.dd")} - ${DISPATCH_HOLD_WD_SQL("o", "tx.pk", "tx.dd")} > ${DISPATCH_TAT_DAYS}`;
  if (f === "sent_late") return `EXISTS (SELECT 1 ${sent} AND ${lateDispatch})`;
  if (f === "met") return `(EXISTS (SELECT 1 ${sent}) AND NOT EXISTS (SELECT 1 ${sent} AND ${lateDispatch}))`;
  if (f === "reason_pending")
    return `EXISTS (SELECT 1 ${sent} AND ${lateDispatch} AND tx.dd >= DATE ${lit(DISPATCH_TAT_REASON_FROM)}
      AND NULLIF(btrim(tx.reason), '') IS NULL)`;
  // Packed, not gone yet: from the earliest of it to today.
  const over = `${workdaysBetweenSql("ux.up", CV_TAT_TODAY)} - ${DISPATCH_HOLD_WD_SQL("o", "ux.up", CV_TAT_TODAY)} > ${DISPATCH_TAT_DAYS}`;
  return `(${DISPATCH_TAT_RUNS_SQL("o")} AND EXISTS (SELECT 1 FROM (SELECT ${UNSENT_PACKED_ON_SQL("o")} AS up) ux
      WHERE ux.up IS NOT NULL AND ${f === "pending_late" ? over : `NOT (${over})`}))`;
}
/** Dispatch's clock runs on the SO (alias o): open, on no hold (a Dispatch hold pauses it), not Fully dispatched. */
const DISPATCH_TAT_RUNS_SQL = (o: string) =>
  `(${orderOpenSql(o)} AND NOT ${soHoldSql(o, "dispatch")} AND ${orderStatusSql(o)} <> 'Fully dispatch')`;
/**
 * Packing's 24-hour TAT (1 working day, Sunday not counted): a pump lot packed
 * within a day of its alignment. Lot by lot — a lot's days are the same on
 * every EC's row of it. Aligned lots not packed yet count only while the SO is
 * open and on no hold.
 */
export function packingTatSql(f: NonNullable<OrderListFilter["packingTat"]>[number], kind: "pump" | "spare" = "pump"): string {
  // A Spare lot's clock starts the day Planning has it ready (Partial or Fully ready).
  const start = kind === "spare" ? "trl.ready_date" : "trl.alignment_date";
  const lots = kind === "spare"
    ? `FROM order_ready_lots trl JOIN order_items tit ON tit.id = trl.item_id
          WHERE tit.order_id = o.id AND ${spareEcSql("tit", "o")} AND trl.ready_date IS NOT NULL
            AND trl.status IN (${LOT_READY_STATUSES.map(lit).join(", ")})`
    : `FROM order_ready_lots trl JOIN order_items tit ON tit.id = trl.item_id
          WHERE tit.order_id = o.id AND tit.item_type IN ('Pump', 'ROLB') AND trl.alignment_date IS NOT NULL`;
  const packed = `${lots} AND trl.packed_date IS NOT NULL`;
  const late = `${workdaysBetweenSql(start, "trl.packed_date")} > ${PACKING_TAT_DAYS}`;
  if (f === "sent_late") return `EXISTS (SELECT 1 ${packed} AND ${late})`;
  if (f === "met") return `(EXISTS (SELECT 1 ${packed}) AND NOT EXISTS (SELECT 1 ${packed} AND ${late}))`;
  if (f === "reason_pending")
    return `EXISTS (SELECT 1 ${packed} AND ${late} AND trl.packed_date >= DATE ${lit(PACKING_TAT_REASON_FROM)}
      AND NULLIF(btrim(trl.packing_tat_reason), '') IS NULL)`;
  const over = `${workdaysBetweenSql(start, CV_TAT_TODAY)} > ${PACKING_TAT_DAYS}`;
  return `(${orderOpenSql("o")} AND NOT ${soHoldSql("o", "assembly")}
    AND EXISTS (SELECT 1 ${lots} AND trl.packed_date IS NULL AND ${f === "pending_late" ? over : `NOT (${over})`}))`;
}
/** Packing's 24-hour TAT cards: Packing's Pump view (from alignment) and Spare view (from ready). */
export function packingTatCards(clear: Record<string, string | null>, group?: string, kind: "pump" | "spare" = "pump"): KpiCardDef[] {
  const from = kind === "spare" ? "Ready" : "Aligned";
  const card = (value: "running" | "pending_late" | "sent_late", label: string, tone: KpiCardDef["tone"], note: string): KpiCardDef => ({
    key: `ptat:${value}`,
    label,
    ...(group ? { group } : {}),
    sql: packingTatSql(value, kind),
    params: { ...clear, ptat: value },
    tone,
    note,
  });
  return [
    card("running", `${from}, within 24h`, "pending", "Not packed yet"),
    card("pending_late", `${from}, past 24h`, "danger", "Not packed yet"),
    card("sent_late", "Packed after 24h", "part", "Packed late"),
  ];
}
/**
 * Alignment's TAT: a pump lot aligned by its To Be Dispatch Date (the lot's,
 * set on the Dispatch Plan) less 1 working day (Sunday not counted). Lot by
 * lot; lots not aligned yet count only while the SO is open and on no hold.
 * No To Be Dispatch Date: no TAT.
 */
export function alignmentTatSql(f: NonNullable<OrderListFilter["alignmentTat"]>[number]): string {
  const tbdDate = "atl.final_dispatch_target_date";
  const due = addWorkdaysSql(tbdDate, -ALIGNMENT_TAT_DAYS);
  // The lots needing alignment, with a To Be Dispatch Date: every pump lot now (No, or blank and packed, only on one from before).
  const lots = `FROM order_ready_lots atl JOIN order_items ait ON ait.id = atl.item_id
          WHERE ait.order_id = o.id AND ait.item_type IN ('Pump', 'ROLB') AND COALESCE(atl.qty, 0) > 0
            AND (atl.final_alignment = 'Yes' OR (COALESCE(atl.final_alignment, '') = '' AND atl.packed_date IS NULL))
            AND ${tbdDate} IS NOT NULL`;
  const aligned = `${lots} AND atl.alignment_date IS NOT NULL`;
  const late = `${workdaysBetweenSql(due, "atl.alignment_date")} > 0`;
  if (f === "sent_late") return `EXISTS (SELECT 1 ${aligned} AND ${late})`;
  if (f === "met") return `(EXISTS (SELECT 1 ${aligned}) AND NOT EXISTS (SELECT 1 ${aligned} AND ${late}))`;
  if (f === "reason_pending")
    return `EXISTS (SELECT 1 ${aligned} AND ${late} AND atl.alignment_date >= DATE ${lit(ALIGNMENT_TAT_REASON_FROM)}
      AND NULLIF(btrim(atl.alignment_tat_reason), '') IS NULL)`;
  // Not aligned yet: past due once any such lot is past its own date; else still within it.
  const over = `${workdaysBetweenSql(due, CV_TAT_TODAY)} > 0`;
  const pendingLate = `EXISTS (SELECT 1 ${lots} AND atl.alignment_date IS NULL AND ${over})`;
  return `(${orderOpenSql("o")} AND NOT ${soHoldSql("o", "assembly")} AND ${
    f === "pending_late" ? pendingLate : `EXISTS (SELECT 1 ${lots} AND atl.alignment_date IS NULL) AND NOT ${pendingLate}`
  })`;
}
/** Alignment's TAT cards: Assembly's Pump view. */
export function alignmentTatCards(clear: Record<string, string | null>): KpiCardDef[] {
  const card = (value: "running" | "pending_late" | "sent_late", label: string, tone: KpiCardDef["tone"], note: string): KpiCardDef => ({
    key: `atat:${value}`,
    label,
    sql: alignmentTatSql(value),
    params: { ...clear, atat: value },
    tone,
    note,
  });
  return [
    card("running", "Align by To Be Dispatch − 1 day", "pending", "Not aligned yet"),
    card("pending_late", "Alignment past due", "danger", "Not aligned yet"),
    card("sent_late", "Aligned late", "part", "After To Be Dispatch − 1 day"),
  ];
}
/** Dispatch's 24-hour TAT cards: on the Orders page (grouped) and Dispatch's own. */
function dispatchTatCards(clear: Record<string, string | null>, group?: string): KpiCardDef[] {
  const card = (value: "running" | "pending_late" | "sent_late", label: string, tone: KpiCardDef["tone"], note: string): KpiCardDef => ({
    key: `dtat:${value}`,
    label,
    ...(group ? { group } : {}),
    sql: dispatchTatSql(value),
    params: { ...clear, dtat: value },
    tone,
    note,
  });
  return [
    card("running", "Packed, within 24h", "pending", "Not dispatched yet"),
    card("pending_late", "Packed, past 24h", "danger", "Not dispatched yet"),
    card("sent_late", "Dispatched after 24h", "part", "Went out late"),
  ];
}

/** Order Making's summary cards, of the kind shown (Spare / Pump): shared with the Orders page's department board. */
export function orderMakingKpiCards(types: string[]): KpiCardDef[] {
  const omSpare = types.some((t) => t.toLowerCase() === "spare");
  const omPump = types.some((t) => ["pump", "rolb"].includes(t.toLowerCase()));
  const omEcKind = omSpare && !omPump ? spareEcSql("s", "o") : omPump && !omSpare ? `NOT (${spareEcSql("s", "o")})` : "TRUE";
  // The cards leave "Assigned to" as the filter bar set it (only Unassigned sets it).
  return [
    { key: "all", label: "All SOs", sql: null, params: { sos: null, missing: null, omhold: null, omtat: null }, tone: "neutral" },
    // How many ECs those SOs hold, of the kind shown: a figure, not a filter.
    {
      key: "ecs",
      label: "ECs",
      sql: null,
      params: {},
      tone: "neutral",
      measure: `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND ${omEcKind})`,
    },
    { key: "unassigned", label: "Unassigned", sql: `o.so_assignee_id IS NULL AND ${assignableSql("o")}`, params: { sos: null, asg: UNASSIGNED, missing: null, omtat: null }, tone: "pending" },
    { key: "pending", label: "SO details pending", sql: `NOT ${SO_DETAILS_FILLED_SQL} AND ${orderOpenSql("o")}`, params: { sos: "pending", missing: null, omtat: null }, tone: "pending" },
    // The 48-hour TAT from the PO Receiving Date: past it and not yet sent to Operation, or sent past it.
    { key: "tat:pending_late", label: "Past 48h TAT, not sent", sql: OM_TAT_PENDING_LATE, params: { sos: null, missing: null, omhold: null, omtat: "pending_late" }, tone: "danger" },
    { key: "tat:sent_late", label: "Sent after 48h TAT", sql: OM_TAT_SENT_LATE, params: { sos: null, missing: null, omhold: null, omtat: "sent_late" }, tone: "pending" },
    // No SO details filled / Missing details cards: not needed on Order Making.
    // Order Making's own holds, and every hold on its SOs.
    {
      key: "omhold",
      label: "Order Making hold",
      sql: `COALESCE(o.om_status, '') = 'Hold' AND ${orderOpenSql("o")}`,
      params: { sos: null, missing: null, omhold: "om", omtat: null },
      tone: "danger",
    },
    // …and each other kind, as the departments show them (no card for every hold together).
    ...HOLD_BY.map(
      (by): KpiCardDef => ({
        key: `hold:${by}`,
        label: HOLD_BY_LABEL[by],
        sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
        params: { sos: null, missing: null, omhold: by, omtat: null },
        tone: "danger",
      })
    ),
  ];
}

export async function listOrdersForOrderMaking(opts: {
  page: number;
  /** Test orders (lib/test-orders) on the list too: Admin and 360° View. */
  showTest?: boolean;
  search: string;
  filter: OrderMakingFilter;
  /** An Order Making SO member: only the SOs assigned to them, pending first. */
  assigneeScope?: string | null;
  /** Count the summary cards too. */
  withKpis?: boolean;
  /** Every matching SO rather than one page — for the Excel report. */
  all?: boolean;
}): Promise<PageResult<OrderMakingRow> & { kpis?: KpiCard[] }> {
  const f = opts.filter;
  // The PO's fields; the Sales Order details are counted on their own.
  const own = ORDER_MAKING_FIELDS.filter(
    // PO Receiving Date came later: shown and filled, but it does not make
    // every SO before it read as missing a PO detail.
    (x) =>
      !x.computed &&
      !SO_DETAIL_COLUMNS.includes(x.column) &&
      x.group !== "Handover" &&
      x.group !== "Order Making Hold" &&
      x.column !== "po_received_date" &&
      // A USD SO's rate goes with its Sales Order details, not its PO.
      x.column !== "order_fx_rate"
  );
  const missingSql = `array_remove(ARRAY[
      ${own.map((x) => `CASE WHEN (${appliesSql(x)}) AND NOT (${filledSql(x)}) THEN ${lit(x.label)} END`).join(",\n      ")}
    ]::text[], NULL)`;
  // Order Making's own facets. Values are checked against fixed lists or as
  // ISO dates before they get here, and still go in quoted.
  // The facets as clauses, for the list and (without its own state filters) for the cards.
  const buildClauses = (ff: OrderMakingFilter): string[] => {
    // A cancelled or diverted SO stays on the list (red), but has no work left:
    // the assignee / SO details / missing filters leave it out.
    const clauses: string[] = [opts.showTest ? "TRUE" : "NOT o.is_test"];
    if (ff.assignees.length || ff.soState || ff.missingOnly) clauses.push(orderOpenSql("o"));
    // A member sees only their own; an id that is not one sees nothing.
    if (opts.assigneeScope !== undefined) {
      clauses.push(
        opts.assigneeScope && UUID_RE.test(opts.assigneeScope)
          ? `o.so_assignee_id = ${lit(opts.assigneeScope)}::uuid`
          : "FALSE"
      );
    }
    if (ff.assignees.length) {
      const ids = ff.assignees.filter((a) => a !== UNASSIGNED);
      const any: string[] = [];
      if (ids.length) any.push(`o.so_assignee_id IN (${ids.map((id) => `${lit(id)}::uuid`).join(", ")})`);
      // Unassigned: those still to assign — not dispatched, cancelled or diverted.
      if (ff.assignees.includes(UNASSIGNED)) any.push(`(o.so_assignee_id IS NULL AND ${assignableSql("o")})`);
      clauses.push(`(${any.join(" OR ")})`);
    }
    if (ff.soState === "filled") clauses.push(SO_DETAILS_FILLED_SQL);
    if (ff.soState === "pending") clauses.push(`NOT ${SO_DETAILS_FILLED_SQL}`);
    // SO Sent to Operation: Yes once its date is entered. No: still to send.
    // Never an Only Billing SO, either way: it does not go to Operation at all.
    // No leaves out a cancelled or diverted one too, which no longer goes anywhere.
    if (ff.sentOps === "yes") clauses.push(`o.ec_sent_operation_date IS NOT NULL AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)}`);
    if (ff.sentOps === "no")
      clauses.push(`o.ec_sent_operation_date IS NULL AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)} AND ${orderOpenSql("o")}`);
    // SO Sent to PPC: Yes once its date is entered; blank is No. Never an Only Billing SO;
    // No leaves out a cancelled or diverted one too.
    if (ff.sentPpc === "yes") clauses.push(`o.so_handover_date IS NOT NULL AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)}`);
    if (ff.sentPpc === "no") clauses.push(`o.so_handover_date IS NULL AND ${orderOpenSql("o")} AND NOT ${onlyBillingSql("o")} AND COALESCE(o.bill_mode, '') <> ${lit(ONLY_BILLING)}`);
    // Versioned: a new version made of the SO (v1 on); Not versioned: still v0.
    if (ff.versioned === "yes") clauses.push(`COALESCE(o.version_no, 0) > 0`);
    if (ff.versioned === "no") clauses.push(`COALESCE(o.version_no, 0) = 0`);
    // The checklist. Pending: only SOs still worked on (open, not dispatched,
    // not carried in by the migration) — as for assigning. An FR or Only
    // Billing SO needs none: in no checklist state.
    if (ff.checklist) clauses.push(checklistRequiredSql("o"));
    if (ff.checklist === "done") clauses.push(checklistDoneSql("o"));
    if (ff.checklist === "pending") clauses.push(`${assignableSql("o")} AND NOT ${checklistDoneSql("o")}`);
    if (ff.checklist === "so_pending") clauses.push(`${assignableSql("o")} AND NOT ${checklistDoneSql("o", "SO")}`);
    if (ff.checklist === "po_pending") clauses.push(`${assignableSql("o")} AND NOT ${checklistDoneSql("o", "PO")}`);
    if (ff.checklist === "verify_pending") clauses.push(`${assignableSql("o")} AND ${checklistVerifiedSql("o")} < ${checklistPointsSql("o")}`);
    if (ff.checklist === "verified") clauses.push(`${checklistVerifiedSql("o")} >= ${checklistPointsSql("o")}`);
    if (ff.missingOnly) clauses.push(`(cardinality(${missingSql}) > 0 OR NOT ${SO_DETAILS_FILLED_SQL})`);
    // The 48-hour TAT.
    if (ff.tat === "pending_late") clauses.push(OM_TAT_PENDING_LATE);
    if (ff.tat === "sent_late") clauses.push(OM_TAT_SENT_LATE);
    if (ff.tat === "missed") clauses.push(`((${OM_TAT_PENDING_LATE}) OR (${OM_TAT_SENT_LATE}))`);
    if (ff.tat === "met") clauses.push(OM_TAT_MET);
    if (ff.tat === "running") clauses.push(OM_TAT_RUNNING);
    if (ff.hold === "om") clauses.push(`COALESCE(o.om_status, '') = 'Hold'`);
    if (ff.hold === "all") clauses.push(`${onHoldSql("order_making")} AND ${orderOpenSql("o")}`);
    if (ff.hold && (HOLD_BY as readonly string[]).includes(ff.hold)) clauses.push(`${holdBySql(ff.hold as HoldBy)} AND ${orderOpenSql("o")}`);
    if (ff.billTypes.length) {
      const types = ff.billTypes.filter((t) => t !== NOT_SET);
      const any: string[] = [];
      if (types.length) any.push(`TRIM(COALESCE(o.bill_type, '')) IN (${types.map(lit).join(", ")})`);
      if (ff.billTypes.includes(NOT_SET)) any.push(`NULLIF(TRIM(o.bill_type), '') IS NULL`);
      clauses.push(`(${any.join(" OR ")})`);
    }
    if (ff.categories.length) {
      const cats = ff.categories.filter((t) => t !== NOT_SET);
      const any: string[] = [];
      if (cats.length) any.push(`TRIM(COALESCE(o.so_category, '')) IN (${cats.map(lit).join(", ")})`);
      if (ff.categories.includes(NOT_SET)) any.push(`NULLIF(TRIM(o.so_category), '') IS NULL`);
      clauses.push(`(${any.join(" OR ")})`);
    }
    // Spare type: Spare SOs only, a blank one read as a plain Spare.
    if (ff.spareTypes.length) {
      clauses.push(
        `(TRIM(COALESCE(o.order_type, '')) = 'Spare' AND COALESCE(NULLIF(TRIM(o.spare_type), ''), 'Spare') IN (${ff.spareTypes.map(lit).join(", ")}))`
      );
    }
    // Purchase order date: the date on the customer's PO.
    if (ff.dateField === "cpo_date") {
      if (ff.from) clauses.push(`o.customer_po_date >= ${lit(ff.from)}::date`);
      if (ff.to) clauses.push(`o.customer_po_date <= ${lit(ff.to)}::date`);
    }
    // PO receiving date: the day the PO reached us.
    if (ff.dateField === "po_date") {
      if (ff.from) clauses.push(`o.po_received_date >= ${lit(ff.from)}::date`);
      if (ff.to) clauses.push(`o.po_received_date <= ${lit(ff.to)}::date`);
    }
    if (ff.dateField === "op_date") {
      if (ff.from) clauses.push(`o.ec_sent_operation_date >= ${lit(ff.from)}::date`);
      if (ff.to) clauses.push(`o.ec_sent_operation_date <= ${lit(ff.to)}::date`);
    }
    // Versioned date: the day a new version of the SO was made (any of them), India time.
    if (ff.dateField === "versioned" && (ff.from || ff.to)) {
      const day = "(vv.created_at AT TIME ZONE 'Asia/Kolkata')::date";
      const c = [ff.from && `${day} >= ${lit(ff.from)}::date`, ff.to && `${day} <= ${lit(ff.to)}::date`].filter(Boolean).join(" AND ");
      clauses.push(`EXISTS (SELECT 1 FROM order_versions vv WHERE vv.order_id = o.id AND ${c})`);
    }
    return clauses;
  };
  const clauses = buildClauses(f);
  // The cards: the queue before the assignee / SO details / missing filters.
  const kf = f.kpiFilter;
  const base = buildClauses(
    kf
      ? { ...f, assignees: kf.assignees, soState: kf.soState, missingOnly: kf.missingOnly, hold: kf.hold, tat: kf.tat }
      : { ...f, assignees: [], soState: null, missingOnly: false, hold: null, tat: null }
  );
  const omCards: KpiCardDef[] | undefined = opts.withKpis ? orderMakingKpiCards(f.types) : undefined;
  const dir = f.sort?.startsWith("-") ? "DESC" : "ASC";
  const orderBy =
    f.sort && /^-?(so_date|po_received_date|ec_sent_operation_date)$/.test(f.sort)
      ? `o.${f.sort.replace("-", "")} ${dir} NULLS LAST, o.sl_no DESC`
      : f.sort === "so_no" || f.sort === "-so_no"
        ? soNoOrderBy(dir)
      : f.sort === "ecs" || f.sort === "-ecs"
        ? `(SELECT count(*) FROM order_items i WHERE i.order_id = o.id) ${dir}, o.sl_no DESC`
      : f.sort === "assignee" || f.sort === "-assignee"
        ? // By the member's name; unassigned SOs last either way.
          `(SELECT lower(COALESCE(NULLIF(btrim(su.full_name), ''), su.email)) FROM users su WHERE su.id = o.so_assignee_id) ${dir} NULLS LAST, o.sl_no DESC`
      : f.sort === "sl"
        ? "o.sl_no ASC"
        : "o.sl_no DESC";
  // A member works down what is still pending.
  const ordered = opts.assigneeScope && !f.sort ? `(${SO_DETAILS_FILLED_SQL}) ASC, o.sl_no DESC` : orderBy;
  const { ids, total, page, kpis } = await pageOfOrderIds({
    kpis: omCards ? { restrict: base.join(" AND "), cards: omCards } : undefined,
    page: opts.page,
    search: opts.search,
    restrict: clauses.join(" AND "),
    searchable: (term) =>
      `(o.so_no ILIKE ${term} OR o.client_name ILIKE ${term} OR o.client_code ILIKE ${term}
        OR o.po_no ILIKE ${term} OR o.sl_no::text ILIKE ${term})`,
    filter: sharedFacets(f),
    orderBy: ordered,
    all: opts.all,
    kpiPicked: f.kpiPicked ?? null,
  });
  if (ids.length === 0) return { ...pageResult<OrderMakingRow>([], total, page), kpis };
  const cols = ORDER_MAKING_FIELDS.map((f) =>
    f.type === "date" ? `to_char(o.${f.column}, 'YYYY-MM-DD') AS ${f.column}` : `o.${f.column}`
  ).join(", ");
  const r = await query<OrderMakingRow>(
    `SELECT o.id, o.sl_no::int AS sl_no, ${cols}, ${missingSql} AS missing,
            ${SO_DETAILS_MISSING_SQL} AS so_missing,
            -- The Operation column's line.
            to_char(o.so_handover_date, 'YYYY-MM-DD') AS so_handover_date,
            o.so_assignee_id, au.full_name AS so_assignee_name, o.so_migrated,
            -- A 360° View account's test order (lib/test-orders).
            o.is_test,
            -- How many times it was assigned, reassigned or unassigned.
            (SELECT count(*)::int FROM order_so_assignment_history ah WHERE ah.order_id = o.id) AS so_assign_changes,
            -- Every Clear / Hold, oldest first: its reason and remarks (the report lists them all).
            COALESCE((SELECT jsonb_agg(jsonb_build_object('status', h.status, 'reason', h.reason, 'remarks', h.remarks,
                                                          'at', to_char(h.created_at AT TIME ZONE 'Asia/Kolkata', 'DD-Mon-YY'))
                                       ORDER BY h.created_at)
                        FROM order_om_status_history h WHERE h.order_id = o.id), '[]'::jsonb) AS om_history,
            to_char(o.so_assigned_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS so_assigned_at,
            to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS po_saved_on,
            to_char(o.so_details_filled_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS so_details_filled_at,
            o.clearance_status, o.clearance_hold_reason, o.clearance_remarks,
            -- The holds every department shows on the SO, and Only Billing.
            o.accounts_hold_status, o.accounts_hold_reason, o.accounts_hold_remarks, o.only_billing,
            -- The row colour, as in the departments: the SO's dispatch status, a Dispatch hold included.
            ${DISPATCH_STATUS} AS so_dispatch_status,
            o.dispatch_status, o.status_override,
            -- A Pump SO's current version (0 until a new one is made).
            o.version_no,
            (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id) AS ec_count,
            o.boi,
            -- The checklist on the current version, each team's part.
            ${checklistAnsweredSql("o", "SO")} AS ckl_so, ${checklistTotalSql("o", "SO")} AS ckl_so_total,
            ${checklistAnsweredSql("o", "PO")} AS ckl_po, ${checklistTotalSql("o", "PO")} AS ckl_po_total,
            ${checklistVerifiedSql("o")} AS ckl_ver, ${checklistPointsSql("o")} AS ckl_ver_total,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                        'id', i.id, 'ec_no', i.ec_no, 'ec_date', to_char(i.ec_date, 'YYYY-MM-DD'),
                        -- Every field of the EC form: one missing here opens blank, and saves blank.
                        'ec_link', i.ec_link, 'ec_link_at', i.ec_link_at, 'ec_links', i.ec_links, 'base_plate', i.base_plate,
                        'pump_type', i.pump_type, 'model_no', i.model_no, 'internal_model', i.internal_model,
                        'stator_model', i.stator_model, 'joint', i.joint,
                        'quantity', i.quantity, 'suction', i.suction, 'delivery', i.delivery,
                        'pump_sno', i.pump_sno, 'application', i.application, 'version', i.version,
                        'capacity', i.capacity, 'capacity_unit', i.capacity_unit, 'head', i.head,
                        'head_unit', i.head_unit, 'drive_motor_rating', i.drive_motor_rating,
                        'drive_motor_rating_unit', i.drive_motor_rating_unit,
                        'drive_motor_speed', i.drive_motor_speed, 'pump_speed', i.pump_speed,
                        'liquid', i.liquid, 'tag_no', i.tag_no, 'boi', i.boi,
                        'item_type', i.item_type, 'packing_items', i.packing_items, 'part_items', i.part_items)
                        ORDER BY i.ec_no)
                        FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb) AS items
       FROM orders o
       LEFT JOIN users au ON au.id = o.so_assignee_id
      WHERE o.id = ANY($1::uuid[])`,
    [ids]
  );
  const at = new Map(ids.map((id, i) => [id, i]));
  r.rows.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
  return { ...pageResult(r.rows, total, page), kpis };
}

/** The most SOs a printed queue report carries. */
const REPORT_LIMIT = 2000;

/** Item-scope department queue, one page of SOs' worth of ECs. */
/**
 * How a queue (or the orders list) can be sorted ("-" = latest first). With
 * none chosen it runs newest Sl. No. first.
 */
export type QueueSort =
  | "sl" | "-sl" | "readiness" | "-readiness" | "packing" | "-packing" | "so_date" | "-so_date" | "ecs" | "-ecs" | "rep" | "-rep"
  | "asm_plan" | "-asm_plan" | "ec_date" | "-ec_date" | "so_no" | "-so_no"
  // Any of SORTABLE_DATE_COLUMNS or the ones below (see DATE_SORT_SQL).
  | `${string}_date` | `-${string}_date` | "qc_submitted" | "-qc_submitted"
  | "dispatch_target_date" | "-dispatch_target_date" | "ld_date" | "-ld_date" | "so_handover_date" | "-so_handover_date"
  | "in_hand" | "-in_hand";

const QUEUE_SORTS: QueueSort[] = [
  "sl", "-sl", "readiness", "-readiness", "packing", "-packing", "so_date", "-so_date", "ecs", "-ecs", "rep", "-rep",
  "asm_plan", "-asm_plan", "ec_date", "-ec_date", "so_no", "-so_no",
  "dispatch_target_date", "-dispatch_target_date", "ld_date", "-ld_date", "so_handover_date", "-so_handover_date",
  "in_hand", "-in_hand",
];

/**
 * Each date a queue sorts by, as one date per SO over `o`: the SO's own; for
 * an EC's, the SO's earliest; a bought-out item's, the same across its ECs.
 */
const DATE_SORT_SQL = new Map<string, string>([
  ...ORDER_SECTIONS.flatMap((s) =>
    s.fields
      .filter((f) => f.type === "date")
      .map((f): [string, string] => [
        f.column,
        s.table === "orders"
          ? `o.${f.column}`
          : s.table === "order_items"
            ? `(SELECT min(s.${f.column}) FROM order_items s WHERE s.order_id = o.id)`
            : s.scope === "so"
              ? `(SELECT d.${f.column} FROM ${s.table} d WHERE d.order_id = o.id)`
              : `(SELECT min(d.${f.column}) FROM order_items s JOIN ${s.table} d ON d.item_id = s.id WHERE s.order_id = o.id)`,
      ])
  ),
  ["drg_readiness_date", "o.drg_readiness_date"],
  // A pump SO's alignment (its lots needing one): the next planned day (the
  // last planned once all are aligned), and the last day one was aligned.
  [
    "align_plan_date",
    `(SELECT COALESCE(min(al.alignment_plan_date) FILTER (WHERE al.alignment_date IS NULL), max(al.alignment_plan_date))
        FROM order_items s JOIN order_ready_lots al ON al.item_id = s.id
       WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB') AND al.final_alignment = 'Yes')`,
  ],
  [
    "align_done_date",
    `(SELECT max(al.alignment_date) FROM order_items s JOIN order_ready_lots al ON al.item_id = s.id
       WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB') AND al.final_alignment = 'Yes')`,
  ],
  // Central Visibility's To Be Dispatch Date (Dispatch Plan): the SO's earliest lot still to go.
  ["final_dispatch_target_date", soToBeDispatchSql("o")],
  ["qc_submitted", "(SELECT max(ql.submitted_date) FROM order_items s JOIN order_qc_doc_links ql ON ql.item_id = s.id WHERE s.order_id = o.id)"],
  ...["ril_po_date", "vendor_so_date", "expected_receipt_date", "receipt_date"].map((c): [string, string] => [
    c,
    `(SELECT min(bi.${c}) FROM order_items s JOIN order_boi_items bi ON bi.item_id = s.id WHERE s.order_id = o.id)`,
  ]),
]);

/**
 * SO No.s in number order rather than as text: by the year, the series and
 * the running number they hold (SO26/1/943 before SO26/1/1486); one with no
 * number last either way, the text breaking ties.
 */
export function soNoOrderBy(dir: "ASC" | "DESC", o = "o"): string {
  const n = (re: string) => `NULLIF(substring(${o}.so_no from '${re}'), '')::numeric ${dir} NULLS LAST`;
  return `${n("^\\D*(\\d+)")}, ${n("^\\D*\\d+\\D+(\\d+)")}, ${n("(\\d+)\\D*$")}, ${o}.so_no ${dir} NULLS LAST, ${o}.sl_no DESC`;
}

export function parseQueueSort(value: string | undefined): QueueSort | null {
  return QUEUE_SORTS.includes(value as QueueSort) || DATE_SORT_SQL.has((value ?? "").replace(/^-/, ""))
    ? (value as QueueSort)
    : null;
}

/** A queue sort as SQL over `o`; undated SOs last, newest Sl. No. breaking ties. */
function queueOrderBy(sort: QueueSort | null | undefined): string | undefined {
  if (!sort) return undefined;
  if (sort === "sl") return "o.sl_no ASC";
  if (sort === "-sl") return "o.sl_no DESC";
  const dir = sort.startsWith("-") ? "DESC" : "ASC";
  // How many ECs the SO has (the Orders list).
  if (sort.replace("-", "") === "ecs") {
    return `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id) ${dir}, o.sl_no DESC`;
  }
  // The Rep, A to Z (the Orders list): no Rep last.
  if (sort.replace("-", "") === "rep") {
    return `lower(NULLIF(btrim(o.reps), '')) ${dir} NULLS LAST, o.sl_no DESC`;
  }
  // Assembly & Packing's planned packing date: the SO's earliest among its lots.
  if (sort.replace("-", "") === "packing") {
    return `(SELECT min(prl.packing_plan_date) FROM order_items s
               JOIN order_ready_lots prl ON prl.item_id = s.id WHERE s.order_id = o.id) ${dir} NULLS LAST, o.sl_no DESC`;
  }
  // Assembly & Packing's planned assembly date: the SO's earliest among its pump lots.
  if (sort.replace("-", "") === "asm_plan") {
    return `(SELECT min(pla.plan_date) FROM order_items s
               JOIN order_lot_assembly pla ON pla.item_id = s.id WHERE s.order_id = o.id) ${dir} NULLS LAST, o.sl_no DESC`;
  }
  // Order in Hand (the Orders list and Dispatch): gross value less what is
  // invoiced, as orderInHand reads it; a Challan (replacement) or no gross last.
  if (sort.replace("-", "") === "in_hand") {
    return `(CASE WHEN COALESCE(o.bill_type, '') = 'Challan' OR o.taxable_value IS NULL THEN NULL
                  ELSE o.taxable_value - COALESCE((SELECT sum(COALESCE(iv.invoice_value, iv.challan_value))
                                                     FROM order_invoices iv WHERE iv.order_id = o.id), 0) END) ${dir} NULLS LAST, o.sl_no DESC`;
  }
  // The SO No., in number order (SO25/1/90 before SO25/1/1890; year, series, then number).
  if (sort.replace("-", "") === "so_no") return soNoOrderBy(dir);
  // The EC date: the SO's earliest EC.
  if (sort.replace("-", "") === "ec_date") {
    return `(SELECT min(s.ec_date) FROM order_items s WHERE s.order_id = o.id) ${dir} NULLS LAST, o.sl_no DESC`;
  }
  const bare = sort.replace("-", "");
  const key =
    bare === "readiness"
      ? `(SELECT max(rpl.planning_readiness_date) FROM order_items s
           JOIN order_planning rpl ON rpl.item_id = s.id WHERE s.order_id = o.id)`
      : DATE_SORT_SQL.get(bare) ?? "o.so_date";
  return `${key} ${dir} NULLS LAST, o.sl_no DESC`;
}

/**
 * Which SOs an EC department queue lists, beyond its own rule: those with
 * ECs (Assembly: a Spare once ready; Quality: every SO that needs it,
 * assembled or not).
 */
export function sectionItemsSql(dept: string | null | undefined): string {
  return dept === "assembly"
    ? `EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id AND ${SPARE_READY_FOR_ASSEMBLY("s")})`
    : `EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id)`;
}

export async function listItemsForSectionPage(
  table: OrderTable,
  contextColumns: ContextColumn[],
  opts: {
    page: number;
    search: string;
    focusOrderId?: string | null;
    filter?: OrderListFilter;
    /** Planning / Assembly: by the readiness date (the SO's latest), soonest or latest first. */
    sort?: QueueSort | null;
    /** Every matching SO, not one page — the queue's PDF report. */
    all?: boolean;
    /** A department's own condition on the SO (alias o), e.g. Drawing's status filters. */
    extraRestrict?: string;
    /** Summary cards, counted over the queue before its own status filters (kpiRestrict). */
    kpis?: KpiCardDef[];
    kpiRestrict?: string;
    /** Search SO No. and EC No. only, not the client (a department that never sees it). */
    noClientSearch?: boolean;
    /** In place of the department's own queue (Quality's page, Quality No). */
    queueSql?: string;
  }
): Promise<PageResult<Row> & { kpis?: KpiCard[] }> {
  // A department does not see an order it has nothing to do with (QC when
  // the SO says QC is not needed). One rule, in lib/dept-view.
  const dept = deptForTable(table);
  const queue = opts.queueSql ?? (dept ? deptQueueSql(dept, "o", !!opts.filter?.testOnly) : "TRUE");
  const restrict = `${queue} AND (${opts.extraRestrict ?? "TRUE"})`;
  const items = sectionItemsSql(dept);

  const { ids, total, page, kpis } = await pageOfOrderIds({
    kpis: opts.kpis
      ? {
          restrict: `${queue} AND (${opts.kpiRestrict ?? "TRUE"}) AND ${items}`,
          cards: opts.kpis,
        }
      : undefined,
    page: opts.page,
    search: opts.search,
    focusOrderId: opts.focusOrderId ?? null,
    restrict: `${restrict} AND ${items}`,
    searchable: opts.noClientSearch ? soAndEcSearchNoClient : soAndEcSearch,
    filter: opts.filter,
    orderBy: queueOrderBy(opts.sort),
    all: opts.all,
  });

  const rows = ids.length === 0 ? [] : await listItemsForSection(table, contextColumns, ids);
  // Keep the page's SO order (the rows come back by Sl. No.); an SO's ECs
  // stay in their own order.
  {
    const at = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (at.get(String(a.order_id)) ?? 0) - (at.get(String(b.order_id)) ?? 0));
  }

  return { ...pageResult(rows, total, page), kpis };
}

/** SO-scope department queue (Accounts), one page of SOs. */
export async function listOrdersForSectionPage(
  table: OrderTable,
  contextColumns: ContextColumn[],
  opts: {
    page: number;
    search: string;
    focusOrderId?: string | null;
    filter?: OrderListFilter;
    sort?: QueueSort | null;
    kpis?: KpiCardDef[];
  }
): Promise<PageResult<Row> & { kpis?: KpiCard[] }> {
  const { ids, total, page, kpis } = await pageOfOrderIds({
    kpis: opts.kpis
      ? { restrict: deptForTable(table) ? deptQueueSql(deptForTable(table)!, "o", !!opts.filter?.testOnly) : "TRUE", cards: opts.kpis }
      : undefined,
    page: opts.page,
    search: opts.search,
    focusOrderId: opts.focusOrderId ?? null,
    orderBy: queueOrderBy(opts.sort),
    // The department's own queue, for the count as well as the rows.
    restrict: deptForTable(table)
      ? deptQueueSql(deptForTable(table)!, "o", !!opts.filter?.testOnly)
      : "TRUE",
    searchable: soAndEcSearch,
    filter: opts.filter,
  });

  const rows = ids.length === 0 ? [] : await listOrdersForSection(table, contextColumns, ids);
  {
    const at = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (at.get(String(a.id)) ?? 0) - (at.get(String(b.id)) ?? 0));
  }

  return { ...pageResult(rows, total, page), kpis };
}

/** Purchase queue (BOI = Yes), one page of SOs' worth of ECs. */
export async function listItemsForPurchasePage(opts: {
  page: number;
  search: string;
  focusOrderId?: string | null;
  filter?: OrderListFilter;
  sort?: QueueSort | null;
  kpis?: KpiCardDef[];
  /** Purchase's own filters (lib/purchase-filter), as SQL over o — the list. */
  extraRestrict?: string;
  /** …and what of them the cards count over too (the vendor). */
  kpiRestrict?: string;
  /** Every matching SO, not one page — the BOI report. */
  all?: boolean;
  /** Search SO No. and EC No. only, not the client (a department that never sees it). */
  noClientSearch?: boolean;
}): Promise<PageResult<PurchaseQueueRow> & { kpis?: KpiCard[] }> {
  const { ids, total, page, kpis } = await pageOfOrderIds({
    kpis: opts.kpis
      ? {
          restrict: `${deptQueueSql("purchase", "o", !!opts.filter?.testOnly)} AND EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id) AND (${opts.kpiRestrict ?? "TRUE"})`,
          cards: opts.kpis,
        }
      : undefined,
    page: opts.page,
    search: opts.search,
    focusOrderId: opts.focusOrderId ?? null,
    orderBy: queueOrderBy(opts.sort),
    restrict: `${deptQueueSql("purchase", "o", !!opts.filter?.testOnly)} AND EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = o.id) AND (${opts.extraRestrict ?? "TRUE"})`,
    searchable: opts.noClientSearch ? soAndEcSearchNoClient : soAndEcSearch,
    filter: opts.filter,
    all: opts.all,
  });

  const rows = ids.length === 0 ? [] : await listItemsForPurchase(ids);
  {
    const at = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (at.get(String(a.order_id)) ?? 0) - (at.get(String(b.order_id)) ?? 0));
  }

  return { ...pageResult(rows, total, page), kpis };
}

/** A vendor on Purchase's list, and the bought-out items it supplies. */
export type BoiVendor = { id: string; name: string; items: string[]; vendor_code: string | null };

/** Purchase's vendor list, by name. */
export async function listVendorList(): Promise<BoiVendor[]> {
  const r = await query<BoiVendor>(`SELECT id, name, items, vendor_code FROM boi_vendors ORDER BY lower(name)`);
  return r.rows;
}

/**
 * Every vendor name for Purchase's Vendor filter: the list, and any other
 * name an item was already ordered from.
 */
export async function listBoiVendors(): Promise<string[]> {
  const r = await query<{ v: string }>(
    `SELECT TRIM(name) AS v FROM boi_vendors
     UNION
     SELECT TRIM(vendor_name) FROM order_boi_items
      WHERE vendor_order = 'Yes' AND TRIM(COALESCE(vendor_name, '')) <> ''
     ORDER BY 1`
  );
  return r.rows.map((x) => x.v);
}

/** Billing and Dispatch queue: one page of SOs, filtered in SQL. */
/** Dispatch's queue: open, released SOs (not Only Billing) with a numbered packing slip — nothing to send before. */
export function dispatchQueueSql(withTest = false): string {
  return `${orderOpenSql("o")} AND ${releasedSql("o", withTest)} AND NOT ${onlyBillingSql("o")} AND EXISTS (SELECT 1 FROM order_packing_slips ps
                                         WHERE ps.order_id = o.id AND ps.kind = 'actual'
                                           AND NULLIF(btrim(ps.packing_slip_no), '') IS NOT NULL)`;
}

export async function listOrdersForBillingPage(opts: {
  page: number;
  search: string;
  focusOrderId?: string | null;
  filter?: OrderListFilter;
  /** Dispatch: only SOs with a filled-in packing slip (a number) — there is nothing to send before. */
  onlyPacked?: boolean;
  sort?: QueueSort | null;
  /** Every matching SO rather than one page — for a printed report. */
  all?: boolean;
  kpis?: KpiCardDef[];
  /** A further condition on the SO (alias o): the department's own filters. */
  extraRestrict?: string;
  /** Dispatch: the cumulative Order in Hand, over every matching SO. */
  inHand?: boolean;
}): Promise<PageResult<BillingQueueRow> & { kpis?: KpiCard[]; inHand?: number }> {
  const extra = opts.extraRestrict ? ` AND (${opts.extraRestrict})` : "";
  const withTest = !!opts.filter?.testOnly;
  const restrict = (opts.onlyPacked ? dispatchQueueSql(withTest) : deptQueueSql("billing", "o", withTest)) + extra;
  const { ids, total, page, kpis, inHand } = await pageOfOrderIds({
    kpis: opts.kpis ? { restrict, cards: opts.kpis } : undefined,
    inHand: opts.inHand,
    page: opts.page,
    search: opts.search,
    focusOrderId: opts.focusOrderId ?? null,
    orderBy: queueOrderBy(opts.sort),
    // A cancelled or diverted order is no longer Billing's or Dispatch's work.
    restrict,
    searchable: (term) =>
      `(o.so_no ILIKE ${term} OR o.client_name ILIKE ${term} OR o.sl_no::text ILIKE ${term})`,
    filter: opts.filter,
    all: opts.all,
  });

  const rows = ids.length === 0 ? [] : await listOrdersForBilling(ids);
  {
    const at = new Map(ids.map((id, i) => [id, i]));
    rows.sort((a, b) => (at.get(String(a.id)) ?? 0) - (at.get(String(b.id)) ?? 0));
  }

  return { ...pageResult(rows, total, page), kpis, inHand };
}

// ---------------------------------------------------------------------------
// Per-SO department status (the "Departments" popup on the order list)
// ---------------------------------------------------------------------------

export type DeptCell = { state: "done" | "pending" | "na"; label: string };

export type EcDeptStatus = {
  id: string;
  ec_no: string | null;
  item_type: string | null;
  drawing: DeptCell;
  purchase: DeptCell;
  quality: DeptCell;
  planning: DeptCell;
  assembly: DeptCell;
};

/**
 * The date each department is working to. These live on the SO — one target
 * applies across every EC of the order — so the popup prints them once per
 * department rather than repeating the same date down every EC row. Planning
 * has no target of its own; it works to Purchase's and Dispatch's.
 */
export type DeptTargets = {
  drawing: string | null;
  purchase: string | null;
  quality: string | null;
  assembly: string | null;
  dispatch: string | null;
  // Set only when the dispatch date has been revised; it supersedes the above.
  dispatchRevised: string | null;
  /** Drawing's own readiness date: once set, Drawing is due by it rather than its target. */
  drawingReadiness?: string | null;
};

export type SoDeptStatus = {
  billing: DeptCell;
  accounts: DeptCell;
  dispatch: DeptCell;
  targets: DeptTargets;
  ecs: EcDeptStatus[];
};

const NA: DeptCell = { state: "na", label: "N/A" };
const done = (label: string): DeptCell => ({ state: "done", label });
const pending = (label = "Pending"): DeptCell => ({ state: "pending", label });

/** Full department status for one SO — SO-scope depts plus a per-EC matrix. */
export async function getOrderDeptStatus(
  orderId: string
): Promise<SoDeptStatus | null> {
  if (!UUID_RE.test(orderId)) return null;
  return (await listOrderDeptStatuses([orderId])).get(orderId) ?? null;
}

/**
 * The same for many SOs at once — a page of the Orders list — in two reads
 * rather than two per SO.
 */
export async function listOrderDeptStatuses(orderIds: string[]): Promise<Map<string, SoDeptStatus>> {
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  const out = new Map<string, SoDeptStatus>();
  if (ids.length === 0) return out;

  const so = await query<{
    order_id: string;
    held: boolean;
    dispatch_status: string | null;
    bill_type: string | null;
    after_receipt_only: boolean;
    has_pi: boolean;
    billing_state: string;
    payment_status: string | null;
    drg_target_date: string | null;
  /** Drawing's own readiness date; it is what Drawing is due by when set. */
  drg_readiness_date?: string | null;
    purchase_target_date: string | null;
    qc_doc_target_date: string | null;
    dispatch_team_target_date: string | null;
    dispatch_target_date: string | null;
    dispatch_target_revised_date: string | null;
  }>(
    `SELECT o.id AS order_id, ${CV_HOLD_SQL} AS held, ${DISPATCH_STATUS} AS dispatch_status, o.bill_type,
            ${AFTER_RECEIPT_ONLY} AS after_receipt_only,
            ${BILLING_RAISED} AS has_pi,
            ${BILLING_STATE} AS billing_state,
            a.payment_status,
            to_char(o.drg_target_date, 'YYYY-MM-DD') AS drg_target_date,
            to_char(o.drg_readiness_date, 'YYYY-MM-DD') AS drg_readiness_date,
            to_char(o.purchase_target_date, 'YYYY-MM-DD') AS purchase_target_date,
            to_char(o.qc_doc_target_date, 'YYYY-MM-DD') AS qc_doc_target_date,
            to_char(o.dispatch_team_target_date, 'YYYY-MM-DD') AS dispatch_team_target_date,
            to_char(o.dispatch_target_date, 'YYYY-MM-DD') AS dispatch_target_date,
            to_char(o.dispatch_target_revised_date, 'YYYY-MM-DD') AS dispatch_target_revised_date
       FROM orders o
       LEFT JOIN order_billing b  ON b.order_id  = o.id
       LEFT JOIN order_accounts a ON a.order_id = o.id
      WHERE o.id = ANY($1::uuid[])`,
    [ids]
  );

  const ecRows = await query<{
    order_id: string;
    id: string;
    ec_no: string | null;
    item_type: string | null;
    boi: string | null;
    spare: boolean;
    drg: string | null;
    purchase: string;
    qc_required: string | null;
    qc_submitted: boolean;
    planning: string | null;
    packed: boolean;
    assembly_state: string | null;
    packing_date: string | null;
    gad: string;
    drg_done: boolean;
    qc: string;
    pump_asm: string;
  }>(
    `SELECT it.order_id, it.id, it.ec_no, it.item_type, o.boi,
            (${spareEcSql("it", "o")}) AS spare,
            (SELECT CASE
                      WHEN bool_or(lower(coalesce(rv.approved,'')) = 'yes')
                        THEN 'Approved'
                      WHEN bool_or(lower(coalesce(rv.issued_to_client,'')) = 'yes')
                        THEN 'Issued to Client'
                      WHEN bool_or(lower(coalesce(rv.issued_to_operations,'')) = 'yes')
                        THEN 'Issued to Operations'
                      ELSE NULL END
               FROM order_drawing_revisions rv WHERE rv.item_id = it.id AND rv.doc_type = 'GAD') AS drg,
            -- What each department's own page reads: Drawing the GAD's status and
            -- whether the EC's drawings are all done; Quality its documents;
            -- Assembly & Packing (a pump) the SO's assembly, then its packing.
            ${ecGadStatusSql("it")} AS gad,
            ${ecDrawingDoneSql("it", "o")} AS drg_done,
            ${ecQcStatusSql("it", "o")} AS qc,
            (CASE WHEN ${soStageStatusSql("packing", "o")} <> 'Packing pending' THEN ${soStageStatusSql("packing", "o")}
                  ELSE ${soStageStatusSql("assembly", "o")} END) AS pump_asm,
            (CASE
               WHEN COALESCE(o.boi, '') <> 'Yes' THEN 'na'
               WHEN EXISTS (SELECT 1 FROM order_boi_items bi WHERE bi.item_id = it.id AND NOT ${boiReceivedSql("bi")}) THEN 'pending'
               ELSE 'done' END) AS purchase,
            o.qc_required,
            (qc.qc_doc_actual_date IS NOT NULL) AS qc_submitted,
            -- A pump EC reads its SO's planning status (its lots), as the
            -- Planning page and the cards do; a Spare EC its own.
            (CASE WHEN ${spareEcSql("it", "o")}
                  THEN COALESCE(NULLIF(pl.actual_pump_status, ''),
                                NULLIF(pl.actual_spare_status, ''),
                                NULLIF(pl.planning_status, ''))
                  ELSE ${SO_PLANNING_STATUS} END) AS planning,
            (ad.actual_packing_date IS NOT NULL) AS packed,
            ${ASSEMBLY_STATE_SQL("it")} AS assembly_state,
            to_char(ad.actual_packing_date, 'YYYY-MM-DD') AS packing_date
       FROM order_items it
       JOIN orders o ON o.id = it.order_id
       LEFT JOIN order_qc qc                ON qc.item_id = it.id
       LEFT JOIN order_planning pl          ON pl.item_id = it.id
       LEFT JOIN order_assembly_dispatch ad ON ad.item_id = it.id
      WHERE it.order_id = ANY($1::uuid[])
      ORDER BY it.seq ASC`,
    [ids]
  );

  const ecsByOrder = new Map<string, EcDeptStatus[]>();
  for (const r of ecRows.rows) {
    const list = ecsByOrder.get(r.order_id) ?? [];
    ecsByOrder.set(r.order_id, list);
    list.push({
      id: r.id,
      ec_no: r.ec_no,
      item_type: r.item_type,
      // Drawing: done once the EC's drawings are (GAD issued to planning, and
      // its curve and parts where asked); else the GAD's status.
      drawing: r.spare
        ? NA
        : r.drg_done
          ? done("Closed")
          : pending(r.gad === "Issued to planning" ? "Curve / parts pending" : r.gad || "Pending"),
      // Purchase: Closed once every bought-out item is in hand, as its page says.
      purchase: r.purchase === "na" ? NA : r.purchase === "done" ? done("Closed") : pending("Open"),
      // Quality: its documents, as its page reads them.
      quality:
        String(r.qc_required ?? "") !== "Yes"
          ? NA
          : r.qc === QC_FULLY_SUBMITTED
            ? done(QC_FULLY_SUBMITTED)
            : pending(r.qc || "Pending"),
      // A Spare starts at Date awaited, not "Pending".
      // A pump SO is done with Planning once Fully ready; until then its
      // status shows, still to go.
      planning: r.spare
        ? r.planning ? done(r.planning) : pending(SPARE_PLANNING_START)
        : r.planning === "Fully ready" ? done(r.planning) : pending(r.planning ?? "Date awaited"),
      // A Spare reaches Assembly & Packing with its first readiness lot; until
      // then it has no status there at all.
      // A pump: its SO's assembly, then packing, as Assembly & Packing's page.
      assembly: !r.spare
        ? r.pump_asm === "Fully packed"
          ? done(r.pump_asm)
          : pending(r.pump_asm || "Assembly pending")
        : r.packed
        ? done(r.assembly_state || "Fully packed")
        : r.spare && (!r.assembly_state || r.assembly_state === "Pending")
          ? { state: "na", label: "—" }
          : pending(r.assembly_state && r.assembly_state !== "In Progress" ? r.assembly_state : "Pending"),
    });
  }

  for (const head of so.rows) {
    const ecs = ecsByOrder.get(head.order_id) ?? [];
    const isChallan = String(head.bill_type ?? "") === "Challan";

    // PIs and payments are recorded on every order, whatever its terms.
    const paidAfterReceipt = false;
    // Central Visibility's hold is a badge on the SO: every department's cell stays its real status.
    out.set(head.order_id, {
      billing:
        paidAfterReceipt || head.billing_state === "N/A"
          ? NA
          : head.billing_state === "Fully raised" || head.billing_state === "Challan filed"
            ? done(head.billing_state)
            : pending(head.billing_state === "Partially raised" || head.billing_state === READINESS_AWAITED ? head.billing_state : undefined),
      // Accounts is skipped for Challan orders (no A/R), matching the workspace.
      accounts: isChallan || paidAfterReceipt
        ? NA
        : head.payment_status
          ? done(head.payment_status)
          : head.after_receipt_only
            ? done("After Receipt")
            : pending(),
      dispatch:
        // Held by Dispatch: still to go.
        head.dispatch_status === "Hold"
          ? pending("Hold")
          : head.dispatch_status && head.dispatch_status.toLowerCase() !== "pending"
          ? done(head.dispatch_status)
          : pending(),
      targets: {
        drawing: head.drg_target_date,
        purchase: head.purchase_target_date,
        quality: head.qc_doc_target_date,
        assembly: head.dispatch_team_target_date,
        dispatch: head.dispatch_target_date,
        dispatchRevised: head.dispatch_target_revised_date,
        drawingReadiness: head.drg_readiness_date ?? null,
      },
      ecs,
    });
  }
  return out;
}

/**
 * A notification deep link carries an item_id for per-EC events and an
 * order_id otherwise. Both arrive in the same `edit` parameter, so resolve
 * whichever it is to the owning SO — that's what the queues page on.
 */
/**
 * Why each SO's Drawing expected readiness date was last revised: the latest
 * entry's reason, when it has one (the first date needs none).
 */
export async function drawingReadinessReasons(orderIds: string[]): Promise<Record<string, string>> {
  if (!orderIds.length) return {};
  const r = await query<{ order_id: string; reason: string | null }>(
    `SELECT DISTINCT ON (order_id) order_id::text, reason
       FROM order_drawing_readiness_history
      WHERE order_id = ANY($1::uuid[])
      ORDER BY order_id, created_at DESC`,
    [orderIds]
  );
  return Object.fromEntries(r.rows.filter((x) => (x.reason ?? "").trim()).map((x) => [x.order_id, String(x.reason).trim()]));
}

export async function resolveFocusOrderId(
  id: string | undefined | null
): Promise<string | null> {
  if (!id || !UUID_RE.test(id)) return null;
  const direct = await query<{ id: string }>(
    `SELECT id FROM orders WHERE id = $1`,
    [id]
  );
  if (direct.rows[0]) return direct.rows[0].id;
  const viaItem = await query<{ order_id: string }>(
    `SELECT order_id FROM order_items WHERE id = $1`,
    [id]
  );
  return viaItem.rows[0]?.order_id ?? null;
}

// ---------------------------------------------------------------------------
// Target date history
// ---------------------------------------------------------------------------

/**
 * Undo the most recent value of one target: drop it and fall back to whatever
 * came before, or clear the target when that was its only entry.
 *
 * Only the latest is removable. Deleting from the middle would leave a history
 * that never happened — and the seq numbering, which the unique index relies
 * on, would have a hole in it.
 */
export async function deleteLatestTargetRevision(
  orderId: string,
  target: TargetDate
): Promise<{ removed: string | null; now: string | null }> {
  return withTransaction(async (client) => {
    const latest = await client.query<{ id: string; d: string }>(
      `SELECT id, to_char(target_date, 'YYYY-MM-DD') AS d
         FROM order_target_revisions
        WHERE order_id = $1 AND target_key = $2
        ORDER BY seq DESC
        LIMIT 1
        FOR UPDATE`,
      [orderId, target.key]
    );
    const row = latest.rows[0];
    if (!row) return { removed: null, now: null };

    await client.query(`DELETE FROM order_target_revisions WHERE id = $1`, [
      row.id,
    ]);
    await syncTargetColumns(client, orderId, target);

    const remaining = await client.query<{ d: string }>(
      `SELECT to_char(target_date, 'YYYY-MM-DD') AS d
         FROM order_target_revisions
        WHERE order_id = $1 AND target_key = $2
        ORDER BY seq DESC
        LIMIT 1`,
      [orderId, target.key]
    );
    return { removed: row.d, now: remaining.rows[0]?.d ?? null };
  });
}

/** Every value each of the SO's targets has held, oldest first. */
export async function listTargetRevisions(
  orderId: string
): Promise<TargetRevision[]> {
  if (!UUID_RE.test(orderId)) return [];
  const result = await query<TargetRevision>(
    `SELECT r.id, r.target_key, r.seq::int AS seq,
            to_char(r.target_date, 'YYYY-MM-DD') AS target_date,
            r.reason, u.email AS changed_by_email, r.changed_by_role,
            to_char(r.created_at AT TIME ZONE 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
       FROM order_target_revisions r
       LEFT JOIN users u ON u.id = r.changed_by
      WHERE r.order_id = $1
      ORDER BY r.target_key, r.seq`,
    [orderId]
  );
  return result.rows;
}

/**
 * Point the `orders` columns at what the history now says.
 *
 * Both the add and the delete path go through here, so the denormalised
 * current value can never disagree with the revisions behind it. Dispatch is
 * the one target with two columns: the original stays put and the latest
 * revision lands in the "revised" column, which is the pair every existing
 * reader COALESCEs. Column names come from TARGET_DATES, never from input.
 */
async function syncTargetColumns(
  client: PoolClient,
  orderId: string,
  target: TargetDate
): Promise<void> {
  const rows = await client.query<{ d: string }>(
    `SELECT to_char(target_date, 'YYYY-MM-DD') AS d
       FROM order_target_revisions
      WHERE order_id = $1 AND target_key = $2
      ORDER BY seq`,
    [orderId, target.key]
  );
  const dates = rows.rows.map((r) => r.d);

  if (target.revisedColumn) {
    await client.query(
      `UPDATE orders SET ${target.column} = $2, ${target.revisedColumn} = $3
        WHERE id = $1`,
      [orderId, dates[0] ?? null, dates.length > 1 ? dates[dates.length - 1] : null]
    );
    return;
  }
  await client.query(`UPDATE orders SET ${target.column} = $2 WHERE id = $1`, [
    orderId,
    dates[dates.length - 1] ?? null,
  ]);
}

/** A dispatch started: its invoice or challan side has something filled in. (Declared, so SQL built earlier in the file may use it.) */
function INVOICE_STARTED(i: string): string {
  return `(${i}.invoice_no IS NOT NULL OR ${i}.challan_no IS NOT NULL
      OR ${i}.invoice_date IS NOT NULL OR ${i}.challan_date IS NOT NULL
      OR ${i}.invoice_value IS NOT NULL OR ${i}.challan_value IS NOT NULL)`;
}

/**
 * A dispatch gone out: its invoice (or challan) filled and its Dispatch step
 * too — how it went (Delivery Mode). An invoice alone does not make the SO
 * Lot or Fully dispatched.
 */
function DISPATCHED(i: string): string {
  return `(${INVOICE_STARTED(i)} AND NULLIF(btrim(${i}.delivery_mode), '') IS NOT NULL)`;
}
/** The same, for the Dispatch Plan: a lot on a dispatch gone out leaves it. */
export const invoiceDispatchedSql = DISPATCHED;

/**
 * An SO's lots with their To Be Dispatch Date, a row a lot (a FROM item):
 * n, the lot's number (its ECs' n-th lot rows by seq — a pump EC's with a
 * quantity, a spare EC's); d, Central Visibility's date for it (set lot by
 * lot; null until set); gone, on a dispatch gone out (a numbered packing slip
 * naming it, its invoice filled and its Delivery Mode), as the Dispatch Plan
 * reads it. An SO without lots has no rows, and no date: the SO-wide date
 * from before (orders.final_dispatch_target_date) is not read (migration 0073).
 */
export function soLotsTbdSql(o: string): string {
  return `(SELECT x.n, min(x.own) AS d,
         EXISTS (SELECT 1 FROM order_packing_slips tps
                   JOIN order_invoice_slips tis ON tis.packing_slip_id = tps.id
                   JOIN order_invoices tiv ON tiv.id = tis.invoice_id
                  WHERE tps.order_id = ${o}.id AND tps.kind = 'actual' AND NULLIF(btrim(tps.packing_slip_no), '') IS NOT NULL
                    AND x.n = ANY(tps.lot_nos) AND ${DISPATCHED("tiv")}) AS gone
       FROM (SELECT trl.final_dispatch_target_date AS own, trl.qty, tit.item_type,
                    (row_number() OVER (PARTITION BY trl.item_id ORDER BY trl.seq))::int AS n
               FROM order_ready_lots trl JOIN order_items tit ON tit.id = trl.item_id
              WHERE tit.order_id = ${o}.id) x
      WHERE (x.item_type IN ('Pump', 'ROLB') AND COALESCE(x.qty, 0) > 0) OR x.item_type = 'Spare'
      GROUP BY x.n)`;
}

/** The SO's lots and their To Be Dispatch Dates, as JSON [{ n, d, gone }] (null: no lots) — the departments' column. */
export function lotTbdJsonSql(o: string): string {
  return `(SELECT jsonb_agg(jsonb_build_object('n', t.n, 'd', to_char(t.d, 'YYYY-MM-DD'), 'gone', t.gone) ORDER BY t.n)
       FROM ${soLotsTbdSql(o)} t)`;
}

/** The SO's To Be Dispatch Date to sort by: its earliest lot still to go. */
export function soToBeDispatchSql(o: string): string {
  return `(SELECT min(t.d) FROM ${soLotsTbdSql(o)} t WHERE NOT t.gone)`;
}

/** A To Be Dispatch Date range: any of the SO's lots dated in it. */
function tbdRangeSql(o: string, range: (column: string) => string): string {
  return `EXISTS (SELECT 1 FROM ${soLotsTbdSql(o)} t WHERE ${range("t.d")})`;
}

/** A dispatch's Invoice step is done: Invoice No. and Date (Challan No. and Date on a Challan order). */
const INVOICE_STEP_DONE = (i: string, o: string) => `(CASE WHEN btrim(COALESCE(${o}.bill_type, '')) = 'Challan'
      THEN NULLIF(btrim(${i}.challan_no), '') IS NOT NULL AND ${i}.challan_date IS NOT NULL
      ELSE NULLIF(btrim(${i}.invoice_no), '') IS NOT NULL AND ${i}.invoice_date IS NOT NULL END)`;

/**
 * The SO's stage in Invoice → Dispatch → Docket & LR (DISPATCH_STAGES): its
 * least advanced numbered slip or dispatch, the same steps as the pop-up.
 */
export const dispatchStageSql = (o: string) => `(CASE
    WHEN EXISTS (SELECT 1 FROM order_packing_slips sp
                  WHERE sp.order_id = ${o}.id AND sp.kind = 'actual'
                    AND NULLIF(btrim(sp.packing_slip_no), '') IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM order_invoice_slips sl
                                      JOIN order_invoices sv ON sv.id = sl.invoice_id
                                     WHERE sl.packing_slip_id = sp.id AND ${INVOICE_STEP_DONE("sv", o)}))
      THEN 'Invoice pending'
    WHEN EXISTS (SELECT 1 FROM order_invoices sv WHERE sv.order_id = ${o}.id
                    AND ${INVOICE_STEP_DONE("sv", o)} AND NULLIF(btrim(sv.delivery_mode), '') IS NULL)
      THEN 'Transporter pending'
    WHEN EXISTS (SELECT 1 FROM order_invoices sv WHERE sv.order_id = ${o}.id
                    AND ${INVOICE_STEP_DONE("sv", o)} AND NULLIF(btrim(sv.docket_no), '') IS NULL)
      THEN 'Docket & LR pending'
    ELSE 'Docket & LR done' END)`;

/**
 * A packed readiness lot of the SO not yet on a slip that has gone out: no
 * sent slip names its lot number (its position among its EC's lots). A lot
 * is packed once — partial packing is a lot of its own — so the lot number
 * alone says whether it went.
 */
export const UNSENT_PACKED_LOT_SQL = (o: string) => `SELECT 1 FROM order_ready_lots ul
      JOIN order_items ui ON ui.id = ul.item_id
     WHERE ui.order_id = ${o}.id AND ul.packed_date IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM order_packing_slips us
           JOIN order_invoice_slips usl ON usl.packing_slip_id = us.id
           JOIN order_invoices usi ON usi.id = usl.invoice_id
          WHERE us.order_id = ${o}.id AND us.kind = 'actual'
            AND ${DISPATCHED("usi")}
            AND (SELECT count(*) FROM order_ready_lots u2
                  WHERE u2.item_id = ul.item_id AND u2.seq <= ul.seq) = ANY(us.lot_nos))`;

/** The SO's (alias o) earliest packed date among its packed lots no sent dispatch carries; null when none. */
const UNSENT_PACKED_ON_SQL = (o: string) => `(${UNSENT_PACKED_LOT_SQL(o).replace("SELECT 1 FROM", "SELECT min(ul.packed_date) FROM")})`;

/** A packing slip's (alias ps) packed date: the earliest packed date of the lots it names, else the slip's own date. */
export const SLIP_PACKED_ON_SQL = (ps: string) => `COALESCE((SELECT min(tpl.packed_date)
       FROM order_items tpi JOIN order_ready_lots tpl ON tpl.item_id = tpi.id
      WHERE tpi.order_id = ${ps}.order_id AND tpl.packed_date IS NOT NULL
        AND (SELECT count(*) FROM order_ready_lots tp2 WHERE tp2.item_id = tpl.item_id AND tp2.seq <= tpl.seq) = ANY(${ps}.lot_nos)),
     ${ps}.packing_slip_date)`;

/** A dispatch's (alias iv) packed date: the earliest of its slips' (Dispatch's 24-hour TAT counts from it). */
export const INVOICE_PACKED_ON_SQL = (iv: string) => `(SELECT min(${SLIP_PACKED_ON_SQL("tps")})
       FROM order_invoice_slips ttl JOIN order_packing_slips tps ON tps.id = ttl.packing_slip_id
      WHERE ttl.invoice_id = ${iv}.id)`;

/**
 * A packed readiness lot of the SO that no numbered packing slip names (by
 * its lot number) — packed, but nothing yet for Dispatch to send.
 */
export const PACKED_LOT_WITHOUT_SLIP_SQL = (o: string) => `SELECT 1 FROM order_ready_lots nl
      JOIN order_items ni ON ni.id = nl.item_id
     WHERE ni.order_id = ${o}.id AND nl.packed_date IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM order_packing_slips ns
          WHERE ns.order_id = ${o}.id AND ns.kind = 'actual'
            AND NULLIF(btrim(ns.packing_slip_no), '') IS NOT NULL
            AND (SELECT count(*) FROM order_ready_lots n2
                  WHERE n2.item_id = nl.item_id AND n2.seq <= nl.seq) = ANY(ns.lot_nos))`;

/** The SO's slips that have gone out: linked to a dispatch that has started. */
const SENT_SLIPS_SQL = (o: string) => `SELECT 1 FROM order_invoice_slips l
      JOIN order_invoices si ON si.id = l.invoice_id
     WHERE si.order_id = ${o}.id AND ${DISPATCHED("si")}`;

/**
 * Of the SO's (alias o) pumps, how many have gone out, never more than its
 * pumps: with packing slips, its pump lots on slips a sent dispatch carries
 * (lot n is each EC's nth lot); without, its sent dispatches' quantity.
 */
export function soPumpsDispatchedSql(o: string): string {
  return `LEAST(${soPumpQtySql(o)}, CASE
      WHEN EXISTS (SELECT 1 FROM order_packing_slips ds WHERE ds.order_id = ${o}.id AND ds.kind = 'actual') THEN
        (SELECT COALESCE(sum(x.qty), 0) FROM (
            SELECT dl.qty, row_number() OVER (PARTITION BY dl.item_id ORDER BY dl.seq) AS n
              FROM order_ready_lots dl JOIN order_items di ON di.id = dl.item_id
             WHERE di.order_id = ${o}.id AND di.item_type IN ('Pump', 'ROLB')) x
          WHERE EXISTS (SELECT 1 FROM order_packing_slips ps
                          JOIN order_invoice_slips dsl ON dsl.packing_slip_id = ps.id
                          JOIN order_invoices dsi ON dsi.id = dsl.invoice_id
                         WHERE ps.order_id = ${o}.id AND ps.kind = 'actual' AND ${DISPATCHED("dsi")}
                           AND x.n = ANY(ps.lot_nos)))
      ELSE (SELECT COALESCE(sum(COALESCE(iv.invoice_quantity, iv.challan_quantity, iv.packing_quantity, 0)), 0)
              FROM order_invoices iv WHERE iv.order_id = ${o}.id AND ${DISPATCHED("iv")})
    END)`;
}

/** Every EC of the SO is packed (a Spare's last lot Fully packed sets its date too). */
const SO_FULLY_PACKED_SQL = (o: string) => `(EXISTS (SELECT 1 FROM order_items fi WHERE fi.order_id = ${o}.id)
      AND NOT EXISTS (SELECT 1 FROM order_items fi
                       LEFT JOIN order_assembly_dispatch fa ON fa.item_id = fi.id
                      WHERE fi.order_id = ${o}.id AND fa.actual_packing_date IS NULL))`;

/**
 * Raise a dispatch for some of the SO's packing slips — one invoice / challan
 * card covering all of them. Each slip must be the SO's, an actual one, and
 * not already on a dispatch. Returns the new card's id, or why not.
 */
export async function createDispatchFromSlips(
  orderId: string,
  slipIds: string[]
): Promise<{ id: string } | { error: string }> {
  if (!UUID_RE.test(orderId)) return { error: "Order not found." };
  const ids = [...new Set(slipIds)].filter((s) => UUID_RE.test(s));
  if (ids.length === 0) return { error: "Choose at least one packing slip." };
  const created = await withTransaction(async (c) => {
    const ok = await c.query<{ id: string; packing_slip_no: string | null; quantity: number | null }>(
      `SELECT ps.id, ps.packing_slip_no, ps.quantity FROM order_packing_slips ps
        WHERE ps.id = ANY($2::uuid[]) AND ps.order_id = $1 AND ps.kind = 'actual'
          AND NOT EXISTS (SELECT 1 FROM order_invoice_slips l WHERE l.packing_slip_id = ps.id)
        ORDER BY ps.seq FOR UPDATE`,
      [orderId, ids]
    );
    if (ok.rows.length !== ids.length) return null;
    const qty = ok.rows.reduce((a, r) => a + (Number(r.quantity) || 0), 0);
    const inv = await c.query<{ id: string }>(
      `INSERT INTO order_invoices (order_id, packing_slip_no, packing_quantity)
       VALUES ($1, $2, $3) RETURNING id`,
      [
        orderId,
        ok.rows.map((r) => r.packing_slip_no).filter(Boolean).join(", ") || null,
        ok.rows.some((r) => r.quantity != null) ? qty : null,
      ]
    );
    for (const r of ok.rows) {
      await c.query(`INSERT INTO order_invoice_slips (invoice_id, packing_slip_id) VALUES ($1, $2)`, [
        inv.rows[0].id,
        r.id,
      ]);
    }
    return inv.rows[0].id;
  });
  if (!created) return { error: "A chosen slip is not this SO's, or is already on a dispatch." };
  await recomputeDispatchStatus(orderId);
  return { id: created };
}

/** Restate an SO's dispatch status from one of its ECs. */
async function recomputeDispatchStatusForItem(itemId: string): Promise<void> {
  const r = await query<{ order_id: string }>(`SELECT order_id FROM order_items WHERE id = $1`, [itemId]);
  if (r.rows[0]) await recomputeDispatchStatus(r.rows[0].order_id);
}

/**
 * Record a new value for one target and make it the current one.
 *
 * The history row and the denormalised column on `orders` are written in one
 * transaction: everything else in the app still reads the column, so the two
 * must never drift. `seq` is taken inside the transaction and the table has a
 * unique index on (order_id, target_key, seq), so a double-submit fails loudly
 * instead of writing two revision 3s.
 */
export async function addTargetRevision(input: {
  orderId: string;
  target: TargetDate;
  date: string;
  reason: string | null;
  actorId: string;
  actorRole: string;
}): Promise<{ seq: number }> {
  return withTransaction(async (client) => {
    const next = await client.query<{ seq: number }>(
      `SELECT COALESCE(MAX(seq), 0) + 1 AS seq
         FROM order_target_revisions
        WHERE order_id = $1 AND target_key = $2`,
      [input.orderId, input.target.key]
    );
    const seq = Number(next.rows[0]?.seq ?? 1);

    await client.query(
      `INSERT INTO order_target_revisions
         (order_id, target_key, seq, target_date, reason, changed_by, changed_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        input.orderId,
        input.target.key,
        seq,
        input.date,
        input.reason,
        input.actorId,
        input.actorRole,
      ]
    );

    await syncTargetColumns(client, input.orderId, input.target);
    return { seq };
  });
}

/**
 * Fill every first target the SO's own dates give (lib/target-rules.ts) that
 * has never been set — no current value and no history. A target someone has
 * set, even once, is theirs: it is revised by hand, never recomputed. Returns
 * what was filled, so the caller can tell the departments.
 *
 * Except Drawing's on a new version (v1 on): its SO Sent to PPC Date is
 * cleared then, and once filled again Drawing's target is revised from it —
 * unless someone has revised that target by hand since the version was made.
 */
export async function fillFirstTargets(
  orderId: string,
  actor: { id: string; role: string }
): Promise<{ target: TargetDate; date: string; reason: string; revised?: boolean }[]> {
  if (!UUID_RE.test(orderId)) return [];
  const r = await query<{
    version_no: number;
    drg_date: string | null;
    /** Drawing's target revised by hand since the current version was made. */
    drg_manual_since: boolean;
    so_date: string | null;
    order_type: string | null;
    delivery: string | null;
    handover: string | null;
    sent_ops: string | null;
    qty: string | null;
    qc_required: string | null;
    boi: string | null;
    drawing_involved: boolean;
    set_keys: string[];
    drg: boolean;
    purchase: boolean;
    quality: boolean;
    packing: boolean;
    dispatch: boolean;
    created_on: string | null;
  }>(
    `SELECT to_char(o.so_date, 'YYYY-MM-DD') AS so_date,
            COALESCE(o.version_no, 0)::int AS version_no,
            to_char(o.drg_target_date, 'YYYY-MM-DD') AS drg_date,
            EXISTS (SELECT 1 FROM order_target_revisions dr
                     WHERE dr.order_id = o.id AND dr.target_key = 'drawing'
                       AND COALESCE(dr.reason, '') NOT LIKE 'Auto:%'
                       AND dr.created_at > (SELECT max(v.created_at) FROM order_versions v WHERE v.order_id = o.id)) AS drg_manual_since,
            o.order_type,
            o.spare_type,
            to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS created_on,
            to_char(o.delivery_date_as_per_so, 'YYYY-MM-DD') AS delivery,
            to_char(o.so_handover_date, 'YYYY-MM-DD') AS handover,
            to_char(o.ec_sent_operation_date, 'YYYY-MM-DD') AS sent_ops,
            -- The SO's quantity, else what its ECs add up to.
            COALESCE(o.total_quantity,
                     (SELECT sum(it.quantity) FROM order_items it WHERE it.order_id = o.id))::text AS qty,
            o.qc_required,
            o.boi,
            (${deptInvolvementSql("drawing", "o")}) AS drawing_involved,
            ARRAY(SELECT DISTINCT r.target_key FROM order_target_revisions r
                   WHERE r.order_id = o.id) AS set_keys,
            o.drg_target_date IS NOT NULL AS drg,
            o.purchase_target_date IS NOT NULL AS purchase,
            o.qc_doc_target_date IS NOT NULL AS quality,
            o.dispatch_team_target_date IS NOT NULL AS packing,
            (o.dispatch_target_date IS NOT NULL
             OR o.dispatch_target_revised_date IS NOT NULL) AS dispatch
       FROM orders o WHERE o.id = $1`,
    [orderId]
  );
  const o = r.rows[0];
  if (!o) return [];
  // A new Spare with no delivery date as per SO takes SO date + 2 weeks — a
  // plain field, so it stays editable; only a blank is ever filled.
  if (!o.delivery) {
    const delivery = spareDeliveryDate(o);
    if (delivery) {
      await query(
        `UPDATE orders SET delivery_date_as_per_so = $2::date WHERE id = $1 AND delivery_date_as_per_so IS NULL`,
        [orderId, delivery]
      );
      o.delivery = delivery;
    }
  }
  const already = new Set<string>(o.set_keys);
  const columnSet: Record<TargetKey, boolean> = {
    drawing: o.drg,
    purchase: o.purchase,
    quality: o.quality,
    packing: o.packing,
    dispatch: o.dispatch,
  };

  const filled: { target: TargetDate; date: string; reason: string; revised?: boolean }[] = [];
  for (const auto of autoTargets({
    so_date: o.so_date,
    order_type: o.order_type,
    delivery_date_as_per_so: o.delivery,
    so_handover_date: o.handover,
    ec_sent_operation_date: o.sent_ops,
    total_quantity: o.qty,
    qc_required: o.qc_required,
    boi: o.boi,
    drawing_involved: o.drawing_involved,
    created_on: o.created_on,
  })) {
    // A new version's Drawing target, from its SO Sent to Operation date afresh.
    const revise =
      auto.key === "drawing" && o.version_no > 0 && (already.has(auto.key) || columnSet[auto.key]) && !o.drg_manual_since && o.drg_date !== auto.date;
    // Drawing's is filled whenever the SO has none (an SO sent to PPC owes one);
    // the rest only once, never over a target someone set and took away.
    if (!revise && (auto.key === "drawing" ? columnSet.drawing : already.has(auto.key) || columnSet[auto.key])) continue;
    const target = TARGET_BY_KEY.get(auto.key);
    if (!target) continue;
    if (revise) auto.reason = `${auto.reason} — ${amendmentLabel(o.version_no)}`;
    await addTargetRevision({
      orderId,
      target,
      date: auto.date,
      reason: auto.reason,
      actorId: actor.id,
      actorRole: actor.role,
    });
    filled.push({ target, date: auto.date, reason: auto.reason, revised: revise });
  }
  return filled;
}

// ---------------------------------------------------------------------------
// Department completion
// ---------------------------------------------------------------------------

// The business runs on IST calendar days; the DB session is UTC. Same constant
// the reminders and overdue engines use, so "today" means one thing.
const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/** Sign-offs for a set of SOs, for the queue's checkbox column. */
export async function listDeptCompletions(
  orderIds: string[]
): Promise<DeptCompletion[]> {
  const ids = orderIds.filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return [];
  const result = await query<DeptCompletion>(
    `SELECT c.id, c.order_id, c.item_id, c.dept,
            to_char(c.completed_on, 'YYYY-MM-DD') AS completed_on,
            to_char(c.target_date, 'YYYY-MM-DD') AS target_date,
            c.days_taken::int AS days_taken,
            u.email AS completed_by_email, c.completed_by_role
       FROM order_dept_completions c
       LEFT JOIN users u ON u.id = c.completed_by
      WHERE c.order_id = ANY($1)`,
    [ids]
  );
  return result.rows;
}

/**
 * The target a department was ORIGINALLY given: revision 1 of its target date,
 * falling back to the column when an order predates the revision history.
 *
 * Deliberately not the current value — measuring against a date that has since
 * been pushed out would make every late department look on time.
 */
async function originalTargetFor(
  orderId: string,
  dept: DeptKey
): Promise<string | null> {
  const key = targetKeyForDept(dept);
  if (!key) return null;
  const target = TARGET_BY_KEY.get(key)!;

  const first = await query<{ d: string }>(
    `SELECT to_char(target_date, 'YYYY-MM-DD') AS d
       FROM order_target_revisions
      WHERE order_id = $1 AND target_key = $2
      ORDER BY seq
      LIMIT 1`,
    [orderId, key]
  );
  if (first.rows[0]) return first.rows[0].d;

  const column = await query<{ d: string | null }>(
    `SELECT to_char(${target.column}, 'YYYY-MM-DD') AS d FROM orders WHERE id = $1`,
    [orderId]
  );
  return column.rows[0]?.d ?? null;
}

/**
 * Record a department as finished with an SO (or one EC of it). `scopeId` is
 * the item id for the per-EC departments and the order id for the rest.
 *
 * The target and the day count are frozen here rather than derived on read: a
 * target revised after sign-off must not rewrite how long the work took.
 */
export async function completeDept(input: {
  scopeId: string;
  dept: DeptKey;
  actorId: string;
  actorRole: string;
}): Promise<DeptCompletion | null> {
  if (!UUID_RE.test(input.scopeId)) return null;
  const perEc = isPerEcDept(input.dept);

  const orderId = perEc
    ? (
        await query<{ order_id: string }>(
          `SELECT order_id FROM order_items WHERE id = $1`,
          [input.scopeId]
        )
      ).rows[0]?.order_id
    : input.scopeId;
  if (!orderId) return null;

  const target = await originalTargetFor(orderId, input.dept);
  const inserted = await query<{ id: string }>(
    `INSERT INTO order_dept_completions
       (order_id, item_id, dept, completed_on, target_date, days_taken,
        completed_by, completed_by_role)
     VALUES ($1, $2, $3, ${TODAY_IST}, $4::date,
             CASE WHEN $4::date IS NULL THEN NULL
                  ELSE (${TODAY_IST} - $4::date)::int END,
             $5, $6)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [orderId, perEc ? input.scopeId : null, input.dept, target, input.actorId, input.actorRole]
  );
  // ON CONFLICT means it was already signed off — return what stands.
  if (!inserted.rows[0]) {
    const existing = await listDeptCompletions([orderId]);
    return (
      existing.find(
        (c) =>
          c.dept === input.dept &&
          (perEc ? c.item_id === input.scopeId : c.item_id === null)
      ) ?? null
    );
  }
  const all = await listDeptCompletions([orderId]);
  return all.find((c) => c.id === inserted.rows[0].id) ?? null;
}

/** Undo a sign-off. Returns the order it belonged to, for revalidation. */
export async function uncompleteDept(
  scopeId: string,
  dept: DeptKey
): Promise<string | null> {
  if (!UUID_RE.test(scopeId)) return null;
  const perEc = isPerEcDept(dept);
  const result = await query<{ order_id: string }>(
    perEc
      ? `DELETE FROM order_dept_completions
          WHERE item_id = $1 AND dept = $2 RETURNING order_id`
      : `DELETE FROM order_dept_completions
          WHERE order_id = $1 AND item_id IS NULL AND dept = $2 RETURNING order_id`,
    [scopeId, dept]
  );
  return result.rows[0]?.order_id ?? null;
}

// ---------------------------------------------------------------------------
// Central dashboard: the order pipeline, filtered and paged in SQL
// ---------------------------------------------------------------------------

/** SO cards per pipeline page. */
export const PIPELINE_PAGE_SIZE = 12;

/**
 * The pipeline's filter, row by row. Unlike the orders list, which asks
 * whether an SO has any EC that matches, the pipeline narrows the ECs
 * themselves: filter Drawing to "Approved" and each SO card lists only its
 * approved ECs. An SO is on the page while any of its rows survive.
 */
function pipelineRowWhere(f: OrderListFilter): { where: string; params: unknown[] } {
  const params: unknown[] = [];
  const p = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const clauses: string[] = [];
  const facet = (column: string, values: string[]) =>
    `TRIM(COALESCE(${column}, '')) = ANY(${p(values)}::text[])`;

  if (f.search) {
    const q = p(likePattern(f.search));
    clauses.push(`(o.so_no ILIKE ${q} OR it.ec_no ILIKE ${q}
                   OR o.client_name ILIKE ${q} OR o.client_code ILIKE ${q})`);
  }
  if (f.refSearch) {
    const r = p(likePattern(f.refSearch));
    clauses.push(`(o.po_no ILIKE ${r} OR o.quotation_no ILIKE ${r})`);
  }
  if (f.zones.length) clauses.push(facet("o.zone", f.zones));
  // The SO's primary rep, unless "Rep as" asks for either or the secondary.
  if (f.reps.length) clauses.push(repMatchSql("o", p(repKeys(f.reps)), repAsOf(f.repAs)));
  if (f.markets.length) clauses.push(facet("o.market_type", f.markets));
  if (f.clients?.length) clauses.push(facet("o.client_name", f.clients));
  // An EC is read by its own item type, falling back to the order's.
  if (f.types.length) clauses.push(facet("COALESCE(it.item_type, o.order_type)", f.types));

  if (f.dept === "planning" && f.packingStatuses.length) {
    clauses.push(`(${planningPacking(f)})`);
  } else if (f.dept && f.deptStatuses.length) {
    const dept = f.dept;
    // Planning and Assembly & Packing by the SO's own status; the other per-EC departments by this EC's.
    const bySo = dept === "planning" || dept === "assembly";
    clauses.push(
      `(${f.deptStatuses
        .map((s) =>
          bySo
            ? deptStatusPredicate(dept, s)
            : withCvHold(dept, s, () => (isPerEcDept(dept) ? `(${ecState(dept, s)})` : `(${soState(dept, s)})`))
        )
        .join(" OR ")})`
    );
  }
  // As on the list: a cancelled or diverted SO has no department status.
  if (f.dept && (f.deptStatuses.length || f.packingStatuses.length)) clauses.push(orderOpenSql("o"));
  // This row's own sign-off: its EC's for a per-EC department, its SO's else.
  const signedHere = (dept: DeptFilterKey) =>
    isPerEcDept(dept)
      ? `c.item_id = it.id AND c.dept = ${lit(dept)}`
      : `c.order_id = o.id AND c.item_id IS NULL AND c.dept = ${lit(dept)}`;
  if (f.dept && f.signOff) {
    const signed = `EXISTS (SELECT 1 FROM order_dept_completions c WHERE ${signedHere(f.dept)})`;
    clauses.push(f.signOff === "completed" ? signed : `NOT ${signed}`);
  }
  // A Spare lot packed but on no packing slip.
  if (f.noSlip) clauses.push(`EXISTS (${PACKED_LOT_WITHOUT_SLIP_SQL("o")})`);
  // On hold, by Central Visibility or by Accounts.
  // A cancelled or diverted SO is on no hold that matters.
  if (f.onHold) clauses.push(`${f.holdBy ? holdBySql(f.holdBy) : onHoldSql(f.dept)} AND ${orderOpenSql("o")}`);
  // Only Billing: sent to Billing alone.
  if (f.onlyBilling) clauses.push(`COALESCE(o.only_billing, '') = 'Yes'`);

  if (f.from || f.to) {
    const range = (column: string) =>
      [
        f.from ? `${column} >= ${p(f.from)}::date` : null,
        f.to ? `${column} <= ${p(f.to)}::date` : null,
      ]
        .filter(Boolean)
        .join(" AND ");
    if (f.dateField === "dept_target") {
      // The chosen department own target column. Billing and Accounts have
      // none, so a date range on their queue matches nothing rather than
      // quietly falling through to somebody else date.
      const column = f.dept ? DEPT_TARGET_COLUMN[f.dept] : undefined;
      clauses.push(column ? range(column) : "FALSE");
    } else if (f.dateField === "so_date") clauses.push(range("o.so_date"));
    else if (f.dateField === "dispatch_target") clauses.push(range("o.dispatch_target_date"));
    else if (f.dateField === "to_be_dispatch") clauses.push(tbdRangeSql("o", range));
    else if (f.dateField === "dispatch_date") {
      // Any of the SO's dispatches that went out in the range.
      clauses.push(`EXISTS (SELECT 1 FROM order_invoices dd WHERE dd.order_id = o.id AND ${range("dd.dispatch_date")})`);
    } else if (f.dateField === "invoice_date") {
      // Any of the SO's invoices dated in the range.
      clauses.push(`EXISTS (SELECT 1 FROM order_invoices di WHERE di.order_id = o.id AND ${range("di.invoice_date")})`);
    }
    else if (f.dateField === "ec_date") clauses.push(range("it.ec_date"));
    else if (f.dateField === "versioned") {
      // The day a new version of the SO was made (any of its versions), India time.
      clauses.push(`EXISTS (SELECT 1 FROM order_versions vv WHERE vv.order_id = o.id AND ${range("(vv.created_at AT TIME ZONE 'Asia/Kolkata')::date")})`);
    }
    else if (f.dateField === "po_date") clauses.push(range("o.customer_po_date"));
    else if (f.dateField === "complaint_date") clauses.push(range("o.complaint_date"));
    else if (f.dateField === "readiness") {
      clauses.push(`EXISTS (SELECT 1 FROM order_planning rpl
                             WHERE rpl.item_id = it.id AND ${range("rpl.planning_readiness_date")})`);
    }
    else if (f.dateField === "assembly_plan") {
      clauses.push(`EXISTS (SELECT 1 FROM order_lot_assembly pla
                             WHERE pla.item_id = it.id AND ${range("pla.plan_date")})`);
    }
    else if (f.dateField === "assembly_actual") {
      clauses.push(`EXISTS (SELECT 1 FROM order_lot_assembly ala
                             WHERE ala.item_id = it.id AND ${range("ala.assembled_date")})`);
    }
    else if (f.dateField === "packing") {
      clauses.push(`EXISTS (SELECT 1 FROM order_ready_lots prl
                             WHERE prl.item_id = it.id AND ${range("prl.packing_plan_date")})`);
    }
    else if (f.dateField === "packing_actual") {
      clauses.push(`EXISTS (SELECT 1 FROM order_ready_lots pkl
                             WHERE pkl.item_id = it.id AND ${range("pkl.packed_date")})`);
    }
    else if (f.dateField === "alignment_plan" || f.dateField === "alignment_actual") {
      // The EC's lots needing alignment: their planned day, or the day aligned.
      const col = f.dateField === "alignment_plan" ? "arl.alignment_plan_date" : "arl.alignment_date";
      clauses.push(`EXISTS (SELECT 1 FROM order_ready_lots arl
                             WHERE arl.item_id = it.id AND arl.final_alignment = 'Yes' AND ${range(col)})`);
    }
    else {
      // Completed on: the chosen department's sign-off on this row, or with
      // none chosen, any sign-off on this EC or its SO.
      const scope = f.dept
        ? signedHere(f.dept)
        : `(c.item_id = it.id OR (c.item_id IS NULL AND c.order_id = o.id))`;
      clauses.push(`EXISTS (SELECT 1 FROM order_dept_completions c
                             WHERE ${scope} AND ${range("c.completed_on")})`);
    }
  }

  return {
    where: clauses.length ? `WHERE ${clauses.join("\n        AND ")}` : "",
    params,
  };
}

/** The figures above the pipeline, over every row the filter lets through. */
export type PipelineStats = {
  /** SOs with at least one matching row. */
  soTotal: number;
  /** Every SO, unfiltered — the "of N" in "Showing X of N". */
  allSoTotal: number;
  /** Matching ECs (an EC-less SO's bare row is not an EC). */
  ecTotal: number;
  /** Matching SOs on payment hold. */
  holds: number;
  /** Matching ECs past their dispatch target and still not dispatched. */
  overdue: number;
  /** Book value of the matching SOs, each counted once. */
  totalValue: number;
  /** Matching SOs by payment status, lower-cased; "" for none set. */
  payment: Record<string, number>;
  /** Matching SOs by dispatch status, lower-cased. */
  dispatch: Record<string, number>;
};

export type PipelinePage = PageResult<OrderOverviewRow> & {
  stats: PipelineStats;
  options: OrderListOptions;
};

/**
 * One page of the order pipeline — the SOs on it and all their matching
 * rows — plus the figures over everything that matched. Filtering, counting
 * and paging all happen in the database; the browser gets one page.
 */
export async function getPipelinePage(opts: {
  page: number;
  filter: OrderListFilter;
}): Promise<PipelinePage> {
  const { where, params } = pipelineRowWhere(await withRepTeams(opts.filter));
  const rowsCte = `WITH r AS (SELECT ${overviewColumns()} ${OVERVIEW_FROM} ${where})`;

  const fetchPage = (page: number) => {
    const limit = `$${params.length + 1}`;
    const offset = `$${params.length + 2}`;
    return query<OrderOverviewRow>(
      `${rowsCte},
       sos AS (SELECT order_id, min(sl_no) AS sl_no FROM r GROUP BY order_id),
       page AS (SELECT order_id FROM sos ORDER BY sl_no LIMIT ${limit} OFFSET ${offset})
       SELECT r.* FROM r JOIN page USING (order_id)
        ORDER BY r.sl_no, r.ec_seq NULLS FIRST`,
      [...params, PIPELINE_PAGE_SIZE, (Math.max(1, page) - 1) * PIPELINE_PAGE_SIZE]
    );
  };

  const [stats, first, options] = await Promise.all([
    query<{
      so_total: number;
      all_so_total: number;
      ec_total: number;
      holds: number;
      overdue: number;
      total_value: string | null;
      payment: Record<string, number> | null;
      dispatch: Record<string, number> | null;
    }>(
      `${rowsCte},
       so AS (SELECT DISTINCT ON (order_id) * FROM r ORDER BY order_id)
       SELECT (SELECT count(*) FROM so)::int AS so_total,
              (SELECT count(*) FROM orders)::int AS all_so_total,
              (SELECT count(*) FROM r WHERE id IS NOT NULL)::int AS ec_total,
              (SELECT count(*) FROM so
                WHERE lower(TRIM(COALESCE(payment_status, ''))) = 'outstanding hold')::int AS holds,
              -- A revised dispatch date supersedes the original; "Pending"
              -- is how the dispatch status reads before anything has gone.
              (SELECT count(*) FROM r
                WHERE id IS NOT NULL
                  AND COALESCE(dispatch_target_revised_date, dispatch_target_date)
                        < to_char(${TODAY_IST}, 'YYYY-MM-DD')
                  AND lower(TRIM(COALESCE(dispatch_status, ''))) IN ('', 'pending'))::int AS overdue,
              -- Printed once per SO (first EC, or the bare SO row), so every SO
              -- counts once — including SOs with no EC yet.
              (SELECT sum(order_value_inr::numeric) FROM r)::text AS total_value,
              (SELECT jsonb_object_agg(k, n) FROM (
                 SELECT lower(TRIM(COALESCE(payment_status, ''))) AS k, count(*)::int AS n
                   FROM so GROUP BY 1) x) AS payment,
              (SELECT jsonb_object_agg(k, n) FROM (
                 SELECT lower(TRIM(COALESCE(dispatch_status, ''))) AS k, count(*)::int AS n
                   FROM so GROUP BY 1) x) AS dispatch`,
      params
    ),
    fetchPage(opts.page),
    listOrderListOptions(opts.filter),
  ]);

  const st = stats.rows[0];
  const soTotal = st?.so_total ?? 0;
  const totalPages = Math.max(1, Math.ceil(soTotal / PIPELINE_PAGE_SIZE));
  // A page past the end — a narrower filter, say — falls back to the last.
  const page = Math.min(Math.max(1, opts.page), totalPages);
  const rows = page === Math.max(1, opts.page) ? first.rows : (await fetchPage(page)).rows;

  return {
    ...pageResult(rows, soTotal, page, PIPELINE_PAGE_SIZE),
    stats: {
      soTotal,
      allSoTotal: st?.all_so_total ?? 0,
      ecTotal: st?.ec_total ?? 0,
      holds: st?.holds ?? 0,
      overdue: st?.overdue ?? 0,
      totalValue: Number(st?.total_value ?? 0),
      payment: st?.payment ?? {},
      dispatch: st?.dispatch ?? {},
    },
    options,
  };
}

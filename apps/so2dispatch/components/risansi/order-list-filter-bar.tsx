"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { EcKindToggle } from "./planning-pump-table";
import { AlertTriangle, Check, ChevronDown, PackageX, PauseCircle, Receipt, SlidersHorizontal, X } from "lucide-react";
import { UrlSearchInput, useUrlTable } from "./url-table";
import { FilterCount, MultiSelectFilter, SingleSelectFilter, filterChip, useShownValue } from "./multi-select-filter";
import { DEPT_VIEWS } from "@/lib/dept-view";
import {
  DEPTS_WITHOUT_PARTY,
  DEPT_FILTER_KEYS,
  DEPT_FILTER_LABELS,
  planningPackingOptions,
  statusesFor,
  type DeptFilterKey,
  LIST_DEPT_KEYS,
  LIST_DEPT_LABELS,
  listStatusesFor,
  type ListDeptKey,
  NOT_AT_DISPATCH,
} from "@/lib/dept-status";
import {
  CLEARANCE_FILTER_OPTIONS,
  HOLD_REASON_FILTER_OPTIONS,
  BILL_MODE_FILTER_OPTIONS,
  ORDER_STATUS_OPTIONS,
  DEPT_BILL_MODE_FILTER_OPTIONS,
  PAYMENT_STATUS_FILTER_OPTIONS,
  SO_CATEGORY_FILTER_OPTIONS,
  NOT_SET,
  FIELD_FILTER_FIELDS,
  PAYMENT_FILTER_DEPTS,
  BILL_MODE_FILTER_DEPTS,
  DISPATCH_STATUS_FILTER_DEPTS,
  DISPATCH_HOLD_REASON_FILTER_DEPTS,
  PAYMENT_TERM_FILTER_OPTIONS,
  FIELD_STATES,
  ORDER_DATE_FIELDS,
  STAGE_DATE_FIELDS,
  SIGN_OFF_OPTIONS,
  CV_TAT_FILTERS,
  DISPATCH_TAT_FILTERS,
  PACKING_TAT_FILTERS,
  ALIGNMENT_TAT_FILTERS,
  isOrderListFiltered,
  packingTatLabel,
  spareOnly,
  parseDeptFilter,
  serializeDeptStatusMulti,
} from "@/lib/order-list-filter";
import type { OrderListOptions } from "@/lib/orders";
import { SIGN_OFF_ENABLED } from "@/lib/dept-completion";
import { DISPATCH_STAGES } from "@/lib/dispatch-steps";
import { REP_AS_DEFAULT_LABEL, REP_AS_OPTIONS } from "@/lib/rep-sql";
import { DISPATCH_HOLD_REASONS } from "@/lib/order-schema";
import { ALIGNMENT_STATUSES, BASE_PLATE_FILTER, WOODEN_BOX_FILTER } from "@/lib/assembly";

/** Where Central Visibility's hold reason is a filter. */
const CV_HOLD_REASON_FILTER_DEPTS: readonly string[] = ["planning", "purchase", "drawing", "assembly", "dispatch", "accounts", "billing", "quality"];
/** Where the cards already pick out the overdue and held SOs: no Overdue only / On hold buttons. */
const CARD_FILTERED_DEPTS: readonly string[] = ["quality"];
import { listAccountsHoldReasonsAction } from "@/app/risansi/orders/actions";

/** Every parameter the filter owns — what "Clear all" empties. */
const FILTER_KEYS = [
  "q",
  "bp",
  "wb",
  "aln",
  "pist",
  "acst",
  "pq",
  "zone",
  "rep",
  "repteam",
  "repas",
  "market",
  "client",
  // The Pump card picked on the Orders page.
  "pk",
  "type",
  "dept",
  "dstatus",
  "signoff",
  "datefield",
  "from",
  "to",
  "overdue",
  "ready",
  "noslip",
  "nopic",
  "field",
  "fstate",
  "pterm",
  "bmode",
  "ost",
  "pstat",
  "socat",
  "dsm",
  "dispst",
  "dstage",
  "pack",
  "ptype",
  "model",
  "imodel",
  "clear",
  "hreason",
  "ahold",
  "areason",
  "dhreason",
  "ppc",
  "cvtat",
  "dtat",
  "ptat",
  "atat",
  "ver",
];

/**
 * The central dashboard's filters, for the orders list. Every control writes
 * to the URL and the server filters the whole table, so what you see — and
 * what Export downloads — is every matching SO, not just the page on screen.
 */
/** The filter bar folded to its search, as this device last left it. */
const FOLD_KEY = "risansi.filterBar.folded";
const foldListeners = new Set<() => void>();
const subscribeFold = (cb: () => void) => {
  foldListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    foldListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
};

/** The filter bar's fold: folded unless this device opened it. */
export function useFilterFold(): [boolean, () => void] {
  const folded = useSyncExternalStore(subscribeFold, () => localStorage.getItem(FOLD_KEY) !== "0", () => true);
  const toggle = () => {
    localStorage.setItem(FOLD_KEY, folded ? "0" : "1");
    foldListeners.forEach((cb) => cb());
  };
  return [folded, toggle];
}

/** The Filters button: folds the filters away, and says how many are on while folded. */
export function FilterFoldButton({ folded, onToggle, onCount }: { folded: boolean; onToggle: () => void; onCount: number }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!folded}
      title={folded ? "Show the filters" : "Fold the filters away"}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
        folded ? "border-primary/40 bg-primary/[0.06] text-primary" : "border-input-border bg-surface text-foreground hover:bg-background"
      }`}
    >
      <SlidersHorizontal className="h-3.5 w-3.5" />
      Filters
      {folded && onCount > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] font-bold text-white">{onCount}</span>}
      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${folded ? "-rotate-90" : ""}`} />
    </button>
  );
}

export function OrderListFilterBar({
  options,
  total,
  dept,
  searchPlaceholder = "Search SO, client name, client code, EC…",
  hasTarget: hasTargetProp = true,
  noDispatchTarget = false,
  kindToggle,
  noKindSwitch = false,
  noTypeFilter = false,
  noStatusFilter = false,
  extraFilters,
  searchClassName,
  extraKeys = [],
  orderInHand,
  ordersPage = false,
  refSearch = false,
  refSearchDefault = false,
  stage,
}: {
  /** Assembly's page or Packing's (department assembly): each its own dates. */
  stage?: "assembly" | "packing";
  /** The Orders list, for Admin, Rep and Rep Manager: a second search box, by PO No. or Quotation No. */
  refSearch?: boolean;
  /** With refSearch: the one search box starts on PO / Quotation (a Rep) rather than SO, client, EC. */
  refSearchDefault?: boolean;
  /** The Orders page: no Field, Payment status or Only billing filter. */
  ordersPage?: boolean;
  /** Dispatch: the cumulative Order in Hand of every matching SO, in INR. */
  orderInHand?: number;
  /** A queue with statuses of its own (Drawing) drops the department Status filter… */
  noStatusFilter?: boolean;
  /** …and shows its own filters here, under these URL params. */
  extraFilters?: React.ReactNode;
  /** A narrower search box where a queue has more filters to fit on the row. */
  searchClassName?: string;
  extraKeys?: string[];
  options: OrderListOptions;
  total: number;
  /**
   * Inside a department's own queue the department is not a choice: it is
   * pinned, the selector is dropped, and Status and Completion read that
   * department's vocabulary.
   */
  dept?: DeptFilterKey;
  searchPlaceholder?: string;
  /** Whether the pinned department works to a target date at all. */
  hasTarget?: boolean;
  /** The orders list: no Dispatch target date filter; SO date by default. */
  noDispatchTarget?: boolean;
  /**
   * Planning: Spare or Pump, as a toggle at the start of the bar in place of
   * the Type filter — the queue looks different for each.
   */
  kindToggle?: "spare" | "pump";
  /** The kind pinned, its switch not shown (Assembly: Pump only). */
  noKindSwitch?: boolean;
  /** A queue of one type only (Purchase: pumps) has no Type to choose. */
  noTypeFilter?: boolean;
}) {
  // Who the customer is does not change what these departments do: they work
  // to dates and statuses, so the party facets are noise on their queues.
  const showsParty = !dept || !DEPTS_WITHOUT_PARTY.has(dept);
  // Planning and Assembly & Packing still pick out a rep's SOs; a Rep's own
  // login, everywhere (their name and Rep as: primary, either or secondary).
  const showsRep = showsParty || dept === "planning" || dept === "assembly" || !!options.repScope;
  const { get, setParams } = useUrlTable();
  // Dispatch no longer dates by, or chases, its dispatch target.
  const hasTarget = hasTargetProp && dept !== "dispatch";
  const parsed = parseDeptFilter(
    (key) => get(key) || undefined,
    dept ?? null,
    { noDispatchTarget, stage }
  );
  // Proforma Invoice, Accounts and Dispatch: All / Spare / Pump as a toggle in place of the Type filter.
  const typeToggle = !kindToggle && !noTypeFilter && (dept === "billing" || dept === "accounts" || dept === "dispatch");
  // With the toggle, the type is pinned to it (statuses read that type's words).
  const filter = kindToggle ? { ...parsed, types: kindToggle === "pump" ? ["Pump", "ROLB"] : ["Spare"] } : parsed;
  const filtered = isOrderListFiltered(parsed) || !!filter.repTeam?.length || extraKeys.some((k) => !!get(k));
  // One search box; with refSearch, what it searches is picked beside it — by
  // what the URL already searches, else the viewer's default.
  const [searchBy, setSearchBy] = useState<"so" | "ref">(() => (get("pq") ? "ref" : get("q") ? "so" : refSearchDefault ? "ref" : "so"));
  const switchSearch = (next: "so" | "ref") => {
    if (next === searchBy) return;
    const from = searchBy === "ref" ? "pq" : "q";
    const to = next === "ref" ? "pq" : "q";
    setSearchBy(next);
    // The words typed carry over to the new kind of search.
    setParams({ [to]: get(from) || null, [from]: null, page: null });
  };
  // Folded: the toggles and search only; the filters wait behind the button.
  const [folded, toggleFold] = useFilterFold();
  // How many filters are on, for the folded bar.
  const onCount = [...FILTER_KEYS, ...extraKeys].filter((k) => k !== "q" && k !== "page" && k !== "sort" && !(k === "type" && (kindToggle || typeToggle)) && !!get(k)).length;
  // The second Rep filter: a Rep Manager's own login, themself and their team;
  // anyone else, those of the Rep Manager(s) picked in the first.
  const teamOptions = options.repScope
    ? options.repScope.length > 1
      ? options.repScope
      : []
    : [
        ...new Set(
          filter.reps.flatMap((r) => {
            const manager = Object.keys(options.repTeams ?? {}).find((m) => m.toLowerCase() === r.trim().toLowerCase());
            return manager ? options.repTeams![manager] : [];
          })
        ),
      ];
  const activeDept = dept ?? filter.dept;
  // "Target date" only means something once a department is settled, and only
  // for one that works to a date at all. On the order list, where the
  // department is a choice, the option says whose target it is.
  const deptTarget = activeDept
    ? dept
      ? hasTarget
      : DEPT_VIEWS[activeDept].hasTarget && activeDept !== "dispatch"
    : false;
  // Assembly & Packing works to the SO's Target Date for Packing Team.
  const targetLabel = activeDept
    ? activeDept === "assembly"
      ? "Target Date for Packing Team"
      : `${DEPT_FILTER_LABELS[activeDept]} target`
    : "Target date";

  // Accounts: the hold reasons it keeps (a list it adds to), for its filter.
  const [acctReasons, setAcctReasons] = useState<string[]>([]);
  useEffect(() => {
    if (dept !== "accounts") return;
    let live = true;
    listAccountsHoldReasonsAction().then((r) => live && setAcctReasons(r));
    return () => {
      live = false;
    };
  }, [dept]);

  return (
    <>
    <div className="mb-3 rounded-xl border border-card-border bg-surface p-2 shadow-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <FilterFoldButton folded={folded} onToggle={toggleFold} onCount={onCount} />
        {/* Proforma Invoice, Accounts, Dispatch: All, Spare or Pump at a click. */}
        {typeToggle && (
          <OrderTypeToggle
            value={
              filter.types.length === 1 && filter.types[0].toLowerCase() === "spare"
                ? "spare"
                : filter.types.length > 0 && filter.types.every((t) => /^(pump|rolb)$/i.test(t))
                  ? "pump"
                  : "all"
            }
            onChange={(k) => setParams({ type: k === "spare" ? "Spare" : k === "pump" ? "Pump,ROLB" : null })}
          />
        )}
        {kindToggle && !noKindSwitch && (
          <EcKindToggle
            value={kindToggle}
            // A status is a Pump word or a Spare word: none carries over.
            onChange={(k) => setParams({ type: k === "pump" ? "Pump,ROLB" : null, dstatus: null, page: null })}
          />
        )}
        {refSearch ? (
          <span className="inline-flex min-w-[20rem] flex-1 items-center gap-1 sm:max-w-md">
            <select
              value={searchBy}
              onChange={(e) => switchSearch(e.target.value as "so" | "ref")}
              aria-label="Search by"
              className="h-8 shrink-0 rounded-lg border border-input-border bg-surface px-2 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
            >
              <option value="so">SO, client, EC</option>
              <option value="ref">PO / Quotation</option>
            </select>
            <UrlSearchInput
              key={searchBy}
              compact
              paramKey={searchBy === "ref" ? "pq" : "q"}
              placeholder={searchBy === "ref" ? "Search PO No., Quotation No.…" : searchPlaceholder}
              className={searchClassName}
            />
          </span>
        ) : (
          <UrlSearchInput compact placeholder={searchPlaceholder} className={searchClassName} />
        )}
        {!folded && (
        <>
        {showsParty && (
        <MultiSelectFilter
          label="Zone"
          options={options.zones}
          selected={filter.zones}
          onChange={(next) => setParams({ zone: next })}
        />
        )}
        {showsRep && (
        <>
        {options.repScope ? (
          // A Rep or Rep Manager: themself; a Rep has nothing to choose.
          <span className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-input-border bg-background px-2.5 text-[13px] text-foreground">
            <span className="text-muted">Rep:</span> {options.repScope[0]}
          </span>
        ) : (
          <MultiSelectFilter
            label="Rep"
            options={options.reps}
            selected={filter.reps}
            // Who is under whom follows the Rep picked.
            onChange={(next) => setParams({ rep: next, repteam: null })}
          />
        )}
        {teamOptions.length > 0 && (
          <MultiSelectFilter
            label="Team"
            allLabel="Self & whole team"
            options={teamOptions}
            selected={filter.repTeam ?? []}
            onChange={(next) => setParams({ repteam: next })}
          />
        )}
        {/* Primary, secondary or either: a Rep always; anyone else once a Rep is picked. */}
        {(options.repScope || filter.reps.length > 0) && (
          <SingleSelectFilter
            label="Rep as"
            allLabel={REP_AS_DEFAULT_LABEL}
            showDefault
            options={REP_AS_OPTIONS}
            selected={filter.repAs ?? null}
            onChange={(next) => setParams({ repas: next })}
          />
        )}
        </>
        )}
        {showsParty && (
        <>
        <MultiSelectFilter
          label="Market"
          options={options.markets}
          selected={filter.markets}
          onChange={(next) => setParams({ market: next })}
        />
        <MultiSelectFilter
          label="Client"
          searchable
          options={options.clients ?? []}
          selected={filter.clients ?? []}
          // Kept apart by "|": a client name can hold a comma.
          onChange={(next) => setParams({ client: next.length ? next.join("|") : null })}
        />
        </>
        )}
        {/* Pump or Spare — every queue, since a department's work differs by type. */}
        {!kindToggle && !typeToggle && !noTypeFilter && (
        <MultiSelectFilter
          label="Type"
          options={options.types}
          selected={filter.types}
          onChange={(next) => {
            // A Planning status is a Pump word or a Spare word: drop one the
            // new type does not have.
            const allowed = activeDept ? statusesFor(activeDept, next) : [];
            setParams({
              type: next,
              dstatus: filter.deptStatuses.filter((s) => allowed.includes(s)),
            });
          }}
        />
        )}
        {/* The Orders list picks departments in the Departments filter below; this
            single pick shows there only when a card has set it, to see and clear. */}
        {!dept && (!noDispatchTarget || !!filter.dept) && (
        <SingleSelectFilter
          label="Department"
          allLabel="All departments"
          // A Spare has no drawing, bought-out items or QC documents to chase.
          options={DEPT_FILTER_KEYS.filter(
            (k) =>
              !(filter.types.length > 0 && filter.types.every((t) => t.toLowerCase() === "spare")) ||
              !["drawing", "purchase", "quality"].includes(k)
          ).map((k) => ({ value: k, label: DEPT_FILTER_LABELS[k] }))}
          selected={filter.dept}
          onChange={(next) => {
            // A status is one department's word; keep it only if the new
            // department has it too. Sign-off belongs to a department, so it
            // goes when the department does.
            const status = next
              ? filter.deptStatuses.filter((s) => statusesFor(next as DeptFilterKey).includes(s))
              : [];
            const keepsTarget =
              next && next !== "dispatch" && DEPT_VIEWS[next as DeptFilterKey].hasTarget;
            // The Orders list keeps them whatever the department.
            const keepsPayment = !dept || (!!next && PAYMENT_FILTER_DEPTS.includes(next));
            const keepsBillMode = !dept || (!!next && BILL_MODE_FILTER_DEPTS.includes(next));
            setParams({
              dept: next,
              dstatus: status,
              pack: next === "planning" ? filter.packingStatuses : null,
              pterm: keepsPayment ? filter.paymentTerms : null,
              bmode: keepsBillMode ? filter.billModes : null,
              signoff: next ? filter.signOff : null,
              datefield:
                filter.dateField === "dept_target" && !keepsTarget
                  ? null
                  : filter.dateField === "dispatch_target"
                    ? null
                    : filter.dateField,
            });
          }}
        />
        )}
        {/* Any of several statuses — "Partial ready" and "Fully ready" together. */}
        {extraFilters}
        {activeDept && !noStatusFilter && (
          <MultiSelectFilter
            label="Status"
            allLabel="Any status"
            // Dispatch's own page lists only SOs that have reached it: no "Not at Dispatch yet".
            options={statusesFor(activeDept, filter.types).filter((s) => !(dept === "dispatch" && s === NOT_AT_DISPATCH))}
            selected={filter.deptStatuses}
            onChange={(next) => setParams({ dstatus: next })}
            // Planning: whether a ready EC is packed yet, on the same EC.
            group={
              activeDept === "planning"
                ? {
                    heading: "Assembly & Packing",
                    // A Pump SO's own Assembly and Packing statuses; a Spare's, packed or not.
                    options: planningPackingOptions(filter.types),
                    selected: filter.packingStatuses,
                    onChange: (next) => setParams({ pack: next }),
                  }
                : undefined
            }
          />
        )}
        {/* Dispatch: the SO's stage in Invoice → Dispatch → Docket & LR. */}
        {dept === "dispatch" && (
          <MultiSelectFilter
            label="Stage"
            allLabel="Any stage"
            options={DISPATCH_STAGES}
            selected={filter.dispatchStages}
            onChange={(next) => setParams({ dstage: next })}
          />
        )}
        {/* The departments that work an SO Central Visibility may hold: why it holds them. */}
        {dept && CV_HOLD_REASON_FILTER_DEPTS.includes(dept) && (
          <MultiSelectFilter
            label="CV hold reason"
            allLabel="Any reason"
            options={HOLD_REASON_FILTER_OPTIONS}
            selected={filter.holdReasons}
            onChange={(next) => setParams({ hreason: next })}
          />
        )}
        {/* The Orders list, Pump: base plate and wooden box, as Assembly & Packing reads them. */}
        {ordersPage && kindToggle === "pump" && (
          <>
            <MultiSelectFilter
              label="Base plate"
              allLabel="Any base plate"
              options={BASE_PLATE_FILTER}
              selected={filter.basePlate ?? []}
              onChange={(next) => setParams({ bp: next })}
            />
            <MultiSelectFilter
              label="Wooden box"
              allLabel="Any wooden box"
              options={WOODEN_BOX_FILTER}
              selected={filter.woodenBox ?? []}
              onChange={(next) => setParams({ wb: next })}
            />
            <MultiSelectFilter
              label="Alignment"
              allLabel="Any alignment"
              options={ALIGNMENT_STATUSES}
              selected={filter.alignment ?? []}
              onChange={(next) => setParams({ aln: next })}
            />
          </>
        )}
        {/* Dispatch: where Proforma Invoice and Accounts have got to on the SO. */}
        {dept === "dispatch" && (
          <>
            <MultiSelectFilter
              label="PI status"
              allLabel="Any PI status"
              options={statusesFor("billing")}
              selected={filter.piStatuses ?? []}
              onChange={(next) => setParams({ pist: next })}
            />
            <MultiSelectFilter
              label="Accounts status"
              allLabel="Any Accounts status"
              options={statusesFor("accounts")}
              selected={filter.accountsStatuses ?? []}
              // Kept apart by "|": a status can hold a comma.
              onChange={(next) => setParams({ acst: next.length ? next.join("|") : null })}
            />
          </>
        )}
        {/* Packing: its 24-hour TAT, aligned to packed (pump lots). */}
        {dept === "assembly" && stage === "packing" && <PackingTatFilter filter={filter} setParams={setParams} />}
        {/* Assembly: Alignment's TAT, by the To Be Dispatch Date − 1 working day (pump lots). */}
        {dept === "assembly" && stage === "assembly" && <AlignmentTatFilter filter={filter} setParams={setParams} />}
        {/* Dispatch: its 24-hour TAT, packed to dispatched. */}
        {dept === "dispatch" && <DispatchTatFilter filter={filter} setParams={setParams} />}
        {/* Dispatch, and the queues with a Dispatch Status column: why Dispatch holds an SO (its status Hold). */}
        {dept && DISPATCH_HOLD_REASON_FILTER_DEPTS.includes(dept) && (
          <MultiSelectFilter
            label="Dispatch hold reason"
            allLabel="Any reason"
            options={DISPATCH_HOLD_REASONS}
            selected={filter.dispatchHoldReasons ?? []}
            // Kept apart by "|": a reason can hold a comma.
            onChange={(next) => setParams({ dhreason: next.length ? next.join("|") : null })}
          />
        )}
        {/* Billing, Purchase, Quality, Planning, Assembly & Packing, Accounts: where Dispatch has got to on the SO. */}
        {dept && DISPATCH_STATUS_FILTER_DEPTS.includes(dept) && (
          <MultiSelectFilter
            label="Dispatch status"
            allLabel="Any dispatch status"
            options={statusesFor("dispatch")}
            selected={filter.dispatchStatuses}
            onChange={(next) => setParams({ dispst: next })}
          />
        )}
        {/* Billing and Accounts: how the SO is paid. */}
        {(!dept || (activeDept && PAYMENT_FILTER_DEPTS.includes(activeDept))) && (
          <MultiSelectFilter
            label="Payment terms"
            allLabel="Any terms"
            options={PAYMENT_TERM_FILTER_OPTIONS}
            selected={filter.paymentTerms}
            onChange={(next) => setParams({ pterm: next })}
          />
        )}
        {/* Billing, Accounts, Planning, Assembly & Packing and Dispatch: how the SO is billed. */}
        {(!dept || (activeDept && BILL_MODE_FILTER_DEPTS.includes(activeDept))) && (
          <MultiSelectFilter
            label="Bill mode"
            allLabel="Any mode"
            options={dept ? DEPT_BILL_MODE_FILTER_OPTIONS : BILL_MODE_FILTER_OPTIONS}
            selected={filter.billModes}
            onChange={(next) => setParams({ bmode: next })}
          />
        )}
        {/* Every page: Project or Regular order. */}
        <MultiSelectFilter
          label="SO category"
          allLabel="Any category"
          options={SO_CATEGORY_FILTER_OPTIONS}
          selected={filter.categories}
          onChange={(next) => setParams({ socat: next })}
        />
        {/* The Dashboard: Accounts' payment status. */}
        {!dept && !ordersPage && (
          <MultiSelectFilter
            label="Payment status"
            allLabel="Any payment status"
            options={PAYMENT_STATUS_FILTER_OPTIONS}
            selected={filter.paymentStatuses}
            onChange={(next) => setParams({ pstat: next })}
          />
        )}
        {/* The orders list (its column filters it too) and Accounts: the SO's own Order Status. */}
        {(noDispatchTarget || dept === "accounts") && (
          <MultiSelectFilter
            label="Order status"
            allLabel="Any"
            options={ORDER_STATUS_OPTIONS}
            selected={filter.orderStatuses}
            onChange={(next) => setParams({ ost: next })}
          />
        )}
        {/* The orders list: statuses in several departments at once. */}
        {noDispatchTarget && (
          <DeptStatusMultiFilter
            value={filter.deptStatusMulti}
            spareOnly={filter.types.length > 0 && filter.types.every((t) => t.toLowerCase() === "spare")}
            types={filter.types}
            onChange={(next) => setParams({ dsm: serializeDeptStatusMulti(next) })}
          />
        )}
        {/* Accounts' Hold / Clear on the SO: every department and the Orders list. */}
        {(
          <MultiSelectFilter
            label="Accounts hold"
            allLabel="Hold or clear"
            options={["Hold", "Clear", NOT_SET]}
            selected={filter.accountsHold}
            onChange={(next) => setParams({ ahold: next })}
          />
        )}
        {/* …and in Accounts, why it holds them. */}
        {dept === "accounts" && (
          <>
            <MultiSelectFilter
              label="Hold reason"
              allLabel="Any reason"
              options={[...new Set([...acctReasons, ...filter.accountsHoldReasons])]}
              selected={filter.accountsHoldReasons}
              // Kept apart by "|": a reason can hold a comma.
              onChange={(next) => setParams({ areason: next.length ? next.join("|") : null })}
            />
          </>
        )}
        {/* Every page: a new version made of the SO (v1 on), or still on v0. */}
        <SingleSelectFilter
          label="Amended"
          allLabel="Any"
          options={[
            { value: "yes", label: "Amended" },
            { value: "no", label: "Not amended" },
          ]}
          selected={filter.versioned ?? null}
          onChange={(next) => setParams({ ver: next })}
        />
        {/* Every department: Central Visibility's Clear / Hold on the SO. */}
        {dept && (
          <MultiSelectFilter
            label="CV clearance"
            allLabel="Clear or hold"
            options={CLEARANCE_FILTER_OPTIONS}
            selected={filter.clearance}
            onChange={(next) => setParams({ clear: next })}
          />
        )}
        {/* The orders list: Central Visibility's clearance, and why SOs are held. */}
        {noDispatchTarget && (
          <>
            <MultiSelectFilter
              label="Clearance"
              allLabel="Any clearance"
              options={CLEARANCE_FILTER_OPTIONS}
              selected={filter.clearance}
              onChange={(next) => setParams({ clear: next })}
            />
            <MultiSelectFilter
              label="Hold reason"
              allLabel="Any reason"
              options={HOLD_REASON_FILTER_OPTIONS}
              selected={filter.holdReasons}
              onChange={(next) => setParams({ hreason: next })}
            />
            {/* SO Sent to PPC: its date entered, or blank (No). */}
            <SingleSelectFilter
              label="Sent to PPC"
              allLabel="Any"
              options={[
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ]}
              selected={filter.sentPpc ?? null}
              onChange={(next) => setParams({ ppc: next })}
            />
            {/* Central Visibility's 24-hour TAT: Sent to Operation to Sent to PPC. */}
            <MultiSelectFilter
              label="Central TAT (24h)"
              allLabel="Any"
              options={CV_TAT_FILTERS.map((t) => t.label)}
              selected={(filter.cvTat ?? []).map((v) => CV_TAT_FILTERS.find((t) => t.value === v)?.label ?? v)}
              onChange={(next) => setParams({ cvtat: CV_TAT_FILTERS.filter((t) => next.includes(t.label)).map((t) => t.value) })}
            />
          </>
        )}
        {/* The Dashboard: one of the SO's own fields, filled or pending. */}
        {!dept && !ordersPage && (
          <>
            <SingleSelectFilter
              label="Field"
              allLabel="Any field"
              options={FIELD_FILTER_FIELDS.map((f) => ({ value: f.column, label: f.label }))}
              selected={filter.field?.column ?? null}
              onChange={(next) =>
                setParams({ field: next, fstate: next ? (filter.field?.state ?? "pending") : null })
              }
            />
            <SingleSelectFilter
              label="Is"
              allLabel="Pending"
              showDefault
              disabled={!filter.field}
              options={FIELD_STATES.filter((s) => s.value !== "pending").map((s) => ({ value: s.value, label: s.label }))}
              selected={filter.field?.state === "filled" ? "filled" : null}
              onChange={(next) => setParams({ fstate: next ?? "pending" })}
            />
          </>
        )}
        {SIGN_OFF_ENABLED && (
        <SingleSelectFilter
          label="Completion"
          allLabel="Any"
          disabled={!activeDept}
          options={SIGN_OFF_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          selected={filter.signOff}
          onChange={(next) => setParams({ signoff: next })}
        />
        )}
        {/* Past its own target with work outstanding — only meaningful for a
            department that works to a date. */}
        {activeDept && hasTarget && activeDept !== "dispatch" && !(dept && CARD_FILTERED_DEPTS.includes(dept)) && (
          <button
            type="button"
            onClick={() => setParams({ overdue: filter.overdue ? null : "1" })}
            aria-pressed={filter.overdue}
            className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
              filter.overdue
                ? "border-danger-border bg-danger-bg text-danger"
                : "border-input-border text-foreground hover:bg-background"
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            Overdue only
          </button>
        )}
        {/* Every department and the Orders list: only the SOs on hold (Central, Accounts or Dispatch). */}
        {!(dept && CARD_FILTERED_DEPTS.includes(dept)) && (
        <button
          type="button"
          onClick={() => setParams({ hold: filter.onHold ? null : "1" })}
          aria-pressed={filter.onHold}
          className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
            filter.onHold
              ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              : "border-input-border text-foreground hover:bg-background"
          }`}
        >
          <PauseCircle className="h-3.5 w-3.5" />
          On hold
        </button>
        )}
        {/* The Dashboard: only the SOs sent to Billing alone. */}
        {!dept && !ordersPage && (
          <button
            type="button"
            onClick={() => setParams({ ob: filter.onlyBilling ? null : "1" })}
            aria-pressed={filter.onlyBilling}
            className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
              filter.onlyBilling
                ? "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                : "border-input-border text-foreground hover:bg-background"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            Only billing
          </button>
        )}
        {/* Planning's Pump view: the pump's type and model. */}
        {dept === "planning" && /pump/i.test(filter.types.join(",")) && (
          <>
            <MultiSelectFilter
              label="Pump type"
              allLabel="Any pump type"
              options={options.pumpTypes}
              selected={filter.pumpTypes}
              onChange={(next) => setParams({ ptype: next.length ? next.join("|") : null })}
            />
            <MultiSelectFilter
              label="Model"
              allLabel="Any model"
              options={options.models}
              selected={filter.models}
              searchable
              selectAll
              onChange={(next) => setParams({ model: next.length ? next.join("|") : null })}
            />
            <MultiSelectFilter
              label="Internal model"
              allLabel="Any internal model"
              options={options.internalModels}
              selected={filter.internalModels}
              searchable
              selectAll
              onChange={(next) => setParams({ imodel: next.length ? next.join("|") : null })}
            />
          </>
        )}
        {/* Planning, Assembly & Packing, the Orders list: a lot packed but on no packing slip. */}
        {(!dept || dept === "planning" || dept === "assembly") && (
          <button
            type="button"
            onClick={() => setParams({ noslip: filter.noSlip ? null : "1" })}
            aria-pressed={filter.noSlip}
            className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
              filter.noSlip
                ? "border-rose-500/40 bg-rose-500/10 text-rose-700"
                : "border-input-border text-foreground hover:bg-background"
            }`}
          >
            <PackageX className="h-3.5 w-3.5" />
            Packed, no slip
          </button>
        )}
        <SingleSelectFilter
          label="Date"
          showDefault
          active={!!(filter.from || filter.to)}
          allLabel={
            dept === "planning"
              ? "Readiness date"
              : dept === "assembly" && stage
                ? stage === "assembly" ? "Assembly plan date" : "Packing plan date"
              : dept
                ? hasTarget
                  ? targetLabel
                  : "SO date"
                : noDispatchTarget
                  ? "SO date"
                  : "Dispatch target"
          }
          // A department has no use for somebody else's target; inside its own
          // queue it keeps its own, the order's own dates, and when work was
          // completed. Elsewhere "Target date" appears only once a department
          // is chosen — and only one that works to a date — since otherwise it
          // names no column at all.
          options={ORDER_DATE_FIELDS.filter((f) => {
            // Assembly's page or Packing's: its own dates only.
            if (stage && dept === "assembly" && !STAGE_DATE_FIELDS[stage].includes(f.value)) return false;
            // Completion dates come from sign-offs, which are switched off.
            if (f.value === "completed_on") return SIGN_OFF_ENABLED;
            // Planning reads by its readiness date, not a target.
            if (f.value === "dept_target") return deptTarget && activeDept !== "planning";
            // Assembly & Packing, Billing and Dispatch work from Planning's readiness date too.
            if (f.value === "readiness")
              return !dept || ["planning", "assembly", "billing", "dispatch"].includes(activeDept ?? "");
            // A dispatch's Dispatch Date: Dispatch's and the Orders list's.
            if (f.value === "dispatch_date") return ordersPage || activeDept === "dispatch";
            // An invoice's Invoice Date: Dispatch's.
            if (f.value === "invoice_date") return activeDept === "dispatch";
            // Central Visibility's To Be Dispatch Date: Planning's, Assembly's and Packing's.
            if (f.value === "to_be_dispatch") return !dept || ["planning", "assembly"].includes(activeDept ?? "");
            // Assembly & Packing's planned assembly date and the day assembled (pump lots): theirs and Planning's.
            if (f.value === "assembly_plan" || f.value === "assembly_actual") return !dept || ["planning", "assembly"].includes(activeDept ?? "");
            // A pump lot's alignment days: Assembly & Packing's and Quality's.
            if (f.value === "alignment_plan" || f.value === "alignment_actual") return !dept || ["assembly", "quality"].includes(activeDept ?? "");
            // Assembly & Packing's planned packing date.
            if (f.value === "packing" || f.value === "packing_actual") return !dept || ["planning", "assembly", "dispatch"].includes(activeDept ?? "");
            // Drawing's own readiness date.
            if (f.value === "drg_readiness") return !dept || activeDept === "drawing";
            // When the SO was sent to Operation: Drawing's.
            if (f.value === "sent_ops") return activeDept === "drawing";
            // The client's PO date: Drawing's, and the Orders list's.
            if (f.value === "po_date") return ordersPage || activeDept === "drawing";
            // An FR's complaint date: the Orders list's.
            if (f.value === "complaint_date") return ordersPage;
            // Purchase's bought-out items: when each is expected.
            if (f.value === "boi_expected") return !dept || activeDept === "purchase";
            // When a payment was confirmed: Accounts', Dispatch's and Proforma Invoice's.
            if (f.value === "payment_confirmed") return !dept || ["accounts", "dispatch", "billing"].includes(activeDept ?? "");
            if (f.value === "dispatch_target") return !dept && !noDispatchTarget;
            return true;
          }).map((f) => ({
            value: f.value,
            label: f.value === "dept_target" ? targetLabel : f.label,
          }))}
          selected={filter.dateField}
          onChange={(next) => {
            const fallback =
              dept === "assembly"
                ? (stage ? STAGE_DATE_FIELDS[stage][0] : "packing")
                : dept === "planning"
                ? "readiness"
                : dept === "drawing"
                ? "drg_readiness"
                : dept
                  ? hasTarget
                    ? "dept_target"
                    : "so_date"
                  : noDispatchTarget
                    ? "so_date"
                    : "dispatch_target";
            setParams({ datefield: next === fallback ? null : next });
          }}
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          From
          <input
            type="date"
            value={filter.from ?? ""}
            max={filter.to ?? undefined}
            onChange={(e) => setParams({ from: e.target.value || null })}
            className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          To
          <input
            type="date"
            value={filter.to ?? ""}
            min={filter.from ?? undefined}
            onChange={(e) => setParams({ to: e.target.value || null })}
            className="h-8 rounded-lg border border-input-border bg-surface px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          />
        </label>
        </>
        )}
        {filtered && (
          <>
            <button
              type="button"
              onClick={() => setParams(Object.fromEntries([...FILTER_KEYS, ...extraKeys].map((k) => [k, null])))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-input-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-background"
            >
              <X className="h-3.5 w-3.5" />
              Clear all
            </button>
            <span className="ml-auto text-xs text-muted">
              <span className="font-semibold text-foreground">{total}</span> matching{" "}
              {total === 1 ? "order" : "orders"}
            </span>
          </>
        )}
        {orderInHand !== undefined && (
          <span className={`${filtered ? "" : "ml-auto "}inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-primary/40 bg-primary/[0.06] px-2.5 text-[13px]`}>
            <span className="text-muted">Cumulative order in hand:</span>
            <span className="font-semibold tabular-nums text-foreground">
              {orderInHand.toLocaleString("en-IN", { maximumFractionDigits: 0 })} INR
            </span>
          </span>
        )}
      </div>
    </div>
    </>
  );
}

/**
 * Statuses in several departments at once, each department under its own
 * heading: "Planning: Fully ready" and "Billing: Pending" together. Any of a
 * department's ticked statuses; every department ticked.
 */
function DeptStatusMultiFilter({
  value: valueProp,
  spareOnly,
  types,
  onChange: onChangeProp,
}: {
  value: Partial<Record<ListDeptKey, string[]>>;
  /** A Spare has no drawing, bought-out items or QC documents — nor assembly. */
  spareOnly: boolean;
  types: string[];
  onChange: (next: Partial<Record<ListDeptKey, string[]>>) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Ticks show at once, not when the page reloads.
  const [value, setValue] = useShownValue(valueProp, JSON.stringify(valueProp));
  const onChange = (next: Partial<Record<ListDeptKey, string[]>>) => {
    setValue(next);
    onChangeProp(next);
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const depts = LIST_DEPT_KEYS.filter((k) => !spareOnly || !["drawing", "purchase", "quality", "assembly"].includes(k));
  const picked = Object.entries(value).filter(([, v]) => v?.length) as [ListDeptKey, string[]][];
  // The departments opened to show their statuses: those with a status ticked, to start.
  const [opened, setOpened] = useState<ListDeptKey[]>(() => picked.map(([d]) => d));
  const summary = picked.length === 0 ? "Any" : picked.map(([d, v]) => `${LIST_DEPT_LABELS[d]}: ${v.join(", ")}`).join(" · ");
  const count = picked.reduce((n, [, v]) => n + v.length, 0);
  function toggle(dept: ListDeptKey, status: string) {
    const cur = value[dept] ?? [];
    const next = cur.includes(status) ? cur.filter((s) => s !== status) : [...cur, status];
    onChange({ ...value, [dept]: next });
  }
  function toggleOpen(dept: ListDeptKey) {
    setOpened((o) => (o.includes(dept) ? o.filter((d) => d !== dept) : [...o, dept]));
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Departments filter"
        title={summary}
        className={filterChip(picked.length > 0)}
      >
        <span className={picked.length ? "font-medium" : ""}>Departments</span>
        {count > 0 && <FilterCount n={count} />}
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1.5 max-h-[28rem] w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-card-border bg-surface p-2 shadow-lg">
          <div className="mb-1 flex items-center justify-between gap-2 px-1.5 pb-1.5">
            <p className="text-[11px] text-muted">Pick departments and their statuses · an SO must match every department picked</p>
            {picked.length > 0 && (
              <button
                type="button"
                onClick={() => onChange({})}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
          <div className="space-y-1">
            {depts.map((dept) => {
              const sel = value[dept] ?? [];
              const isOpen = opened.includes(dept) || sel.length > 0;
              return (
                <div key={dept} className={`rounded-lg border ${sel.length ? "border-primary/40 bg-primary/[0.04]" : "border-card-border"}`}>
                  <button
                    type="button"
                    onClick={() => toggleOpen(dept)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-foreground"
                  >
                    <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform ${isOpen ? "" : "-rotate-90"}`} />
                    <span className="flex-1">{LIST_DEPT_LABELS[dept]}</span>
                    {sel.length > 0 && (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">{sel.length}</span>
                    )}
                  </button>
                  {isOpen && (
                    <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
                      {listStatusesFor(dept, types).map((status) => {
                        const on = sel.includes(status);
                        return (
                          <button
                            key={status}
                            type="button"
                            onClick={() => toggle(dept, status)}
                            aria-pressed={on}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                              on
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input-border text-foreground hover:bg-background"
                            }`}
                          >
                            {on && <Check className="h-3 w-3" />}
                            {status}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** All, Spare or Pump: the SOs of either kind, or both. */
function OrderTypeToggle({ value, onChange }: { value: "all" | "spare" | "pump"; onChange: (v: "all" | "spare" | "pump") => void }) {
  return (
    <div role="group" aria-label="All, Spare or Pump" className="inline-flex h-8 rounded-lg border border-input-border p-0.5">
      {(["all", "spare", "pump"] as const).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => value !== k && onChange(k)}
          className={`rounded-md px-2.5 text-[13px] font-semibold transition-colors ${
            value === k ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"
          }`}
        >
          {k === "all" ? "All" : k === "spare" ? "Spare" : "Pump"}
        </button>
      ))}
    </div>
  );
}

/** Dispatch's 24-hour TAT filter (packed to dispatched): the Orders list and Dispatch's own. */
function DispatchTatFilter({ filter, setParams }: { filter: { dispatchTat?: string[] }; setParams: ReturnType<typeof useUrlTable>["setParams"] }) {
  return (
    <MultiSelectFilter
      label="Dispatch TAT (24h)"
      allLabel="Any"
      options={DISPATCH_TAT_FILTERS.map((t) => t.label)}
      selected={(filter.dispatchTat ?? []).map((v) => DISPATCH_TAT_FILTERS.find((t) => t.value === v)?.label ?? v)}
      onChange={(next) => setParams({ dtat: DISPATCH_TAT_FILTERS.filter((t) => next.includes(t.label)).map((t) => t.value) })}
    />
  );
}

/** Alignment's TAT filter: a pump lot aligned by its SO's To Be Dispatch Date − 1 working day. */
function AlignmentTatFilter({ filter, setParams }: { filter: { alignmentTat?: string[] }; setParams: ReturnType<typeof useUrlTable>["setParams"] }) {
  return (
    <MultiSelectFilter
      label="Alignment TAT"
      allLabel="Any"
      options={ALIGNMENT_TAT_FILTERS.map((t) => t.label)}
      selected={(filter.alignmentTat ?? []).map((v) => ALIGNMENT_TAT_FILTERS.find((t) => t.value === v)?.label ?? v)}
      onChange={(next) => setParams({ atat: ALIGNMENT_TAT_FILTERS.filter((t) => next.includes(t.label)).map((t) => t.value) })}
    />
  );
}

/** Packing's 24-hour TAT filter: a Pump lot from alignment, a Spare lot from ready, to packed. */
function PackingTatFilter({ filter, setParams }: { filter: { packingTat?: string[]; types: string[] }; setParams: ReturnType<typeof useUrlTable>["setParams"] }) {
  const spare = spareOnly(filter.types);
  const options = PACKING_TAT_FILTERS.map((t) => ({ value: t.value, label: packingTatLabel(t.label, spare) }));
  return (
    <MultiSelectFilter
      label="Packing TAT (24h)"
      allLabel="Any"
      options={options.map((t) => t.label)}
      selected={(filter.packingTat ?? []).map((v) => options.find((t) => t.value === v)?.label ?? v)}
      onChange={(next) => setParams({ ptat: options.filter((t) => next.includes(t.label)).map((t) => t.value) })}
    />
  );
}

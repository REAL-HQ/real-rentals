import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { searchCars, searchRows, sortVehiclePl, vehicleTextMap, VEHICLE_PL_SORTS, type VehiclePlSort } from "@/lib/accounting-overview";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { tierAllows, type StaffTier } from "@/lib/roles";
import {
  ACCOUNTING_TITLE,
  EXPENSE_SUBTABS,
  REPORT_VIEWS,
  DEFAULT_REPORT_VIEW,
  accountingViewsFor,
  expenseSubtabsFor,
  overviewSource,
  resolveAccountingState,
  accountingViewReadsPnl,
  type AccountingView,
  type ExpenseSubtab,
  type ReportView,
} from "@/lib/accounting-nav";
import {
  accountingFilterSearch,
  activeFilterCount,
  filterSummary,
  filtersFor,
  kpiFilterKeys,
  listOnlyScope,
  periodDays,
  periodLabel,
  compactRange,
  readAccountingFilters,
  recordCount,
  resetFilters,
  type AccountingFilters,
} from "@/lib/accounting-filters";
import { cardTotalsThrough, periodRangeLine, managerKpis, ownerKpis, withLedgerTolls, withOperatingSplit } from "@/lib/accounting-kpis";
import { capitalCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";
import { LEDGER_EXTRA_CATEGORIES, LEDGER_SOURCE_OPTIONS } from "@/lib/accounting-expense-ledger";
import { activeFilterLabels, kpiCardStatus, pickListTotals, scopedKpis, type ListTotals } from "@/lib/accounting-kpi-scope";
import { EXPENSES_CHANGED_EVENT, notifyExpensesChanged } from "@/lib/expenses-changed-event";
import { EXPENSE_SORTS, type ExpenseSort } from "@/lib/accounting-expense-query";
import { REVENUE_SORTS, type RevenueSort } from "@/lib/accounting-revenue";
import { listExpensePage, listExpenseTollTotals, listExpenseVendors, type ExpensePage, type ExpensePageRow } from "@/lib/accounting-expenses.functions";
import type { RenterReimbursement } from "@/lib/renter-reimbursements.functions";
import { formatVehicleLabel } from "@/lib/vehicle-label";
import { OwnerPnlReport, downloadCsv, useOwnerPnlView, type CarPeriodControl, type PnlViewId } from "../OwnerPnlPanel";
import { NetGoalButton } from "./ByVehicleControls";
import { EarningsScopeFilters } from "./EarningsScopeFilters";
import { BREAKDOWN_GRAINS, breakdownGrain, breakdownGrainLabel, breakdownGrainSearch, earningsLeaveSearch, earningsPagePeriod, earningsPageScope, earningsPageSearch, earningsPageWindow, withPageBar, withPageMode, withPageMonth, withPageWeek, withPageWeekYear, withPageYear, type BreakdownGrain, type EarningsPageScope } from "@/lib/earnings-page-scope";
import { breakdownNoun, breakdownRows } from "@/lib/earnings-breakdown";
import { earningsWeekOptionsForYear } from "@/lib/earnings-week";
import { ProfitAndLoss, useExpenseVehicles, useVehiclePl } from "../ExpensesPanel";
import { FixedCostsPanel } from "../FixedCostsPanel";
import { FIXED_COSTS_COPY, NET_GOAL_PER_CAR } from "@/lib/fixed-costs";
import { ReimbursementForm, RenterReimbursements } from "../RenterReimbursements";
import { AccountingToolbar, FiltersButton, ONE_LINE_TOOLBAR, MoreMenu, SegmentPills, SummaryLine, ToolbarSearch } from "./AccountingToolbar";
import { AccountingFiltersForm, type FilterOptions } from "./AccountingFiltersForm";
import { KpiCards } from "./KpiCards";
import { EarningsHubHeader, kpisFromStatement } from "./EarningsHubHeader";
import { revenueRenterCount } from "@/lib/revenue-renters";
import { earningsHistorySearch, historyByRentalRows } from "@/lib/earnings-hub";
import { buildEarningsStatement, metricsScope, scopeTollCents, scopedClosedOverdueCents } from "@/lib/earnings-metrics";
import { earningsPageReadWindow, earningsWeekYearChoices, earningsYearChoices, isAheadScope } from "@/lib/earnings-page-scope";
import { aheadKpiFigures, lookaheadView } from "@/lib/earnings-lookahead";
import { useEarningsOutlook } from "@/lib/use-earnings-outlook";
import { selectRevenue } from "@/lib/accounting-revenue";
import { useEasternDay } from "@/hooks/use-eastern-day";
import { RevenueLedger, revenueRowsFromLines, type RevenueParams } from "./RevenueLedger";
import { revenueSpanOf } from "@/lib/week-calendar";
import { WeekCalendarPanel } from "./WeekCalendar";
import { FleetPerformancePanel } from "./FleetPerformancePanel";
import { PricingPanel } from "./PricingPanel";
import { VehicleRoiPanel } from "./VehicleRoiPanel";
import { TaxPanel } from "./TaxPanel";
import { MonthlyFixedCard } from "./MonthlyFixedCard";
import { withoutVehiclePurchaseExpenses } from "@/lib/earnings-operating";
import { PaymentsPanel } from "../PaymentsPanel";
import { ChargesPanel } from "../ChargesPanel";
import { supabase } from "@/integrations/supabase/client";
import { DepositsLedgerPanel } from "../DepositsLedgerPanel";
import { DEPOSITS_LEDGER_ENABLED } from "@/lib/deposits-ledger-flag";
import { OWNER_PNL_ENABLED } from "@/lib/owner-pnl-flag";
import { ExpenseLedger, ledgerRows, type LedgerParams } from "./ExpenseLedger";
import { ExpensesByCategory } from "./ExpensesByCategory";
import { AddExpenseModal } from "./AddExpenseModal";
import { ExpenseDetailsModal } from "./ExpenseDetailsModal";
import { ReimbursementDetails } from "./ReimbursementDetails";
import { LEDGER_COLUMNS, REIMBURSEMENT_COLUMNS, REVENUE_COLUMNS, useColumnVisibility } from "./columns";
import { EXPENSE_CATEGORY_OPTIONS, INCOME_SOURCE_OPTIONS, RECEIPT_STATUS_OPTIONS, REIMBURSEMENT_METHOD_OPTIONS, REVENUE_STATUS_OPTIONS, expenseCategoryLabel } from "./labels";
import { downloadText, printRows, toCsv, type TableRows } from "./TableBits";
import { pillExportName } from "@/lib/earnings-pill-export";
import { useMoneyRefreshTick, useShownPair } from "@/lib/money-refresh";
import { hideInsuranceNames } from "@/lib/insurance-labels";

export type AccountingSearchProps = {
  view?: string; sub?: string; report?: string; section?: string; add?: string;
  period?: string; span?: string; em?: string; ey?: string; ew?: string; grain?: string; vmonth?: string; vyear?: string; vcar?: string; vview?: string; vdate?: string; vday?: string; from?: string; through?: string; car?: string; renter?: string; source?: string; cat?: string;
  vendor?: string; status?: string; q?: string; sort?: string; dir?: string; page?: string;
  filter?: string; manual?: string; id?: string; paymentId?: string; rentalId?: string;
};

/** Reimbursements list rows plus a Total, for Export CSV and Print. */
/** Manager Overview rows for Export CSV and Print: the listed (searched, sorted) cars plus their Total. */
export function vehiclePlRows(rows: readonly { label: string; revenue: number; expenses: number; maintenance: number; net: number; days_on_rent: number }[]): TableRows {
  const c = (n: number) => Math.round(n * 100);
  const t = rows.reduce((a, r) => ({ revenue: a.revenue + c(r.revenue), expenses: a.expenses + c(r.expenses), maintenance: a.maintenance + c(r.maintenance), net: a.net + c(r.net), days: a.days + r.days_on_rent }), { revenue: 0, expenses: 0, maintenance: 0, net: 0, days: 0 });
  return [
    ["Vehicle", "Revenue", "Expenses", "Maintenance", "Profit", "Days Rented"],
    ...rows.map((r) => [r.label, r.revenue.toFixed(2), r.expenses.toFixed(2), r.maintenance.toFixed(2), r.net.toFixed(2), r.days_on_rent]),
    ["Total", (t.revenue / 100).toFixed(2), (t.expenses / 100).toFixed(2), (t.maintenance / 100).toFixed(2), (t.net / 100).toFixed(2), t.days],
  ];
}

export function reimbursementRows(rows: RenterReimbursement[]): TableRows {
  const total = rows.reduce((s, r) => s + Math.round(r.amount * 100), 0);
  return [
    ["Date", "Renter", "Vehicle", "Reason", "Method", "Reference", "Amount", "Attachments"],
    ...rows.map((r) => [r.paid_on, r.renter_name, r.vehicle_label ?? "", r.reason_label, r.method_label, r.reference ?? "", r.amount.toFixed(2), r.receipt_url ? "1" : "0"]),
    ["Total", "", "", "", "", "", (total / 100).toFixed(2), ""],
  ];
}

/** Vendor choices for the expense modals, read once when one opens. */
function useExpenseVendorOptions(enabled: boolean): { id: string; name: string }[] {
  const read = useServerFn(listExpenseVendors);
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!enabled || loaded) return;
    setLoaded(true);
    read().then(setVendors).catch(() => setVendors([]));
  }, [enabled, loaded, read]);
  return vendors;
}

/**
 * Accounting (Dolmar t870u, laid out per t874u): header tabs, three KPI cards,
 * ONE toolbar (section pills left; search, Filters and the three-dot menu
 * right), a muted summary line, then the section. No page-level Add button:
 * Add Expense and Add Reimbursement come from the global Add menu (add=1).
 * Every piece of state is in the URL. Panels gate on the real tier; every
 * server function keeps its own role check.
 */
export function AccountingPanel({ tier, search, reservationDepositEnabled = false }: { tier: StaffTier | null; search: AccountingSearchProps; reservationDepositEnabled?: boolean }) {
  const navigate = useNavigate();
  const state = resolveAccountingState(search, tier);
  const source = overviewSource(tier);
  // The ET day drives every period read: cards, Overview, Revenue, Ledger and
  // the week all move to the new day together (Dolmar t909u, Dec 1 2026).
  const day = useEasternDay();
  const dayNow = useMemo(() => new Date(`${day}T12:00:00-05:00`), [day]);
  const ownerOverview = state.view === "overview" && source === "owner_pnl" && tierAllows(tier, "owner");
  const collectedView = state.view === "payments" && search.sub === "collected" && tierAllows(tier, "owner") && OWNER_PNL_ENABLED;
  const paymentsOps = state.view === "payments" && !collectedView;
  const depositsOn = DEPOSITS_LEDGER_ENABLED || reservationDepositEnabled;
  // Earnings > Overview has ONE filter bar (Dolmar, Dec 8 2026): Vehicle, Month and Year, read straight
  // from the URL. It is the period and the vehicle for the headline, the chart, the cards and every
  // report below, so nothing on the page can be on a different period. Old links map to a month or a year.
  const pageScope = useMemo<EarningsPageScope>(
    () => earningsPageScope({ em: search.em, ey: search.ey, ew: search.ew, car: search.car, period: search.period, from: search.from, through: search.through, vmonth: search.vmonth, vyear: search.vyear, vview: search.vview, vdate: search.vdate, vday: search.vday, vcar: search.vcar }, day),
    [search.em, search.ey, search.ew, search.car, search.period, search.from, search.through, search.vmonth, search.vyear, search.vview, search.vdate, search.vday, search.vcar, day],
  );
  const pageWindow = useMemo(() => earningsPageWindow(pageScope, day), [pageScope, day]);
  // A month or year that has not started is a look-ahead period (earnings-lookahead.ts): the page reads the
  // current month for its cars and fixed costs, zeroes what was recorded and shows the projections.
  const ownerAhead = ownerOverview && isAheadScope(pageScope, day);
  const ownerFuture = ownerOverview && !pageWindow && !ownerAhead;
  const readWindow = ownerAhead ? earningsPageReadWindow(pageScope, day) : pageWindow;
  const urlFilters = readAccountingFilters(search);
  const filters: AccountingFilters = ownerOverview
    ? {
      ...urlFilters,
      vehicleId: pageScope.vehicleId,
      ...(readWindow?.preset === "custom" ? { period: "custom" as const, from: readWindow.from, through: readWindow.through }
        : readWindow ? { period: "all_time" as const, from: "", through: "" }
        : { period: "custom" as const, from: "", through: "" }),
    }
    : urlFilters;
  const q = search.q ?? "";
  const keys = filtersFor({ view: state.view, sub: state.view === "payments" ? (search.sub ?? null) : state.sub }, source);
  const kpiKeys = kpiFilterKeys(state, source);
  // Payments, Performance, Pricing and ROI show no P&L cards, toolbar or report, so they never start the
  // P&L read (live Stripe charges, invoice payments and fees for the URL period) or the toll totals read.
  // Those reads used to run on every Earnings tab and slowed the tab's own reads (Dolmar t1527u, Jan 1 2027).
  const pnlOnView = accountingViewReadsPnl(state.view, paymentsOps);
  const ledgerView = state.view === "expenses" && (state.sub ?? "ledger") === "ledger";
  // Ticket and Fees are ledger categories. Owner P&L has no such expense category.
  const ledgerOnlyCategory = ledgerView && (filters.category === "ticket" || filters.category === "fees");
  const days = periodDays(filters, dayNow);
  const [refreshKey, setRefreshKey] = useState(0);
  const [chargesCount, setChargesCount] = useState(0);
  useEffect(() => {
    if (state.view !== "payments") return;
    void supabase.from("toll_charges").select("id", { count: "exact", head: true }).in("status", ["new", "assigned"]).then(({ count }) => setChargesCount(count ?? 0));
  }, [state.view, refreshKey]);
  const firstDay = useRef(day);
  useEffect(() => {
    if (firstDay.current === day) return;
    firstDay.current = day;
    setRefreshKey((n) => n + 1);
  }, [day]);
  const vehicles = useExpenseVehicles();
  const vehicleText = useMemo(() => vehicleTextMap(vehicles as never), [vehicles]);

  const go = useCallback((patch: Record<string, string | undefined>, replace = false) => {
    void navigate({ to: "/admin", resetScroll: false, search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }), replace } as never);
  }, [navigate]);
  // A bar control writes `em` / `ey` / `car` and clears every retired period key.
  const setPageScope = (next: EarningsPageScope) => go({ ...earningsPageSearch(next, day), page: undefined }, true);
  const pagePeriod = useMemo(() => earningsPagePeriod(pageScope, day), [pageScope, day]);
  const grain: BreakdownGrain = breakdownGrain(search.grain, pageScope);
  // Each filter lives in one place (Dolmar, Dec 8 2026). On the Owner Overview the period and the vehicle are the
  // Vehicle, Month and Year controls above the chart, so the Filters popover and its badge leave them out there:
  // the badge used to read 1 on every visit because the hub always writes a custom period.
  const popoverKeys = ownerOverview ? keys.filter((key) => key !== "period" && key !== "vehicle") : keys;
  const resetListState = { page: undefined, sort: undefined, dir: undefined, status: undefined };

  // ---- the ONE financial read for cards + Overview (owner) or vehicle P&L (manager)
  const kpiOn = (key: string) => kpiKeys.includes(key as never);
  // Revenue, Expenses and Actual Net (this read) and Upcoming and Overdue (the outlook) refresh on one tick
  // and show together, so the cards never mix an old half with a new one (money-refresh.ts, t1113u).
  const moneyTick = useMoneyRefreshTick();
  // Off Overview, an open period (This Month, This Week, ...) reads through today only, like Overview:
  // an expense dated after today never reaches Revenue, Expenses or Profit early (t1160u).
  const ownerCap = !ownerOverview && days?.from && days.through && days.through > day && days.from <= day ? { from: days.from, through: day } : null;
  const ownerRead = useOwnerPnlView({
    preset: ownerCap ? "custom" : filters.period,
    from: ownerCap ? ownerCap.from : filters.from,
    through: ownerCap ? ownerCap.through : filters.through,
    vehicleId: kpiOn("vehicle") ? filters.vehicleId : "",
    driverId: kpiOn("renter") ? filters.renterId : "",
    source: kpiOn("source") ? filters.source : "",
    category: kpiOn("category") && !ledgerOnlyCategory ? filters.category : "",
    day,
    collectLines: true,
    refreshTick: moneyTick,
  }, source === "owner_pnl" && !ownerFuture && pnlOnView);
  const outlookLive = useEarningsOutlook(ownerOverview, day, moneyTick);
  const shownPair = useShownPair({ key: ownerRead.key, pnl: ownerRead.view, outlook: outlookLive.data }, ownerRead.refreshing || outlookLive.refreshing);
  const owner = { ...ownerRead, view: shownPair.pnl };
  // Overview operating figures leave vehicle purchase costs out. Expenses cards keep the raw P&L.
  const earningsView = ownerOverview && owner.view ? (ownerAhead ? lookaheadView(withoutVehiclePurchaseExpenses(owner.view)) : withoutVehiclePurchaseExpenses(owner.view)) : owner.view;
  const outlookRead = { ...outlookLive, data: shownPair.outlook };
  // By Vehicle follows the page's one filter bar: it shows the page read, for the page period and vehicle.
  const carPeriodOn = ownerOverview && state.report === "by_car";
  // The goal just saved shows at once; the re-read below then brings the same value back from the server.
  const [savedGoal, setSavedGoal] = useState<number | null>(null);
  const netGoal = savedGoal ?? earningsView?.fixed?.netGoal ?? NET_GOAL_PER_CAR;
  const onGoalSaved = (goal: number) => {
    setSavedGoal(goal);
    // The goal also feeds the reserve rule, so every open money read refreshes.
    notifyExpensesChanged();
  };
  const carPeriod: CarPeriodControl | undefined = carPeriodOn ? {
    view: ownerFuture ? null : earningsView,
    loading: owner.loading,
    problem: owner.problem ?? (owner.response?.status === "unavailable" ? owner.response.reason : null),
    // The page read is already narrowed to the selected vehicle.
    vehicleId: "",
    future: ownerFuture,
    ahead: ownerAhead,
    period: pagePeriod,
    today: day,
    fleetGoalCents: savedGoal == null ? null : Math.round(savedGoal * 100),
  } : undefined;
  const vplRead = useVehiclePl(days?.from ?? null, days?.through ?? null, source === "vehicle_pl" && pnlOnView);
  // Manager Overview leaves purchase costs out of Expenses and Profit. The Expenses tab keeps them.
  const vpl = source === "vehicle_pl" && state.view === "overview"
    ? {
      ...vplRead,
      rows: vplRead.rows.map((row) => {
        const purchase = row.purchase ?? 0;
        return purchase ? { ...row, expenses: row.expenses - purchase, net: row.net + purchase } : row;
      }),
      totals: (() => {
        const purchase = vplRead.rows.reduce((sum, row) => sum + (row.purchase ?? 0), 0);
        return purchase ? { ...vplRead.totals, expenses: vplRead.totals.expenses - purchase, net: vplRead.totals.net + purchase } : vplRead.totals;
      })(),
    }
    : vplRead;
  const reimbursementsOn = state.view === "expenses" && state.sub === "reimbursements";
  const operatingCards = reimbursementsOn && owner.view ? withoutVehiclePurchaseExpenses(owner.view) : owner.view;
  const kpis = source === "owner_pnl" ? (operatingCards ? ownerKpis(operatingCards) : null) : source === "vehicle_pl" && !vpl.loading && !vpl.problem ? managerKpis(vpl.totals) : null;
  const kpiLoading = source === "owner_pnl" ? owner.loading : vpl.loading;
  // ---- list results, for the summary line and Previous / Next
  const [ledgerPage, setLedgerPage] = useState<ExpensePage | null>(null);
  const [revenueCount, setRevenueCount] = useState<number | null>(null);
  // Each list total is tagged with the params it was read for, so the cards
  // never pair one filter's list total with another filter's P&L.
  const [revenueTotal, setRevenueTotal] = useState<{ key: string; cents: number | null; count: number | null } | null>(null);
  const [ledgerTotal, setLedgerTotal] = useState<{ key: string; page: ExpensePage | null } | null>(null);
  const [reimbursementTotal, setReimbursementTotal] = useState<{ key: string; rows: RenterReimbursement[] | null } | null>(null);
  const listKeys = useRef({ revenue: "", ledger: "", reimbursements: "" });
  const [reimbursements, setReimbursements] = useState<RenterReimbursement[] | null>(null);

  // ---- modals
  const [adding, setAdding] = useState<null | "expense" | "reimbursement">(null);
  const [detail, setDetail] = useState<{ index: number; row: ExpensePageRow; edit: boolean } | null>(null);
  const vendorOptions = useExpenseVendorOptions(tierAllows(tier, "manager") && (adding === "expense" || !!detail));
  const [openReimbursement, setOpenReimbursement] = useState<number | null>(null);
  useEffect(() => {
    if (search.add !== "1") return;
    if (state.view === "payments") return;
    setAdding(state.view === "expenses" && state.sub === "reimbursements" ? "reimbursement" : "expense");
    go({ add: undefined }, true);
  }, [search.add, state.view, state.sub, go]);

  // ---- columns
  const revenueCols = useColumnVisibility("revenue", REVENUE_COLUMNS);
  const ledgerCols = useColumnVisibility("ledger", LEDGER_COLUMNS);
  const reimbursementCols = useColumnVisibility("reimbursements", REIMBURSEMENT_COLUMNS);

  // ---- filters popover (draft until Apply Filters)
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draft, setDraft] = useState<AccountingFilters>(filters);
  useEffect(() => { if (filtersOpen) setDraft(filters); }, [filtersOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = (next: AccountingFilters) => {
    const fixed = next.period === "custom" && (!next.from || !next.through) ? { ...next, period: filters.period, from: filters.from, through: filters.through } : next;
    if (ownerOverview) {
      // On Overview the popover holds Renter, Source and Category only; the period and the vehicle are the bar's.
      const picked = accountingFilterSearch(fixed);
      go({ renter: picked.renter, source: picked.source, cat: picked.cat, page: undefined });
      setFiltersOpen(false);
      return;
    }
    go({ ...accountingFilterSearch(fixed), page: undefined });
    setFiltersOpen(false);
  };

  const sortState = <T extends string>(allowed: readonly T[], fallback: T) => ({
    sort: (allowed as readonly string[]).includes(search.sort ?? "") ? (search.sort as T) : fallback,
    dir: (search.dir === "asc" ? "asc" : "desc") as "asc" | "desc",
  });
  const onSort = (allowed: readonly string[]) => (id: string) => {
    if (!allowed.includes(id)) return;
    const current = search.sort ?? "date";
    const dir = current === id ? (search.dir === "asc" ? "desc" : "asc") : id === "date" || id === "amount" ? "desc" : "asc";
    go({ sort: id, dir, page: undefined }, true);
  };
  const page = Math.max(1, Number(search.page) || 1);
  const onPage = (next: number) => go({ page: next > 1 ? String(next) : undefined }, true);

  const revenueParams: RevenueParams = {
    preset: filters.period, from: filters.from, through: filters.through,
    vehicleId: filters.vehicleId, driverId: filters.renterId, source: filters.source, status: filters.status, q,
    ...sortState<RevenueSort>(REVENUE_SORTS, "date"), page,
  };
  const plSort = sortState<VehiclePlSort>(VEHICLE_PL_SORTS, "profit");
  if (!search.sort) plSort.dir = "desc";
  const plRows = useMemo(() => sortVehiclePl(searchCars(vpl.rows.map((r) => ({ ...r, id: r.vehicle_id })), q, vehicleText), plSort.sort, plSort.dir), [vpl.rows, q, vehicleText, plSort.sort, plSort.dir]);
  const ledgerParams: LedgerParams = {
    from: days?.from ?? null, through: days?.through ?? null,
    vehicleId: filters.vehicleId, category: filters.category, vendorId: filters.vendor, status: filters.status, source: filters.source, q,
    ...sortState<ExpenseSort>(EXPENSE_SORTS, "date"), page,
  };
  // Totals do not depend on sort or page, so those stay out of the keys.
  const revenueKey = JSON.stringify({ ...revenueParams, sort: null, dir: null, page: null, day });
  const ledgerKey = JSON.stringify({ ...ledgerParams, sort: null, dir: null, page: null, day });
  const reimbursementKey = JSON.stringify({ from: days?.from ?? null, to: days?.through ?? null, v: filters.vehicleId, r: filters.renterId, m: filters.source, q, day });
  listKeys.current = { revenue: revenueKey, ledger: ledgerKey, reimbursements: reimbursementKey };

  // ---- filter options
  const renters = useMemo(() => {
    if (owner.view) return owner.view.options.renters.map((r) => ({ id: r.id, name: r.name }));
    const seen = new Map<string, string>();
    for (const r of reimbursements ?? []) if (r.renter_user_id && !seen.has(r.renter_user_id)) seen.set(r.renter_user_id, r.renter_name);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [owner.view, reimbursements]);
  const reimbursementsView = state.view === "expenses" && state.sub === "reimbursements";
  const operatingView = (ownerOverview || reimbursementsView) && owner.view ? withoutVehiclePurchaseExpenses(owner.view) : owner.view;
  const options: FilterOptions = {
    vehicles: vehicles as never,
    renters,
    sources: reimbursementsView ? REIMBURSEMENT_METHOD_OPTIONS : ledgerView ? LEDGER_SOURCE_OPTIONS : INCOME_SOURCE_OPTIONS,
    sourceLabel: reimbursementsView ? "Method" : "Source",
    categories: state.view === "overview" && owner.view
      ? owner.view.options.categories.map((c) => ({ value: c.category, label: c.label }))
      : ledgerView ? [...EXPENSE_CATEGORY_OPTIONS, ...LEDGER_EXTRA_CATEGORIES] : EXPENSE_CATEGORY_OPTIONS,
    vendors: (ledgerPage?.vendors ?? []).map((v) => ({ value: v.id, label: hideInsuranceNames(v.name) })),
    statuses: collectedView ? REVENUE_STATUS_OPTIONS : RECEIPT_STATUS_OPTIONS,
  };
  const vehicleName = (id: string) => {
    const v = (vehicles as { id: string }[]).find((x) => x.id === id);
    return v ? formatVehicleLabel(v as never) : "One Vehicle";
  };
  const summaryLabels = {
    vehicle: filters.vehicleId ? vehicleName(filters.vehicleId) : "",
    renter: renters.find((r) => r.id === filters.renterId)?.name ?? "One Renter",
    source: options.sources.find((o) => o.value === filters.source)?.label ?? filters.source,
    category: options.categories.find((o) => o.value === filters.category)?.label ?? expenseCategoryLabel(filters.category),
    vendor: options.vendors.find((o) => o.value === filters.vendor)?.label ?? "One Vendor",
    status: options.statuses.find((o) => o.value === filters.status)?.label ?? filters.status,
  };

  // ---- view switches
  // Leaving Overview hands the bar's period to the other tabs as their own period keys, so History and
  // Expenses open on the same days and coming back maps to the same month or year.
  const leaveOverview = ownerOverview ? { ...earningsLeaveSearch(pageScope, day), grain: undefined } : {};
  const setView = (view: AccountingView) => go({ view: view === "overview" ? undefined : view, sub: undefined, report: undefined, section: undefined, ...resetListState, ...(view === "overview" ? {} : leaveOverview) });
  const setSub = (sub: ExpenseSubtab) => go({ view: "expenses", sub: sub === "ledger" ? undefined : sub, section: undefined, ...resetListState, ...leaveOverview });
  const setReport = (report: ReportView) => go({ report: report === DEFAULT_REPORT_VIEW ? undefined : report }, true);
  const setQ = useCallback((next: string) => go({ q: next.trim() ? next : undefined, page: undefined }, true), [go]);

  // ---- three-dot actions
  const readLedger = useServerFn(listExpensePage);
  // Toll and ticket totals only: the same figures listExpensePage returns, without the expense scan or Stripe fees.
  const readTolls = useServerFn(listExpenseTollTotals);
  // Tolls and tickets for the cards, same period and vehicle on every tab.
  // The Expenses list used to be the only reader, so its Net was lower.
  // Earnings > Overview treats them as a company cost: read for the whole fleet, counted only when no
  // car, renter, source or category filter is on (earnings-metrics scopeTollCents), and always through
  // today. All Years used to read with no end date, so a bill dated after today was in its card only.
  const tollVehicle = ownerOverview ? "" : filters.vehicleId || "";
  // Every tab reads through today at the latest (cardTotalsThrough): the Expenses tab used to read This Month
  // through the 31st, so a toll dated tomorrow was in its cards but not in Overview (t1160u).
  const tollThrough = cardTotalsThrough(days?.through, day);
  const tollScope = JSON.stringify({ from: days?.from ?? null, through: tollThrough, vehicle: tollVehicle });
  const [tollRead, setTollRead] = useState<{ key: string; cents: number | null; byDay: Record<string, number> | null; byMonth: Record<string, number> | null } | null>(null);
  useEffect(() => {
    if (source !== "owner_pnl" || !pnlOnView) return;
    let cancelled = false;
    readTolls({ data: { from: days?.from ?? null, through: tollThrough, vehicleId: tollVehicle || null } })
      .then((page) => { if (!cancelled) setTollRead({ key: tollScope, cents: page?.tollsCents ?? null, byDay: page?.tollsByDay ?? null, byMonth: page?.tollsByMonth ?? null }); })
      .catch(() => { if (!cancelled) setTollRead({ key: tollScope, cents: null, byDay: null, byMonth: null }); });
    return () => { cancelled = true; };
  }, [source, pnlOnView, tollScope, refreshKey, readTolls, moneyTick]);
  const tollsNow = tollRead && tollRead.key === tollScope ? tollRead : null;
  // ---- Earnings > Overview: ONE set of figures (lib/earnings-metrics.ts) for the headline, the cards, the chart
  // overlay, By Vehicle and every other pill.
  const earningsScope = useMemo(() => metricsScope({
    year: pageScope.year, month: pageScope.month, week: pageScope.week ?? null, today: day, vehicleId: pageScope.vehicleId,
    driverId: kpiOn("renter") ? filters.renterId : "", source: kpiOn("source") ? filters.source : "", category: kpiOn("category") ? filters.category : "",
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [pageScope, day, filters.renterId, filters.source, filters.category, kpiKeys.join(",")]);
  // On Overview the figure is already scoped: $0 with a filter on. Elsewhere it is the ledger's own total, as before.
  // A look-ahead period has no tolls or tickets of its own yet.
  const sharedTolls = ownerAhead ? 0 : !tollsNow ? undefined : ownerOverview ? scopeTollCents(earningsScope, tollsNow.cents) : tollsNow.cents;
  const statement = useMemo(
    () => (ownerOverview && !ownerFuture && earningsView && (tollsNow || ownerAhead) ? buildEarningsStatement({ view: earningsView, tollsCents: sharedTolls, outlook: outlookRead.data, scope: earningsScope }) : null),
    [ownerOverview, ownerFuture, ownerAhead, earningsView, tollsNow, sharedTolls, outlookRead.data, earningsScope],
  );
  const breakdownTolls = useMemo(
    () => (tollsNow && scopeTollCents(earningsScope, tollsNow.cents) !== 0 ? { byDay: tollsNow.byDay, byMonth: tollsNow.byMonth } : null),
    [tollsNow, earningsScope],
  );
  // The rows of the pill on screen (search, sort, special rows, Total), for Export CSV. Each pill reports its own.
  const pillRowsOnScreen = useRef<{ pill: string; rows: TableRows } | null>(null);
  const refresh = () => {
    setRefreshKey((n) => n + 1);
    window.dispatchEvent(new Event(EXPENSES_CHANGED_EVENT));
  };
  const stamp = days?.from && days?.through ? `${days.from}-to-${days.through}` : "all-time";
  /** The rows Export CSV and Print share for a list section: the whole filtered list, with its total. */
  const listRows = async (): Promise<{ name: string; title: string; rows: TableRows } | null> => {
    if (state.view === "overview") {
      if (source !== "vehicle_pl") return null;
      const rows = vehiclePlRows(plRows);
      return { name: `vehicle-pnl-${stamp}.csv`, title: "Vehicle P&L", rows };
    }
    if (collectedView) {
      const lines = owner.view?.revenueLines;
      if (!lines) return null;
      return { name: `history-by-date-${stamp}.csv`, title: "Transaction History", rows: revenueRowsFromLines(lines, revenueParams, vehicleText) };
    }
    if (state.sub === "ledger") return { name: `expenses-${stamp}.csv`, title: "Expenses", rows: await ledgerRows(readLedger as never, ledgerParams) };
    if (state.sub === "reimbursements") return { name: `reimbursements-${stamp}.csv`, title: "Reimbursements", rows: reimbursementRows(reimbursements ?? []) };
    return null;
  };
  const exportCsv = async () => {
    try {
      if (ownerOverview) {
        // Export CSV is the table on screen, for every pill. A pill with no table has nothing to export.
        const shown = pillRowsOnScreen.current;
        if (!shown || shown.pill !== state.report) return toast.error("Nothing To Export.");
        return downloadText(`earnings-${pillExportName(shown.pill, grain)}-${stamp}.csv`, toCsv(shown.rows));
      }
      if (state.view === "overview" && earningsView) return downloadCsv(earningsView, sharedTolls);
      const out = await listRows();
      if (!out) return toast.error("Could Not Export.");
      downloadText(out.name, toCsv(out.rows));
    } catch {
      toast.error("Could Not Export.");
    }
  };
  // Transaction History CSV By Rental (plan step 3): the same counted lines, one row per rental.
  const exportByRental = () => {
    const lines = owner.view?.revenueLines;
    if (!lines) return toast.error("Could Not Export.");
    const selected = selectRevenue(lines, { q: revenueParams.q, status: "all", sort: revenueParams.sort, dir: revenueParams.dir, vehicleText }).rows;
    downloadText(`history-by-rental-${stamp}.csv`, toCsv(historyByRentalRows(selected)));
  };
  const printView = async () => {
    // Overview prints the report on screen; a list prints every filtered row, not just this page.
    if (state.view === "overview") return window.print();
    try {
      const out = await listRows();
      if (!out) return toast.error("Could Not Print.");
      printRows(`${ACCOUNTING_TITLE} · ${out.title}`, [printSummary, q.trim() ? `Search: ${q.trim()}` : ""].filter(Boolean).join(" · "), out.rows);
    } catch {
      toast.error("Could Not Print.");
    }
  };
  const columns = collectedView ? revenueCols : state.sub === "ledger" ? ledgerCols : state.sub === "reimbursements" ? reimbursementCols : null;

  // ---- summary line
  const fixedView = state.view === "expenses" && state.sub === "fixed";
  // One compact muted line under the cards (Dolmar t918u): the cards show only label and amount (t1160u) and the
  // toolbar holds the period, so the line drops the period and keeps the P&L range ("Dec 1 to Dec 31 vs Nov 1 to Nov 30"), list filters and the count.
  const rangeLine = state.view === "overview" && source === "owner_pnl" && earningsView
    ? compactRange(earningsView.from, earningsView.through, earningsView.compareFrom, earningsView.compareThrough, dayNow)
    : "";
  const filtersLine = filterSummary(filters, keys.filter((key) => key !== "period"), summaryLabels);
  // By Vehicle shows no range line and no count (Dolmar, Dec 8 2026): its Vehicle, Month and Year are in the toolbar.
  // The cards no longer carry a period line (t1160u), so the line under the toolbar names it off Overview:
  // "This Month · Dec 1 – Dec 15, 2026", the days the cards count.
  const periodLine = state.view !== "overview" && !fixedView && days ? periodRangeLine(filters.period === "custom" ? "" : periodLabel(filters), days, day) : "";
  const summaryLeft = fixedView ? FIXED_COSTS_COPY.projectedBasis : carPeriodOn ? filterSummary(filters, keys.filter((key) => key !== "period" && key !== "vehicle"), summaryLabels) : [periodLine, rangeLine, filtersLine].filter(Boolean).join(" · ");
  // Print has no cards, so it keeps the period too.
  const printSummary = fixedView ? FIXED_COSTS_COPY.projectedBasis : [filterSummary(filters, keys, summaryLabels, dayNow), rangeLine].filter(Boolean).join(" · ");
  const count = collectedView
    ? (revenueCount == null ? undefined : recordCount(revenueCount, "Payment", "Payments"))
    : state.sub === "ledger"
      ? (ledgerPage ? recordCount(ledgerPage.total, "Expense", "Expenses") : undefined)
      : state.sub === "reimbursements"
        ? (reimbursements ? recordCount(reimbursements.length, "Reimbursement", "Reimbursements") : undefined)
        : state.view === "overview" && earningsView
          ? (state.report === "by_car" ? undefined
            : state.report === "by_category" ? recordCount(searchRows(earningsView.current.expenses, q, (r) => r.label).length, "Category", "Categories")
            : state.report === "by_month" ? recordCount(breakdownRows(earningsView, grain, breakdownTolls).length, ...breakdownNoun(grain))
            : state.report === "by_source" ? recordCount(searchRows(earningsView.current.sources, q, (r) => r.label).filter((r) => r.cents !== 0).length, "Source", "Sources")
            : state.report === "by_renter" ? recordCount(searchRows(earningsView.renters, q, (r) => r.name).filter((r) => r.revenueCents !== 0).length, "Renter", "Renters")
            : undefined)
          : state.view === "overview" && source === "vehicle_pl" && !vpl.loading ? recordCount(plRows.length, "Vehicle", "Vehicles") : undefined;
  // ---- cards follow the list: the filtered list's own total replaces the side it covers
  const listOnly = !fixedView && state.view !== "overview" && (listOnlyScope(filters, keys, kpiKeys, q) || ledgerOnlyCategory);
  const listSection: ListTotals["kind"] | null = collectedView ? "revenue"
    : state.view === "expenses" && state.sub === "ledger" ? "expenses"
    : reimbursementsView ? "reimbursements" : null;
  const listTotals: ListTotals | null = listSection === "revenue"
    ? pickListTotals("revenue", revenueTotal && { key: revenueTotal.key, totals: revenueTotal.count != null ? { kind: "revenue", cents: revenueTotal.cents, count: revenueTotal.count } : null }, revenueKey)
    : listSection === "expenses"
      // The ledger total already stops at today (rows dated later are tagged Upcoming), so the card matches Overview.
      ? pickListTotals("expenses", ledgerTotal && { key: ledgerTotal.key, totals: ledgerTotal.page ? { kind: "expenses", cents: ledgerTotal.page.totalAmount == null ? null : Math.round(ledgerTotal.page.totalAmount * 100), count: ledgerTotal.page.total } : null }, ledgerKey)
      : listSection === "reimbursements"
        ? pickListTotals("reimbursements", reimbursementTotal && { key: reimbursementTotal.key, totals: reimbursementTotal.rows ? { kind: "reimbursements", cents: reimbursementTotal.rows.reduce((s, r) => s + Math.round(r.amount * 100), 0), count: reimbursementTotal.rows.length } : null }, reimbursementKey)
        : null;
  const scoped = scopedKpis(kpis, listTotals, listOnly);
  // Tolls and tickets are not in Owner P&L operating. Add them on this ledger
  // only, and only from the list read for the filters on screen. Fees are
  // already in the card. A filtered list total already includes both, so
  // neither is added a second time. Fixed stays off the list.
  const cardKpisRaw = scoped && scoped.basis === "owner_pnl" && !scoped.listScope
    ? withLedgerTolls(scoped, sharedTolls)
    : scoped;
  const expensesLedger = state.view === "expenses" && (state.sub ?? "ledger") === "ledger";
  const investedCents = expensesLedger
    ? (listOnly && ledgerTotal?.page?.investedCents != null
      ? ledgerTotal.page.investedCents
      : source === "owner_pnl" && owner.view
        ? capitalCentsFromExpenseGroups(owner.view.current.expenses)
        : Math.round(vpl.rows.reduce((sum, row) => sum + (row.purchase ?? 0), 0) * 100))
    : 0;
  const cardKpis = expensesLedger && cardKpisRaw ? withOperatingSplit(cardKpisRaw, investedCents) : cardKpisRaw;
  const tollsPending = source === "owner_pnl" && !ownerFuture && !listOnly && !tollsNow;
  const cardStatus = kpiCardStatus({
    // The cards wait for the toll and ticket read too, so they never show the P&L without it and then jump (Dec 15 2026).
    base: tollsPending ? null : kpis,
    baseLoading: kpiLoading || tollsPending,
    baseProblem: source === "owner_pnl" ? owner.problem ?? (owner.response && owner.response.status !== "ready" ? (owner.response as { reason?: string }).reason ?? "Totals Are Unavailable" : null) : vpl.problem ?? null,
    listOnly,
    listSection: !!listSection,
    list: listTotals,
  });
  const cardsFollowList = !!cardKpis?.listScope;
  // A list-only filter reaches the cards only once its list total is in; until then
  // (or when a total is capped) the summary line says the cards are period totals.
  const scopeNote = !fixedView && listOnlyScope(filters, keys, kpiKeys, q) && !cardsFollowList ? "List Only. Cards Show Period Totals." : null;
  const cardFilterLabels = fixedView ? [] : activeFilterLabels(
    filters,
    cardsFollowList ? keys : keys.filter((key) => kpiKeys.includes(key)),
    summaryLabels,
    cardsFollowList ? q : "",
  );
  const clearFilters = () => go({ car: undefined, renter: undefined, source: undefined, cat: undefined, vendor: undefined, status: undefined, q: undefined, page: undefined }, true);

  // ---- left toolbar controls
  const views = accountingViewsFor(tier);
  const subs = expenseSubtabsFor(tier);
  const left = state.view === "expenses"
    ? <SegmentPills label="Expenses" testId="expense-subtabs" items={EXPENSE_SUBTABS.filter((s) => subs.some((x) => x.id === s.id))} value={state.sub ?? "ledger"} onChange={setSub} />
    : state.view === "overview" && source === "owner_pnl"
      ? (
        <SegmentPills
          label="Report"
          testId="pnl-views"
          nowrap={ownerOverview}
          items={REPORT_VIEWS}
          value={state.report}
          onChange={setReport}
          // "By Month" is a dropdown pill: it breaks the bar's period down by day, by week or by month.
          menus={{
            by_month: {
              label: breakdownGrainLabel(grain),
              value: grain,
              items: BREAKDOWN_GRAINS.map((item) => ({ id: item.id, label: item.label, disabled: pageScope.week ? item.id !== "day" : pageScope.month === null && item.id !== "month" })),
              onSelect: (id) => go({ report: "by_month", grain: breakdownGrainSearch(id as BreakdownGrain, pageScope) }, true),
            },
          }}
        />
      )
      : collectedView
        ? <SegmentPills label="Status" testId="revenue-status" items={[{ id: "", label: "All" }, { id: "counted", label: "Counted" }, { id: "review", label: "Review" }] as const} value={filters.status === "counted" ? "counted" : filters.status ? "review" : ""} onChange={(id) => go({ status: id === "review" ? "unmatched" : id || undefined, page: undefined }, true)} />
        : null;
  // The Week dropdown (Week mode): the weeks of the year in the Year dropdown beside it, newest first (this week for this year).
  const weekYear = pageScope.week ? pageScope.year ?? Number(day.slice(0, 4)) : null;
  const weekChoices = useMemo(() => (weekYear === null ? [] : earningsWeekOptionsForYear(weekYear, day)), [weekYear, day]);
  // Overview search narrows its tables (By Vehicle, By Category, renters, manager vehicles); Summary has no list.
  const showSearch = !(state.view === "overview" && source === "owner_pnl" && (state.report === "summary" || state.report === "by_month"));

  return (
    <div className="accounting min-w-0 space-y-4" data-testid="accounting-panel">
      <HeaderTabs views={views} value={state.view} onChange={setView} />
      {/* ONE pinned filter bar for the whole Overview page: Vehicle, Month, Year and Filters (renter, source, category). */}
      {ownerOverview && (
        <div className="admin-sticky-bar print:hidden" data-admin-toolbar data-testid="earnings-top-bar">
          <EarningsScopeFilters
            testId="earnings-hub"
            vehicleLabel="Earnings Vehicle"
            vehicles={vehicles as never}
            vehicleId={pageScope.vehicleId}
            month={pageScope.month}
            year={pageScope.year}
            years={pageScope.week ? earningsWeekYearChoices(earningsYearChoices(earningsView?.activityYears, pageScope.year, day), day) : earningsYearChoices(earningsView?.activityYears, pageScope.year, day)}
            week={pageScope.week ?? null}
            weeks={weekChoices}
            onMode={(mode) => setPageScope(withPageMode(pageScope, mode, day))}
            onWeek={(week) => setPageScope(withPageWeek(pageScope, week, day))}
            onVehicle={(vehicleId) => setPageScope({ ...pageScope, vehicleId })}
            onMonth={(month) => setPageScope(withPageMonth(pageScope, month, day))}
            onYear={(year) => setPageScope(pageScope.week && year !== null ? withPageWeekYear(pageScope, year, day) : withPageYear(pageScope, year))}
          >
            {popoverKeys.length ? (
              <FiltersButton
                count={activeFilterCount(filters, popoverKeys)}
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                onReset={() => setDraft({ ...filters, renterId: "", source: "", category: "" })}
                onApply={() => apply(draft)}
              >
                <AccountingFiltersForm keys={popoverKeys} draft={draft} onDraft={setDraft} options={options} />
              </FiltersButton>
            ) : null}
          </EarningsScopeFilters>
        </div>
      )}
      {/* Earnings hub: Owner only. It follows the bar above. */}
      {ownerOverview && (
        <EarningsHubHeader
          day={day}
          kpis={!ownerFuture && earningsView && statement?.period
            ? { ...kpisFromStatement(statement.period, { refundsCents: earningsView.current.refundsCents, reserveCents: ownerKpis(earningsView).reserveCents, cars: statement.carCounts, revenueRenters: revenueRenterCount(earningsView.revenueLines) }), ...(ownerAhead ? aheadKpiFigures(statement.period) : {}) }
            : null}
          period={statement?.period ? { upcomingCents: statement.period.upcomingCents, overdueCents: statement.period.overdueCents, known: !!outlookRead.data } : null}
          collectionsCents={outlookRead.data ? scopedClosedOverdueCents(outlookRead.data, earningsScope) : 0}
          activityYears={earningsView?.activityYears}
          goal={<NetGoalButton goal={netGoal} onSaved={onGoalSaved} />}
          kpisLoading={!ownerFuture && owner.loading && !earningsView}
          year={pageScope.year}
          month={pageScope.month}
          week={pageScope.week ?? null}
          vehicleId={pageScope.vehicleId}
          driverId={kpiOn("renter") ? filters.renterId : ""}
          source={kpiOn("source") ? filters.source : ""}
          category={kpiOn("category") ? filters.category : ""}
          onBar={(monthKey) => setPageScope(withPageBar(pageScope, monthKey, day))}
          onHistory={() => go({
            ...earningsHistorySearch(pageScope.year ?? Number(day.slice(0, 4)), day, pageScope.vehicleId),
            ...(pageScope.year === null ? { period: "all_time", from: undefined, through: undefined } : {}),
            // A week opens Revenue on the same seven days (through today for the week now running).
            ...(pageScope.week && pageWindow?.preset === "custom" ? { period: "custom", from: pageWindow.from, through: pageWindow.through, ew: pageScope.week } : { ew: undefined }),
            em: undefined, ey: undefined, grain: undefined,
          })}
          onPayments={(filter) => void navigate({ to: "/admin", search: { tab: "accounting", view: "payments", filter } } as never)}
        />
      )}
      {/* Performance (plan step 8) has its own period switch and fleet cards, so the P&L toolbar, cards and summary stay off there. */}
      {state.view === "performance" && <FleetPerformancePanel refreshKey={refreshKey} />}
      {state.view === "pricing" && <PricingPanel refreshKey={refreshKey} />}
      {state.view === "vehicle_roi" && <VehicleRoiPanel refreshKey={refreshKey} />}
      {state.view === "tax" && <TaxPanel />}
      {state.view === "payments" && (
        <PaymentsWorkspace
          sub={search.sub === "charges" || search.sub === "deposits" ? search.sub : "ledger"}
          depositsOn={depositsOn}
          chargesCount={chargesCount}
          onSub={(next) => go({ view: "payments", sub: next === "ledger" ? undefined : next, filter: next === "ledger" ? search.filter : undefined, status: undefined, page: undefined }, true)}
        />
      )}
      {paymentsOps && search.sub === "charges" && <ChargesPanel />}
      {paymentsOps && search.sub === "deposits" && depositsOn && <DepositsLedgerPanel />}
      {paymentsOps && search.sub !== "charges" && !(search.sub === "deposits" && depositsOn) && search.sub !== "collected" && (
        <PaymentsPanel
          initialFilter={search.filter}
          autoOpenAdd={search.add === "1"}
          tier={tier}
          initialRecordId={search.id ?? search.paymentId}
        />
      )}
      {collectedView && (
        <p className="mb-3 text-[12px] text-[#55555E]">
          <button type="button" className="font-medium text-[#111114] underline decoration-[#A3A3AB] underline-offset-4" onClick={() => go({ view: "payments", sub: undefined })}>Ledger</button>
        </p>
      )}
      {state.view !== "performance" && state.view !== "pricing" && state.view !== "vehicle_roi" && state.view !== "tax" && !paymentsOps && (<>
      <AccountingToolbar
        wrapRight={carPeriodOn}
        oneLine={ownerOverview}
        left={left}
        right={(
          <>
            {/* The Overview row holds the pills, Search and the menu only (Goal is in the chart card header): the period, the vehicle and Filters are in the bar above. */}
            {showSearch ? <ToolbarSearch value={q} onChange={setQ} {...(ownerOverview ? { widthClass: ONE_LINE_TOOLBAR.search } : {})} /> : null}
            {!ownerOverview && popoverKeys.length ? (
              <FiltersButton
                count={activeFilterCount(filters, popoverKeys)}
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                onReset={() => setDraft(resetFilters())}
                onApply={() => apply(draft)}
              >
                <AccountingFiltersForm keys={popoverKeys} draft={draft} onDraft={setDraft} options={options} />
              </FiltersButton>
            ) : null}
            <MoreMenu
              onExport={fixedView ? undefined : () => void exportCsv()}
              onExportByRental={collectedView ? exportByRental : undefined}
              onPrint={() => void printView()}
              onRefresh={refresh}
              columns={columns}
            />
          </>
        )}
      />
      {/* Cards under the toolbar (Dolmar, Nov 30 2026): tabs, Search and Filters drive everything below them. */}
      {/* Fixed is projected monthly costs only, not actuals (Dolmar t910u, Dec 1 2026): no Revenue, Expenses, Profit cards there. */}
      {/* Owner Overview keeps one KPI row in the hub. The three cards stay on the other views. */}
      {!fixedView && !(state.view === "overview" && source === "owner_pnl") && (
        <KpiCards
          kpis={cardStatus === "ready" ? cardKpis : null}
          status={cardStatus}
          filtered={cardFilterLabels}
          onClear={clearFilters}
          onRetry={source === "owner_pnl" ? owner.retry : vpl.retry}
          splitCapital={expensesLedger}
          trailing={expensesLedger && tierAllows(tier, "owner") ? <MonthlyFixedCard refreshKey={refreshKey} embedded /> : null}
        />
      )}
      {expensesLedger && tierAllows(tier, "owner") ? <MonthlyFixedCard refreshKey={refreshKey} billsOnly /> : null}
      <SummaryLine left={summaryLeft} right={count} note={scopeNote} />
      </>)}

      {state.view === "overview" && source === "owner_pnl" && (
        ownerFuture ? <p className="text-sm text-[#55555E]" data-testid="pnl-future-period">This Period Has Not Started Yet</p>
          : earningsView ? <OwnerPnlReport view={earningsView} pnlView={state.report as PnlViewId} q={q} vehicleText={vehicleText} tollsCents={sharedTolls} grain={grain} {...(carPeriod ? { carPeriod } : {})} {...(statement ? { statement, earningsScope, breakdownTolls } : {})} onExportRows={(pill, rows) => { pillRowsOnScreen.current = { pill, rows }; }} />
          : owner.loading ? <p className="text-sm text-[#55555E]">Loading</p>
          : owner.problem ? <p className="text-sm text-[#D03020]">{owner.problem}</p>
          : owner.response?.status === "unavailable" ? <p className="text-sm text-[#D03020]">{owner.response.reason}</p>
          : owner.response?.status === "disabled" ? <p className="text-sm text-[#55555E]">P&L Is Off</p> : null
      )}
      {state.view === "overview" && source === "vehicle_pl" && <ProfitAndLoss data={vpl} q={q} vehicleText={vehicleText} sort={plSort.sort} dir={plSort.dir} onSort={onSort(VEHICLE_PL_SORTS)} />}
      {/* Revenue strip: Month, Week, or Day. Week is the default. The ledger below keeps the page period filter. */}
      {collectedView && (
        <WeekCalendarPanel
          refreshKey={refreshKey}
          span={revenueSpanOf(search.span)}
          onSpanChange={(next) => go({ span: next === "week" ? undefined : next })}
        />
      )}
      {collectedView && (
        <RevenueLedger params={revenueParams} columns={revenueCols} refreshKey={refreshKey} onSort={onSort(REVENUE_SORTS)} onPage={onPage} onCount={(n, cents) => { setRevenueCount(n); setRevenueTotal({ key: listKeys.current.revenue, cents, count: n }); }} lines={owner.view?.revenueLines ?? null} loading={owner.loading} problem={owner.problem ?? (owner.response?.status === "unavailable" ? owner.response.reason : null)} vehicleText={vehicleText} />
      )}
      {state.view === "expenses" && state.sub === "ledger" && (
        <>
          <ExpensesByCategory params={ledgerParams} refreshKey={refreshKey} fixedCents={owner.view?.fixed?.current ? Math.max(0, (owner.view.fixed.current.totalCents ?? 0) - (owner.view.fixed.current.reserveCents ?? 0)) : 0} />
          <ExpenseLedger params={ledgerParams} columns={ledgerCols} refreshKey={refreshKey} onSort={onSort(EXPENSE_SORTS)} onPage={onPage} onOpen={(index, row) => setDetail({ index, row, edit: false })} onEdit={(row, index) => setDetail({ index, row, edit: true })} onResult={(p) => { setLedgerPage(p); setLedgerTotal({ key: listKeys.current.ledger, page: p }); }} />
        </>
      )}
      {fixedView && <FixedCostsPanel query={q} refreshKey={refreshKey} />}
      {reimbursementsView && (
        <RenterReimbursements
          from={days?.from ?? null}
          to={days?.through ?? null}
          filters={{ vehicleId: filters.vehicleId, renterId: filters.renterId, method: filters.source, q }}
          refreshKey={refreshKey}
          shown={reimbursementCols.shown}
          onOpen={(i) => setOpenReimbursement(i)}
          onRows={(rows) => { setReimbursements(rows); setReimbursementTotal({ key: listKeys.current.reimbursements, rows }); }}
        />
      )}

      {adding === "expense" && <AddExpenseModal vehicles={vehicles} vendors={vendorOptions} onClose={() => setAdding(null)} />}
      {adding === "reimbursement" && <ReimbursementForm onClose={() => setAdding(null)} onSaved={() => setAdding(null)} />}
      {detail && ledgerPage && (
        <ExpenseDetailsModal key={`${detail.index}-${detail.edit}`} params={ledgerParams} index={detail.index} total={ledgerPage.total} row={detail.row} vehicles={vehicles} vendors={vendorOptions} startEditing={detail.edit} onClose={() => setDetail(null)} />
      )}
      {openReimbursement !== null && reimbursements && (
        <ReimbursementDetails rows={reimbursements} index={openReimbursement} onIndex={setOpenReimbursement} onClose={() => setOpenReimbursement(null)} />
      )}
    </div>
  );
}

/** Overview | Payments | Expenses in the page header row (portal into admin.tsx's host). Red when selected. */
function HeaderTabs({ views, value, onChange }: { views: { id: AccountingView; label: string }[]; value: AccountingView; onChange: (v: AccountingView) => void }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setHost(document.getElementById("accounting-header-actions")); }, []);
  const tabs = (
    <div role="tablist" aria-label={ACCOUNTING_TITLE} className="inline-flex flex-wrap gap-1.5 print:hidden" data-testid="accounting-tabs">
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          role="tab"
          aria-selected={value === v.id}
          data-testid={`accounting-tab-${v.id}`}
          onClick={() => onChange(v.id)}
          className={`h-9 rounded-full border px-4 text-[13px] font-medium ${value === v.id ? "border-[#D03020] bg-[#D03020] text-white" : "border-[#EDEDF0] bg-white text-[#111114] hover:border-[#C8C8CE]"}`}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
  return host ? createPortal(tabs, host) : tabs;
}

/** Ledger | Charges, plus Reservation Fees when that ledger is on. Collected history stays on Ledger. */
function PaymentsWorkspace({ sub, depositsOn, chargesCount, onSub }: { sub?: string; depositsOn: boolean; chargesCount: number; onSub: (next: string) => void }) {
  const items = [
    { id: "ledger", label: "Ledger" },
    { id: "charges", label: chargesCount > 0 ? `Charges · ${chargesCount}` : "Charges" },
    ...(depositsOn ? [{ id: "deposits", label: "Fees" }] : []),
  ];
  const value = sub === "charges" || (sub === "deposits" && depositsOn) ? sub : "ledger";
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
      <SegmentPills label="Payments" testId="payments-workspace" items={items} value={value} onChange={onSub} />
    </div>
  );
}

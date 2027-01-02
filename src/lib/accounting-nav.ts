// Accounting page (Dolmar t870u, Nov 30 2026): one rail entry under BUSINESS that
// holds Overview | Payments | Expenses, with Ledger | Fixed | Reimbursements inside
// Expenses. Pure data and functions so routing, legacy links and the permission
// matrix can be tested without React. Visibility here is convenience only: every
// panel's server function keeps its own requireOwner / requireManager check.
import { tierAllows, type StaffTier } from "./roles";
import { OWNER_PNL_ENABLED } from "./owner-pnl-flag";
import { FIXED_COSTS_ENABLED } from "./fixed-costs-flag";
import { resolveFixedCostSection, type FixedCostSection } from "./fixed-costs";

export const ACCOUNTING_TAB = "accounting" as const;
export const ACCOUNTING_TITLE = "Earnings";
export const ACCOUNTING_SUBTITLE = "Manage Revenue, Expenses And Profitability";

export const ACCOUNTING_VIEWS = [
  { id: "overview", label: "Overview" },
  // Payments (Dolmar, Dec 19 2026): the operational ledger lives here. Old Revenue
  // links (`view=revenue`) resolve to Payments; Owner collected history stays as
  // Payments `sub=collected`.
  { id: "payments", label: "Payments" },
  { id: "expenses", label: "Expenses" },
  // ROI (Dolmar, Dec 23 2026): all-in invested cost against lifetime operating earnings.
  { id: "vehicle_roi", label: "ROI" },
  // Tax (Dolmar t1546u, Jan 2 2027): depreciation estimate per car for the CPA.
  { id: "tax", label: "Tax" },
  // Fleet Performance (plan step 8, Dolmar t985u, Dec 4 2026): utilization, days rented, daily rate, on time pay.
  { id: "performance", label: "Performance" },
  // Pricing suggestions (Dolmar t993u, Dec 4 2026): read only, Owner tier staff.
  { id: "pricing", label: "Pricing" },
] as const;
export type AccountingView = (typeof ACCOUNTING_VIEWS)[number]["id"];

export const EXPENSE_SUBTABS = [
  { id: "ledger", label: "Ledger" },
  { id: "fixed", label: "Fixed" },
  { id: "reimbursements", label: "Reimbursements" },
] as const;
export type ExpenseSubtab = (typeof EXPENSE_SUBTABS)[number]["id"];

/** Overview report switch. Source and renter lists live here too, one tab each. */
export const REPORT_VIEWS = [
  { id: "by_car", label: "By Vehicle" },
  { id: "by_category", label: "By Category" },
  { id: "by_month", label: "By Month" },
  { id: "by_source", label: "By Source" },
  { id: "by_renter", label: "By Renter" },
  { id: "summary", label: "Summary" },
] as const;
export type ReportView = (typeof REPORT_VIEWS)[number]["id"];
/**
 * The report Overview opens on when the URL names none (Dolmar, Dec 8 2026: By Vehicle first).
 * Every other report, Summary included, is written to the URL, so a refresh and an old link keep it.
 */
export const DEFAULT_REPORT_VIEW: ReportView = "by_car";

/**
 * Who may open what. Matches the access each screen had before the merge:
 * Expenses (vehicle P&L, Ledger, Reimbursements) was Manager+, Owner P&L and
 * Fixed Costs were Owner only. Payments is Manager+, the same access the old
 * Payments page had. Collected history inside Payments stays Owner only.
 * Coordinators see nothing.
 */
export const ACCOUNTING_MIN_TIER: StaffTier = "manager";
export const VIEW_MIN_TIER: Record<AccountingView, StaffTier> = { overview: "manager", payments: "manager", expenses: "manager", vehicle_roi: "manager", tax: "manager", performance: "manager", pricing: "owner" };
export const SUBTAB_MIN_TIER: Record<ExpenseSubtab, StaffTier> = { ledger: "manager", fixed: "owner", reimbursements: "manager" };

/**
 * Which data powers Overview and the KPI cards for this tier. Owners get the
 * Owner P&L (Stripe verified, refunds, fees, Fixed Costs). Managers keep the
 * vehicle P&L (vehicle_pl) they saw under Expenses before, never the owner figures.
 */
export function overviewSource(tier: StaffTier | null): "owner_pnl" | "vehicle_pl" | null {
  if (!tierAllows(tier, ACCOUNTING_MIN_TIER)) return null;
  if (tierAllows(tier, "owner") && OWNER_PNL_ENABLED) return "owner_pnl";
  return "vehicle_pl";
}

export function accountingViewsFor(tier: StaffTier | null): (typeof ACCOUNTING_VIEWS)[number][] {
  if (!tierAllows(tier, ACCOUNTING_MIN_TIER)) return [];
  return ACCOUNTING_VIEWS.filter((v) => tierAllows(tier, VIEW_MIN_TIER[v.id]));
}

export function expenseSubtabsFor(tier: StaffTier | null): (typeof EXPENSE_SUBTABS)[number][] {
  if (!tierAllows(tier, ACCOUNTING_MIN_TIER)) return [];
  return EXPENSE_SUBTABS.filter((s) => {
    if (!tierAllows(tier, SUBTAB_MIN_TIER[s.id])) return false;
    if (s.id === "fixed") return FIXED_COSTS_ENABLED;
    return true;
  });
}

export type AccountingState = {
  view: AccountingView;
  /** Set only when view is expenses. */
  sub: ExpenseSubtab | null;
  /** Overview report. */
  report: ReportView;
  /** Fixed internal control (vehicles, commercial, renter, gps, reserve). Set only on Expenses > Fixed. */
  section: FixedCostSection | null;
};

export type AccountingSearchInput = { view?: string; sub?: string; report?: string; section?: string; add?: string };

const isView = (v: unknown): v is AccountingView => ACCOUNTING_VIEWS.some((x) => x.id === v);
const isSub = (v: unknown): v is ExpenseSubtab => EXPENSE_SUBTABS.some((x) => x.id === v);
const isReport = (v: unknown): v is ReportView => REPORT_VIEWS.some((x) => x.id === v);

/**
 * The state the URL names, narrowed to what this tier may open. While the role
 * lookup is still running (tier null) the URL is trusted as written; nothing
 * renders until the tier arrives, and the servers refuse anyone who should not read.
 * A view or subtab this tier may not open falls back to the first one it may.
 */
export function resolveAccountingState(search: AccountingSearchInput, tier: StaffTier | null): AccountingState {
  const namedView = search.view === "revenue" ? "payments" : search.view;
  let view: AccountingView = isView(namedView) ? namedView : search.add === "1" ? "expenses" : "overview";
  if (tier) {
    const views = accountingViewsFor(tier);
    if (!views.some((v) => v.id === view)) view = views[0]?.id ?? "overview";
  }
  let sub: ExpenseSubtab | null = null;
  if (view === "expenses") {
    sub = isSub(search.sub) ? search.sub : "ledger";
    if (tier) {
      const subs = expenseSubtabsFor(tier);
      if (!subs.some((s) => s.id === sub)) sub = subs[0]?.id ?? "ledger";
    }
  }
  const report: ReportView = isReport(search.report) ? search.report : DEFAULT_REPORT_VIEW;
  const section = view === "expenses" && sub === "fixed" && search.section ? resolveFixedCostSection(search.section) : null;
  return { view, sub, report, section: section && section !== "vehicles" ? section : null };
}

/** URL search for a state: defaults are left out so the address stays short. */
export function accountingSearch(state: Partial<AccountingState>): { tab: "accounting"; view?: string; sub?: string; report?: string; section?: string } {
  const out: { tab: "accounting"; view?: string; sub?: string; report?: string; section?: string } = { tab: ACCOUNTING_TAB };
  const view = state.view ?? "overview";
  if (view !== "overview") out.view = view;
  if (view === "expenses" && state.sub && state.sub !== "ledger") out.sub = state.sub;
  if (view === "overview" && state.report && state.report !== DEFAULT_REPORT_VIEW) out.report = state.report;
  if (view === "expenses" && state.sub === "fixed" && state.section && state.section !== "vehicles") out.section = state.section;
  return out;
}

/** Old destinations that now live inside Accounting. */
export const LEGACY_ACCOUNTING_TABS: Record<string, Partial<AccountingState>> = {
  expenses: { view: "expenses", sub: "ledger" },
  expense_ledger: { view: "expenses", sub: "ledger" },
  ledger: { view: "expenses", sub: "ledger" },
  owner_pnl: { view: "overview" },
  pnl: { view: "overview" },
  profit: { view: "overview" },
  profitability: { view: "overview" },
  fixed_costs: { view: "expenses", sub: "fixed" },
  fixed: { view: "expenses", sub: "fixed" },
  reimbursements: { view: "expenses", sub: "reimbursements" },
  renter_reimbursements: { view: "expenses", sub: "reimbursements" },
  revenue: { view: "payments" },
};

export function isLegacyAccountingTab(tab: string | null | undefined): boolean {
  return !!tab && Object.prototype.hasOwnProperty.call(LEGACY_ACCOUNTING_TABS, tab);
}

/**
 * Where an old bookmark lands. Keeps `add=1` (+ Add > Expense, old Expenses
 * links), the Fixed Costs `section`, and an Owner P&L report view
 * (`view=by_car` and friends, or `report=`). Null when the tab is not an old
 * Accounting destination.
 */
export function legacyAccountingSearch(
  urlTab: string | null | undefined,
  search: { add?: string; section?: string; view?: string; report?: string; msg?: string },
): { tab: "accounting"; view?: string; sub?: string; report?: string; section?: string; add?: "1"; msg?: string } | null {
  if (!isLegacyAccountingTab(urlTab)) return null;
  const target = LEGACY_ACCOUNTING_TABS[urlTab as string]!;
  const report = isReport(search.report) ? search.report : isReport(search.view) ? search.view : undefined;
  const out: { tab: "accounting"; view?: string; sub?: string; report?: string; section?: string; add?: "1"; msg?: string } = accountingSearch({
    ...target,
    report,
    section: target.sub === "fixed" && search.section ? resolveFixedCostSection(search.section) : undefined,
  });
  // Ledger is the default Expenses view, but say so for old links so the target is explicit in the address bar.
  if (target.view === "expenses" && !out.sub) out.sub = "ledger";
  // Old Revenue bookmarks keep the Owner collected-history ledger.
  if (urlTab === "revenue") out.sub = "collected";
  if (search.add === "1" && target.view === "expenses" && target.sub !== "fixed") out.add = "1";
  if (search.msg) out.msg = search.msg;
  return out;
}

/** Old Payments workspace tabs that now live under Earnings → Payments. */
export const LEGACY_PAYMENTS_TABS = ["payments", "charges"] as const;

export function isLegacyPaymentsTab(tab: string | null | undefined): boolean {
  return !!tab && (LEGACY_PAYMENTS_TABS as readonly string[]).includes(tab);
}

export type PaymentsLegacySearch = {
  tab?: string;
  view?: string;
  sub?: string;
  filter?: string;
  add?: string;
  sort?: string;
  cat?: string;
  manual?: string;
  id?: string;
  q?: string;
  paymentId?: string;
  rentalId?: string;
  msg?: string;
};

/**
 * Where `/admin?tab=payments` (and Charges / Reservation Fees) lands.
 * Keeps Payments filters, Add Payment, Collections focus, and record ids.
 */
export function legacyPaymentsSearch(
  urlTab: string | null | undefined,
  search: PaymentsLegacySearch,
): {
  tab: "accounting";
  view: "payments";
  sub?: string;
  filter?: string;
  add?: "1";
  sort?: string;
  cat?: string;
  manual?: string;
  id?: string;
  q?: string;
  paymentId?: string;
  rentalId?: string;
  msg?: string;
} | null {
  if (!isLegacyPaymentsTab(urlTab) && urlTab !== "deposits_ledger" && !(urlTab === ACCOUNTING_TAB && search.view === "revenue")) return null;
  const out: {
    tab: "accounting";
    view: "payments";
    sub?: string;
    filter?: string;
    add?: "1";
    sort?: string;
    cat?: string;
    manual?: string;
    id?: string;
    q?: string;
    paymentId?: string;
    rentalId?: string;
    msg?: string;
  } = { tab: ACCOUNTING_TAB, view: "payments" };
  if (urlTab === "charges" || search.view === "charges") out.sub = "charges";
  else if (urlTab === "deposits_ledger" || search.view === "deposits" || search.view === "deposits_ledger") out.sub = "deposits";
  else if (search.view === "collections" || search.view === "stripe" || search.view === "collected") out.sub = search.view;
  else if (search.sub === "charges" || search.sub === "deposits" || search.sub === "collections" || search.sub === "stripe" || search.sub === "collected") out.sub = search.sub;
  else if (urlTab === ACCOUNTING_TAB && search.view === "revenue") out.sub = "collected";
  if (search.filter) out.filter = search.filter;
  if (search.add === "1") out.add = "1";
  if (search.sort) out.sort = search.sort;
  if (search.cat) out.cat = search.cat;
  if (search.manual) out.manual = search.manual;
  if (search.id) out.id = search.id;
  else if (search.paymentId) out.id = search.paymentId;
  if (search.q) out.q = search.q;
  if (search.paymentId) out.paymentId = search.paymentId;
  if (search.rentalId) out.rentalId = search.rentalId;
  if (search.msg) out.msg = search.msg;
  return out;
}

/**
 * t874u: the page has no standalone Add button. Add Expense and Add
 * Reimbursement live in the global Add menu (CREATE_ACTIONS in nav-config),
 * which opens Accounting with `add=1` on the matching subtab.
 */

/**
 * Whether an Earnings tab shows the P&L (cards, toolbar totals or the Overview report) and so needs the
 * P&L and toll totals reads. Payments (apart from its Collected history, which lists the P&L's income
 * lines), Performance, Pricing and ROI load their own figures and never show the P&L, so they skip those
 * reads (Dolmar t1527u, Jan 1 2027: every Earnings tab was slow because each one also listed Stripe).
 */
export function accountingViewReadsPnl(view: AccountingView, paymentsOps: boolean): boolean {
  if (view === "performance" || view === "pricing" || view === "vehicle_roi" || view === "tax") return false;
  if (view === "payments") return !paymentsOps;
  return true;
}

import { createFileRoute, useSearch as useRouterSearch, useNavigate, Link } from "@tanstack/react-router";
import { InsuranceCostPromptHost } from "@/components/admin/InsuranceCostPrompt";
import { useServerFn } from "@tanstack/react-start";
import { requestPasswordReset } from "@/lib/password-reset.functions";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Nav } from "@/components/site/Nav";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/site/Logo";
import { toast } from "sonner";
import adminHero from "@/assets/admin-hero.jpg";
import {
  Eye,
  EyeOff,
  LogOut,
  History as HistoryIcon,
  Settings as SettingsGear,
  UserPlus,
  Bell,
  Menu,
  Plus,
  MessageSquare,
} from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  TABS,
  GROUP_ORDER,
  ADD_TABS,
  visibleTabs,
  visibleCreateActions,
  navOwner,
  railEntries,
  resolveTollsTicketsTab,
  WORKSPACE_TABS,
  WORKSPACE_ACTION_TABS,
  visibleWorkspaceTabs,
  LEGACY_TABS,
  resolvesToAccounting,
  resolveSettingsSection,
  type TabDef,
} from "@/components/admin/nav-config";
import { MessagesOverlay } from "@/components/admin/MessagesOverlay";
import { DncProvider } from "@/components/admin/DncGuard";
import { listConversations } from "@/lib/messages.functions";
import { getReservationDepositSettings } from "@/lib/reservations.functions";
import { getAdminNotifications } from "@/lib/admin-overview.functions";
import { INCIDENT_BOARD_ENABLED } from "@/lib/incident-board";
import { legacyAccountingSearch } from "@/lib/accounting-nav";
import { UNIFIED_FINANCE_ENDPOINT_ENABLED } from "@/lib/unified-finance-flag";
import { TOLLS_TICKETS_LEDGER_ENABLED } from "@/lib/tolls-tickets-flag";
import { VEHICLE_PROFITABILITY_ENABLED } from "@/lib/vehicle-profitability-flag";
import { PAYOUT_BREAKDOWN_ENABLED } from "@/lib/payout-breakdown-flag";
import { BILLING_HEALTH_ENABLED } from "@/lib/billing-health-flag";
import { RENTER_PORTAL_ENABLED } from "@/lib/renter-portal";
import { FINANCE_DATA_QUALITY_ENABLED } from "@/lib/finance-data-quality-flag";
import { FINANCE_EXPENSE_CATEGORIES_ENABLED } from "@/lib/expense-categories-flag";
import { FINANCE_AR_AGING_ENABLED } from "@/lib/rent-aging-flag";
import { FINANCE_DEPOSIT_LEDGER_ENABLED } from "@/lib/finance-deposit-ledger-flag";
import { STRIPE_RISK_MONITOR_ENABLED } from "@/lib/stripe-risk-monitor-flag";
import { STRIPE_MATCH_REPORT_ENABLED } from "@/lib/stripe-match-flag";
import { COLLECTIONS_WATCH_ENABLED } from "@/lib/collections-watch-flag";
import { DEPOSITS_LEDGER_ENABLED } from "@/lib/deposits-ledger-flag";
import { WEEKLY_CASH_FLOW_ENABLED } from "@/lib/weekly-cash-flow-flag";
import { STRIPE_PAYOUT_RECON_ENABLED } from "@/lib/stripe-payout-recon-flag";
import { APPLICANT_FUNNEL_ENABLED } from "@/lib/applicant-funnel";
import { TODAYS_OPS_ENABLED } from "@/lib/todays-ops-flag";
import { FLEET_CALENDAR_ENABLED } from "@/lib/fleet-calendar-flag";
import { REVENUE_FORECAST_ENABLED } from "@/lib/revenue-forecast-flag";
import { RECEIVABLES_AGING_ENABLED } from "@/lib/receivables-aging-flag";
import { DEPOSIT_LEDGER_ENABLED } from "@/lib/deposit-ledger-flag";
import { VEHICLE_TURNAROUND_ENABLED } from "@/lib/vehicle-turnaround-flag";
import { RENT_RECONCILIATION_ENABLED } from "@/lib/rent-reconciliation-flag";
import { OWNER_FINANCE_SNAPSHOT_ENABLED } from "@/lib/owner-finance-snapshot-flag";
import { RENEWALS_DUE_ENABLED } from "@/lib/renewals-due-flag";
import { FLEET_AVAILABILITY_ENABLED } from "@/lib/fleet-availability";
import { PARTNER_STATEMENT_ENABLED } from "@/lib/partner-statement-flag";
import { OWNER_EXPENSE_ENTRY_ENABLED } from "@/lib/owner-expense-entry-flag";
import { ACCOUNTANT_EXPORT_ENABLED } from "@/lib/accountant-export-flag";
import { TAX_EXPORT_ENABLED } from "@/lib/tax-export-flag";
import { ExperienceSwitcher } from "@/components/ExperienceSwitcher";
import { availableExperiences, experienceHref, isPortalPreview, navTierFor, resolveExperience, storeExperience, type Experience } from "@/lib/experience";
import { tierAllows, TIER_LABELS, type StaffTier } from "@/lib/roles";
import {
  adminAccessScreen,
  applyRoleQuery,
  authEventRechecksRoles,
  loadStaffRoles,
  refreshAuthSession,
  roleCheckMode,
  rolesFromPayload,
  type RoleCheckStatus,
} from "@/lib/admin-access";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fmtDateTime } from "@/lib/date-format";
import { displayPersonName, personInitials } from "@/lib/display-normalize";
import { AdminGlobalSearch } from "@/components/admin/AdminGlobalSearch";
import type { SearchKind } from "@/components/admin/admin-search";
import { legacyDriverRecordId } from "@/lib/admin-record-links";

import { Skeleton } from "@/components/ui/skeleton";

function lazyNamed<T extends ComponentType<any>>(load: () => Promise<T>) {
  return lazy(() => load().then((component) => ({ default: component })));
}

function AdminTabFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-40 bg-[#F0F0F2]" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Skeleton className="h-24 w-full bg-[#F0F0F2]" />
        <Skeleton className="h-24 w-full bg-[#F0F0F2]" />
        <Skeleton className="h-24 w-full bg-[#F0F0F2]" />
      </div>
      <Skeleton className="h-72 w-full bg-[#F0F0F2]" />
    </div>
  );
}

const VehiclesPanel = lazyNamed(() => import("@/components/admin/VehiclesPanel").then((m) => m.VehiclesPanel));
const DriversPanel = lazyNamed(() => import("@/components/admin/DriversPanel").then((m) => m.DriversPanel));
const PartnersPanel = lazyNamed(() => import("@/components/admin/PartnersPanel").then((m) => m.PartnersPanel));
const DocumentsPanel = lazyNamed(() => import("@/components/admin/DocumentsPanel").then((m) => m.DocumentsPanel));
const PaymentsPanel = lazyNamed(() => import("@/components/admin/PaymentsPanel").then((m) => m.PaymentsPanel));
const MaintenancePanel = lazyNamed(() => import("@/components/admin/MaintenancePanel").then((m) => m.MaintenancePanel));
const DncPanel = lazyNamed(() => import("@/components/admin/DncPanel").then((m) => m.DncPanel));
const AddDriverRequestsPanel = lazyNamed(() => import("@/components/admin/AddDriverRequests").then((m) => m.AddDriverRequestsPanel));
const SettingsWorkspace = lazyNamed(() => import("@/components/admin/SettingsWorkspace").then((m) => m.SettingsWorkspace));
const OverviewPanel = lazyNamed(() => import("@/components/admin/OverviewPanel").then((m) => m.OverviewPanel));
const VendorsPanel = lazyNamed(() => import("@/components/admin/VendorsPanel").then((m) => m.VendorsPanel));
const InspectionsPanel = lazyNamed(() => import("@/components/admin/InspectionsPanel").then((m) => m.InspectionsPanel));
const ChargesPanel = lazyNamed(() => import("@/components/admin/ChargesPanel").then((m) => m.ChargesPanel));
const DepositsLedgerPanel = lazyNamed(() => import("@/components/admin/DepositsLedgerPanel").then((m) => m.DepositsLedgerPanel));
const WeeklyCashFlowPanel = lazyNamed(() => import("@/components/admin/WeeklyCashFlowPanel").then((m) => m.WeeklyCashFlowPanel));
const IssuesPanel = lazyNamed(() => import("@/components/admin/IssuesPanel").then((m) => m.IssuesPanel));
const IncidentBoard = lazyNamed(() => import("@/components/admin/IncidentBoard").then((m) => m.IncidentBoard));
const AccountingPanel = lazyNamed(() => import("@/components/admin/accounting/AccountingPanel").then((m) => m.AccountingPanel));
const UnifiedFinancePanel = lazyNamed(() => import("@/components/admin/UnifiedFinancePanel").then((m) => m.UnifiedFinancePanel));
const TollsTickets = lazyNamed(() => import("@/components/admin/TollsTickets").then((m) => m.TollsTickets));
const StripeMatchPanel = lazyNamed(() => import("@/components/admin/StripeMatchPanel").then((m) => m.StripeMatchPanel));
const VehicleProfitPanel = lazyNamed(() => import("@/components/admin/VehicleProfitPanel").then((m) => m.VehicleProfitPanel));
const PayoutBreakdownPanel = lazyNamed(() => import("@/components/admin/PayoutBreakdownPanel").then((m) => m.PayoutBreakdownPanel));
const BillingHealthPanel = lazyNamed(() => import("@/components/admin/BillingHealthPanel").then((m) => m.BillingHealthPanel));
const FinanceDataQualityPanel = lazyNamed(() => import("@/components/admin/FinanceDataQualityPanel").then((m) => m.FinanceDataQualityPanel));
const ExpenseCategoriesPanel = lazyNamed(() => import("@/components/admin/ExpenseCategoriesPanel").then((m) => m.ExpenseCategoriesPanel));
const RenterVendorsPanel = lazyNamed(() => import("@/components/admin/RenterVendorsPanel").then((m) => m.RenterVendorsPanel));
const RentAgingPanel = lazyNamed(() => import("@/components/admin/RentAgingPanel").then((m) => m.RentAgingPanel));
const FinanceDepositLedgerPanel = lazyNamed(() => import("@/components/admin/FinanceDepositLedgerPanel").then((m) => m.FinanceDepositLedgerPanel));
const StripeRiskMonitorPanel = lazyNamed(() => import("@/components/admin/StripeRiskMonitorPanel").then((m) => m.StripeRiskMonitorPanel));
const StripePayoutReconPanel = lazyNamed(() => import("@/components/admin/StripePayoutReconPanel").then((m) => m.StripePayoutReconPanel));
const ApplicantFunnelPanel = lazyNamed(() => import("@/components/admin/ApplicantFunnelPanel").then((m) => m.ApplicantFunnelPanel));
const TodaysOps = lazyNamed(() => import("@/components/admin/TodaysOps").then((m) => m.TodaysOps));
const FleetCalendar = lazyNamed(() => import("@/components/admin/FleetCalendar").then((m) => m.FleetCalendar));
const RevenueForecastPanel = lazyNamed(() => import("@/components/admin/RevenueForecastPanel").then((m) => m.RevenueForecastPanel));
const ReceivablesAgingPanel = lazyNamed(() => import("@/components/admin/ReceivablesAgingPanel").then((m) => m.ReceivablesAgingPanel));
const DepositLedgerPanel = lazyNamed(() => import("@/components/admin/DepositLedgerPanel").then((m) => m.DepositLedgerPanel));
const VehicleTurnaround = lazyNamed(() => import("@/components/admin/VehicleTurnaround").then((m) => m.VehicleTurnaround));
const RentReconciliationPanel = lazyNamed(() => import("@/components/admin/RentReconciliationPanel").then((m) => m.RentReconciliationPanel));
const OwnerFinanceSnapshotPanel = lazyNamed(() => import("@/components/admin/OwnerFinanceSnapshotPanel").then((m) => m.OwnerFinanceSnapshotPanel));
const RenewalsDue = lazyNamed(() => import("@/components/admin/RenewalsDue").then((m) => m.RenewalsDue));
const CollectionsWatchPanel = lazyNamed(() => import("@/components/admin/CollectionsWatchPanel").then((m) => m.CollectionsWatchPanel));
const FleetAvailability = lazyNamed(() => import("@/components/admin/FleetAvailability").then((m) => m.FleetAvailability));
const PartnerStatementPanel = lazyNamed(() => import("@/components/admin/PartnerStatementPanel").then((m) => m.PartnerStatementPanel));
const OwnerExpenseEntryPanel = lazyNamed(() => import("@/components/admin/OwnerExpenseEntryPanel").then((m) => m.OwnerExpenseEntryPanel));
const AccountantExportPanel = lazyNamed(() => import("@/components/admin/AccountantExportPanel").then((m) => m.AccountantExportPanel));
const TaxExportPanel = lazyNamed(() => import("@/components/admin/TaxExportPanel").then((m) => m.TaxExportPanel));
const FleetInboxPanel = lazyNamed(() => import("@/components/admin/FleetInboxPanel").then((m) => m.FleetInboxPanel));
const BookingsWorkspace = lazyNamed(() => import("@/components/admin/BookingsWorkspace").then((m) => m.BookingsWorkspace));

/** Deep-link parameters the Overview cards and applicant rows send. */
type AdminSearch = {
  tab?: string;
  id?: string;
  filter?: string;
  add?: "1";
  /** Settings workspace section, or Accounting > Expenses > Fixed (vehicles, commercial, renter, gps, reserve). */
  section?: string;
  /** Accounting: Expenses subtab (ledger | fixed | reimbursements) and Overview report (summary | by_car | by_category | by_month). `view` holds Overview | Revenue | Expenses. */
  sub?: string;
  report?: string;
  /** Accounting reporting period and filters, shared by every Accounting view. */
  period?: string;
  /** Revenue strip on Accounting > Revenue: month or day. Week is the default and is omitted. */
  span?: string;
  from?: string;
  through?: string;
  car?: string;
  renter?: string;
  source?: string;
  cat?: string;
  vendor?: string;
  status?: string;
  dir?: string;
  /** Messages overlay: "inbox" = open, or an application id = open on that conversation. Global, survives tab. */
  msg?: string;
  /** Vehicles list state (List 1): search, filters, sort, page, view. */
  q?: string;
  vstatus?: string;
  body?: string;
  partner?: string;
  sort?: string;
  page?: string;
  /** Vehicles (list | cards | due), Bookings, Accounting, or Documents (sent | templates). */
  view?: string;
  /** Fleet-wide readiness filter: listed | listing_ready | unlisted | rental_ready | not_ready. */
  ready?: string;
  /** Active → All Rentals: active | completed | cancelled. */
  phase?: string;
  /** Active → All Rentals: one vehicle's rentals. */
  vehicle?: string;
  /** Incidents form prefilled from a driver issue. Does not create the incident. */
  issue?: string;
  /** Dev-only fee screenshots. Never set in production. */
  fixture?: "1";
  shot?: "add" | "owner" | "vehicle" | "list";
};

/**
 * Which tab each search parameter belongs to.
 *
 * `tab` is global — it names the destination. Everything else is the property
 * of one tab, and carrying it anywhere else is how `/admin?tab=vehicles&id=<an
 * applicant>` happens: a parameter that means nothing where it landed, quietly
 * holding a child view open or filtering a list nobody asked to filter.
 *
 * Read by `rootSearch` below, which is what every root navigation goes
 * through, and by the normalization effect that strips a stale parameter
 * arriving from a hand-edited or forwarded URL.
 */
const PARAM_OWNER: Record<Exclude<keyof AdminSearch, "tab" | "msg" | "fixture" | "shot">, readonly string[]> = {
  // A selected record. Only tabs that can show one.
  //
  // "inspections" is here because the Vehicle Readiness card sends the
  // operator there to inspect a SPECIFIC car. Without it the normaliser
  // stripped the id back out of the URL a moment after the navigation, the
  // panel fell back to whichever vehicle sorted first, and a pre-delivery
  // inspection could be filed against the wrong one.
  // "bookings" opens a rental record on the Past tab.
  id: ["drivers", "vehicles", "inspections", "bookings"],
  // Payments is the only list that takes a filter from a link today.
  filter: ["payments", "drivers", "issues", "vendors"],
  // A creation flow opened from "+ Create".
  add: [...ADD_TABS],
  section: ["settings", "accounting"],
  // Active (All Rentals) holds search, sort, page, phase, and vehicle under
  // the same names the old Bookings list used.
  q: ["vehicles", "bookings", "accounting"],
  vstatus: ["vehicles"],
  body: ["vehicles"],
  partner: ["vehicles"],
  sort: ["vehicles", "bookings", "accounting"],
  page: ["vehicles", "bookings", "accounting"],
  view: ["vehicles", "bookings", "accounting", "documents"],
  ready: ["vehicles"],
  phase: ["bookings"],
  vehicle: ["bookings"],
  issue: ["issues"],
  sub: ["accounting"],
  report: ["accounting"],
  period: ["accounting"],
  span: ["accounting"],
  from: ["accounting"],
  through: ["accounting"],
  car: ["accounting"],
  renter: ["accounting"],
  source: ["accounting"],
  cat: ["accounting"],
  vendor: ["accounting"],
  status: ["accounting"],
  dir: ["accounting"],
};

/** Search keys only Accounting reads. */
const ACCOUNTING_PARAMS = ["sub", "report", "period", "span", "from", "through", "car", "renter", "source", "cat", "vendor", "status", "dir"] as const;

/** The search for a tab's ROOT view: the tab, and nothing that belongs to a child. */
export function rootSearch(tab: string): AdminSearch {
  return { tab };
}

/** Drop any parameter that does not belong to `tab`. */
function ownedSearch(tab: string, search: AdminSearch): AdminSearch {
  const out: AdminSearch = { tab };
  if (search.msg) out.msg = search.msg;
  for (const key of ["id", "filter", "add", "section", "q", "vstatus", "body", "partner", "sort", "page", "view", "ready", "phase", "vehicle", "issue", ...ACCOUNTING_PARAMS] as const) {
    const value = search[key];
    if (value !== undefined && PARAM_OWNER[key].includes(tab)) {
      // TypeScript cannot see that the key and value agree; they do.
      (out as Record<string, unknown>)[key] = value;
    }
  }
  return out;
}

export const Route = createFileRoute("/admin")({
  /**
   * Declare the deep-link parameters this page actually uses.
   *
   * Every other route that reads search params validates them; this one did
   * not, which left the Overview's links passing `search` through `as any`
   * casts into an untyped bag. Declaring the shape gives the router a schema
   * to round-trip, keeps unrelated junk out of the URL, and means a typo in a
   * Link is a type error rather than a control that quietly does nothing.
   *
   * Unknown values are dropped rather than rejected — a stale or hand-edited
   * URL should land on the dashboard, not an error page.
   */
  validateSearch: (raw: Record<string, unknown>): AdminSearch => {
    const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
    const out: AdminSearch = {};
    if (str(raw.tab)) out.tab = str(raw.tab);
    if (str(raw.id)) out.id = str(raw.id);
    // Older staff emails linked /admin?driver=<application id>, a parameter
    // this page never read, so "Open Driver Record" landed on the dashboard
    // (t445u). Read it as the driver's record.
    const legacyDriver = legacyDriverRecordId(raw);
    if (legacyDriver && !out.tab && !out.id) {
      out.tab = "drivers";
      out.id = legacyDriver;
    }
    if (str(raw.filter)) out.filter = str(raw.filter);
    // The router JSON-parses search values, so its own links round-trip as
    // the string "1" while a hand-typed or emailed ?add=1 arrives as the
    // number 1 — and silently did nothing.
    if (raw.add === "1" || raw.add === 1 || raw.add === true) out.add = "1";
    if (str(raw.section)) out.section = str(raw.section);
    if (typeof raw.q === "number") out.q = String(raw.q);
    for (const k of ["q", "vstatus", "body", "partner", "sort", "view", "ready", "phase", "vehicle", "issue", ...ACCOUNTING_PARAMS] as const) if (str(raw[k])) out[k] = str(raw[k]);
    if (raw.page !== undefined && Number(raw.page) > 1) out.page = String(Math.floor(Number(raw.page)));
    // Week is the default Revenue strip, so it stays out of the address. Anything else is dropped.
    if (out.span !== "month" && out.span !== "day") delete out.span;
    if (raw.msg === 1 || raw.msg === true) out.msg = "inbox";
    else if (str(raw.msg)) out.msg = str(raw.msg);
    if (feeFixtureEnabled() && (raw.fixture === "1" || raw.fixture === 1)) out.fixture = "1";
    if (feeFixtureEnabled() && (raw.shot === "add" || raw.shot === "owner" || raw.shot === "vehicle" || raw.shot === "list")) out.shot = raw.shot;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Admin — REAL RENTALS" },
      { name: "description", content: "REAL RENTALS staff workspace for drivers, vehicles, rentals, and operations." },
      { property: "og:title", content: "Admin — REAL RENTALS" },
      { property: "og:description", content: "REAL RENTALS staff workspace for drivers, vehicles, rentals, and operations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminEntry,
});

/** Dev, or a local screenshot build with VITE_FEE_FIXTURE=1. Production builds leave this off. */
function feeFixtureEnabled(): boolean {
  return import.meta.env.DEV || import.meta.env.VITE_FEE_FIXTURE === "1";
}

const PartnerFeeFixture = feeFixtureEnabled()
  ? lazy(() => import("@/components/admin/PartnerFeeFixture").then((m) => ({ default: m.PartnerFeeFixture })))
  : null;

function AdminEntry() {
  const search = Route.useSearch();
  if (PartnerFeeFixture && search.fixture === "1") {
    return (
      <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading Preview</p>}>
        <PartnerFeeFixture shot={search.shot ?? "add"} />
      </Suspense>
    );
  }
  return <Admin />;
}

type Tab = string;

function Admin() {
  const [session, setSession] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [roleStatus, setRoleStatus] = useState<RoleCheckStatus>("loading");
  const [roleAttempt, setRoleAttempt] = useState(0);
  const roleStatusRef = useRef<RoleCheckStatus>("loading");
  const settledUserRef = useRef<string | null>(null);
  const checkedAccessTokenRef = useRef<string | null>(null);
  // Read the tab from the router rather than from window.location once at
  // mount. The Overview cards and the "View All" links navigate to
  // /admin?tab=..., which changes the URL without remounting this component —
  // so a one-shot useState left the page sitting on Overview and made every
  // one of those links look broken.
  /*
   * The URL is the only source of truth for where you are.
   *
   * `tab` used to be React state, seeded from the URL and re-synced by an
   * effect that fired only when `urlTab` CHANGED VALUE — while the sidebar
   * set that state without touching the URL at all. Two owners of one fact,
   * and every reported symptom falls out of them disagreeing:
   *
   *  - Sidebar → Overview leaves the URL reading ?tab=drivers&id=A. Clicking
   *    a different applicant then navigates to ?tab=drivers&id=B: `urlTab` is
   *    "drivers" before and after, so it never changes, the effect never
   *    fires, and the click does nothing you can see. That is the "names are
   *    not clickable" report, and why it seemed intermittent — it worked from
   *    a clean /admin and stopped once the URL had drifted.
   *  - On a driver detail, "Drivers" called setTab("drivers") while the tab
   *    was already "drivers": a no-op that left `id` in the URL and the
   *    drawer open. Hence clicking it twice, and still not getting the list.
   *
   * Derived, not stored. Every navigation goes through the router, so back
   * and forward work, a URL can be pasted to a colleague, and nothing can
   * hold a view open that the address bar does not describe.
   */
  const search = useRouterSearch({ strict: false }) as AdminSearch;
  const navigate = useNavigate();
  const urlTab = typeof search?.tab === "string" ? search.tab : null;
  // `id` names the selected record on whichever tab owns it.
  const urlRecordId = typeof search?.id === "string" ? search.id : null;
  const urlFilter = typeof search?.filter === "string" ? search.filter : null;
  const urlAdd = search?.add === "1";
  const [partnerSearch, setPartnerSearch] = useState("");
  const stickyRef = useRef<HTMLDivElement | null>(null);
  // Shared sticky layout: publish chrome + filter-row heights as CSS vars
  // (see "Back-office sticky layout standard" in styles.css). Re-measures
  // on resize and whenever a page swaps its toolbar.
  useEffect(() => {
    const el = stickyRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const main = document.querySelector("[data-admin-main]");
    const set = () => {
      const desktop = window.matchMedia("(min-width: 768px)").matches;
      const header = el.querySelector("header");
      root.style.setProperty("--admin-sticky-h", `${desktop ? el.offsetHeight : header?.offsetHeight ?? 0}px`);
      // Stacked bars (e.g. Bookings tabs + the Reserved toolbar) all stick at
      // once: stack each below the previous one and publish the total, so the
      // table header sticks under all of them instead of beneath one.
      const bars = Array.from(main?.querySelectorAll<HTMLElement>(".admin-sticky-bar") ?? []);
      let offset = 0;
      for (const bar of bars) {
        bar.style.top = desktop && offset > 0 ? `calc(var(--admin-sticky-h, 0px) + ${offset}px)` : "";
        offset += desktop ? bar.offsetHeight : 0;
      }
      root.style.setProperty("--admin-bar-h", `${offset}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    const observedBars = new Set<Element>();
    const mo = new MutationObserver(() => {
      const bars = Array.from(main?.querySelectorAll(".admin-sticky-bar") ?? []);
      let changed = bars.length !== observedBars.size;
      for (const bar of bars) {
        if (!observedBars.has(bar)) { ro.observe(bar); observedBars.add(bar); changed = true; }
      }
      for (const bar of Array.from(observedBars)) {
        if (!bars.includes(bar)) { ro.unobserve(bar); observedBars.delete(bar); changed = true; }
      }
      if (changed) set();
    });
    if (main) mo.observe(main, { childList: true, subtree: true });
    window.addEventListener("resize", set);
    return () => { ro.disconnect(); mo.disconnect(); window.removeEventListener("resize", set); };
  });
  const [notifs, setNotifs] = useState<
    Array<{
      id: string;
      full_name: string | null;
      email: string | null;
      phone: string | null;
      created_at: string | null;
      status: string | null;
      type?: "application" | "payment";
      title?: string | null;
      body?: string | null;
    }>
  >([]);
  const [notifsFailed, setNotifsFailed] = useState(false);
  const [tier, setTier] = useState<StaffTier | null>(null);
  const [reservationDepositEnabled, setReservationDepositEnabled] = useState(false);
  const loadReservationDepositSettings = useServerFn(getReservationDepositSettings);
  useEffect(() => {
    if (!tier) return;
    let cancelled = false;
    void loadReservationDepositSettings().then((s) => {
      if (!cancelled) setReservationDepositEnabled(s.enabled === true);
    }).catch(() => {
      if (!cancelled) setReservationDepositEnabled(false);
    });
    return () => { cancelled = true; };
  }, [tier, loadReservationDepositSettings]);
  const navTabs = useMemo(() => visibleTabs(tier), [tier]);

  /*
   * Where we are, derived. An unknown tab renders the overview rather than a
   * blank screen; a tab this tier may not open does the same, once the role
   * lookup has returned. The server function behind each panel refuses an
   * unauthorized caller regardless — this is the presentation half of that
   * rule, not the enforcement, and it must never be the only lock.
   */
  const tab: Tab = useMemo(() => {
    // Settings is off the rail (profile dropdown) but must stay reachable; its sections filter by tier.
    if (urlTab === "settings") return "settings";
    const tollsTab = resolveTollsTicketsTab(urlTab, tier);
    if (tollsTab) return tollsTab;
    // Reviewed Unified Finance is not an Overview block. This tab is the screen.
    if (urlTab === "finance") {
      if (!UNIFIED_FINANCE_ENDPOINT_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "finance";
    }
    if (urlTab === "vehicle_profit") {
      if (!VEHICLE_PROFITABILITY_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "vehicle_profit";
    }
    if (urlTab === "incident_board") {
      if (!INCIDENT_BOARD_ENABLED || (tier && !tierAllows(tier, "coordinator"))) return "overview";
      return "incident_board";
    }
    if (urlTab === "fleet_availability") {
      if (!FLEET_AVAILABILITY_ENABLED || (tier && !tierAllows(tier, "coordinator"))) return "overview";
      return "fleet_availability";
    }
    if (urlTab === "partner_statement") {
      if (!PARTNER_STATEMENT_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "partner_statement";
    }
    // Accounting (t870u): also old Expenses, P&L (owner_pnl, pnl) and Fixed Costs links.
    // Manager+; the page narrows Owner-only views, and each server refuses the rest.
    if (resolvesToAccounting(urlTab)) {
      if (tier && !tierAllows(tier, "manager")) return "overview";
      return "accounting";
    }
    if (urlTab === "expense_entry") {
      if (!OWNER_EXPENSE_ENTRY_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "expense_entry";
    }
    if (urlTab === "accountant_export") {
      if (!ACCOUNTANT_EXPORT_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "accountant_export";
    }
    if (urlTab === "tax_export") {
      if (!TAX_EXPORT_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "tax_export";
    }
    if (urlTab === "payout_breakdown") {
      if (!PAYOUT_BREAKDOWN_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "payout_breakdown";
    }
    if (urlTab === "billing_health") {
      if (!BILLING_HEALTH_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "billing_health";
    }
    if (urlTab === "finance_data_quality") {
      if (!FINANCE_DATA_QUALITY_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "finance_data_quality";
    }
    if (urlTab === "expense_categories") {
      if (!FINANCE_EXPENSE_CATEGORIES_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "expense_categories";
    }
    if (urlTab === "rent_aging") {
      if (!FINANCE_AR_AGING_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "rent_aging";
    }
    if (urlTab === "finance_deposit_ledger") {
      if (!FINANCE_DEPOSIT_LEDGER_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "finance_deposit_ledger";
    }
    // Stripe Disputes & Failed-Payment Monitor is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "stripe_risk_monitor") {
      if (!STRIPE_RISK_MONITOR_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "stripe_risk_monitor";
    }
    if (urlTab === "stripe_payout_recon") {
      if (!STRIPE_PAYOUT_RECON_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "stripe_payout_recon";
    }
    if (urlTab === "funnel") {
      if (!APPLICANT_FUNNEL_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "funnel";
    }
    if (urlTab === "todays_ops") {
      if (!TODAYS_OPS_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "todays_ops";
    }
    if (urlTab === "fleet_calendar") {
      if (!FLEET_CALENDAR_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "fleet_calendar";
    }
    if (urlTab === "revenue_forecast") {
      if (!REVENUE_FORECAST_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "revenue_forecast";
    }
    // Receivables Aging is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "receivables_aging") {
      if (!RECEIVABLES_AGING_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "receivables_aging";
    }
    // Deposit Ledger is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "deposit_ledger") {
      if (!DEPOSIT_LEDGER_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "deposit_ledger";
    }
    // Vehicle Turnaround is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "vehicle_turnaround") {
      if (!VEHICLE_TURNAROUND_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "vehicle_turnaround";
    }
    // Rent Payment Reconciliation is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "rent_reconciliation") {
      if (!RENT_RECONCILIATION_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "rent_reconciliation";
    }
    // Owner Weekly Finance Snapshot is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "owner_finance_snapshot") {
      if (!OWNER_FINANCE_SNAPSHOT_ENABLED || (tier && !tierAllows(tier, "owner"))) return "overview";
      return "owner_finance_snapshot";
    }
    // Payments workspace extras: hidden while source flags are Off (Deposits returns with reservation deposits).
    if (urlTab === "stripe_match") {
      if (!STRIPE_MATCH_REPORT_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "stripe_match";
    }
    if (urlTab === "collections_watch") {
      if (!COLLECTIONS_WATCH_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "collections_watch";
    }
    if (urlTab === "weekly_cash_flow") {
      if (!WEEKLY_CASH_FLOW_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "weekly_cash_flow";
    }
    if (urlTab === "deposits_ledger") {
      if (tier && !tierAllows(tier, "manager")) return "overview";
      if (!DEPOSITS_LEDGER_ENABLED && !reservationDepositEnabled) return "overview";
      return "deposits_ledger";
    }
    // Rental Renewal Due is not in TABS. While the flag is off a direct link falls back to Overview.
    if (urlTab === "renewals_due") {
      if (!RENEWALS_DUE_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
      return "renewals_due";
    }
    if (!urlTab || !TABS.some((t) => t.id === urlTab)) return "overview";
    if (tier && !navTabs.some((t) => t.id === urlTab)) return "overview";
    return urlTab as Tab;
  }, [urlTab, tier, navTabs, reservationDepositEnabled]);

  /*
   * Normalize the address bar to match what is on screen — replace, not
   * push, so tidying up never becomes a history entry the back button has to
   * climb through. Two jobs: a tab the URL named but we refused to render,
   * and a parameter belonging to some other tab (an applicant id sitting on
   * ?tab=vehicles, say) that would otherwise hold a child view open or
   * filter a list nobody asked to filter.
   */
  useEffect(() => {
    // Old Expenses, P&L and Fixed Costs links land on the matching Accounting view.
    const accountingLegacy = tab === "accounting" ? legacyAccountingSearch(urlTab, search) : null;
    if (accountingLegacy) {
      void navigate({ to: "/admin", search: accountingLegacy, replace: true });
      return;
    }
    // Old bookmarks (?tab=messages / automations / team) land on their new home.
    const legacy = urlTab ? LEGACY_TABS[urlTab] : undefined;
    if (legacy) {
      const next: AdminSearch = { tab: legacy.tab };
      if (legacy.section) next.section = legacy.section;
      if (legacy.filter) next.filter = legacy.filter;
      if (legacy.vstatus) next.vstatus = legacy.vstatus;
      if (legacy.messages || search.msg) next.msg = search.msg ?? "inbox";
      // Old Incidents / Driver Issues links keep the issue they pointed at (and its source filter).
      if (legacy.tab === "issues") {
        if (search.issue) next.issue = search.issue;
        if (!legacy.filter && search.filter) next.filter = search.filter;
      }
      // Active Rentals → Bookings: keep the open rental and list filters, land on Past.
      if (urlTab === "active_rentals") {
        next.view = search.view === "board" || !search.view ? "active" : search.view === "all" ? "past" : search.view;
        if (search.id) next.id = search.id;
        if (search.q) next.q = search.q;
        if (search.phase) next.phase = search.phase;
        if (search.sort) next.sort = search.sort;
        if (search.page) next.page = search.page;
        if (search.vehicle) next.vehicle = search.vehicle;
      }
      void navigate({ to: "/admin", search: next, replace: true });
      return;
    }
    // Issues is the third Service toggle. ?tab=maintenance&view=issues lands on it too.
    if (urlTab === "maintenance" && search.view === "issues") {
      const next: AdminSearch = { tab: "issues" };
      if (search.filter) next.filter = search.filter;
      if (search.issue) next.issue = search.issue;
      if (search.msg) next.msg = search.msg;
      void navigate({ to: "/admin", search: next, replace: true });
      return;
    }
    // Old Settings section ids (Photo Enhancement, Photo Reading, eSign, Agreement Templates).
    if (tab === "settings" && search.section) {
      const resolved = resolveSettingsSection(search.section);
      if (resolved && resolved !== search.section) {
        void navigate({ to: "/admin", search: { ...search, tab: "settings", section: resolved }, replace: true });
        return;
      }
    }
    const owned = ownedSearch(tab, search);
    const same =
      owned.tab === search.tab &&
      owned.id === search.id &&
      owned.filter === search.filter &&
      owned.add === search.add &&
      owned.section === search.section &&
      ACCOUNTING_PARAMS.every((key) => owned[key] === search[key]) &&
      owned.msg === search.msg;
    if (same) return;
    void navigate({ to: "/admin", search: owned, replace: true });
  }, [tab, search, navigate, urlTab]);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const listConvs = useServerFn(listConversations);
  const loadNotifications = useServerFn(getAdminNotifications);
  const msgOpen = !!search.msg;
  const msgApp = search.msg && search.msg !== "inbox" ? search.msg : null;
  const setMsg = useCallback(
    (value: string | null) =>
      void navigate({ to: "/admin", search: (prev: AdminSearch) => ({ ...prev, msg: value ?? undefined }), replace: true }),
    [navigate],
  );
  // Contextual "Message" actions anywhere in the back office open the overlay
  // on that person without leaving the current page.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ applicationId?: string }>).detail?.applicationId;
      setMsg(id || "inbox");
    };
    window.addEventListener("open-messages", onOpen);
    return () => window.removeEventListener("open-messages", onOpen);
  }, [setMsg]);
  const [notifSeenAt, setNotifSeenAt] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    return Number(window.localStorage.getItem("admin-notif-seen-at") || 0);
  });
  const [mobileNav, setMobileNav] = useState(false);
  const [experience, setExperience] = useState<Experience | null>(null);
  useEffect(() => {
    if (!tier) return;
    const r = resolveExperience(tier, false);
    // Landing on /admin means a staff view; a stored "driver" falls back to the default staff view.
    const staffView = isPortalPreview(r) ? availableExperiences(tier, false)[0] : r;
    if (staffView && staffView !== r) storeExperience(staffView); // e.g. browser Back from Driver Preview
    setExperience(staffView);
  }, [tier]);
  function chooseExperience(e: Experience) {
    storeExperience(e);
    if (isPortalPreview(e)) { window.location.assign(experienceHref(e)); return; }
    setExperience(e);
  }



  function retryAccessCheck() {
    roleStatusRef.current = "loading";
    setRoleStatus("loading");
    setRoleAttempt((n) => n + 1);
  }

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    // refreshSession emits TOKEN_REFRESHED. Hold those events until the retry
    // query finishes, and ignore a late event for the token we just checked,
    // or a failed read refreshes itself forever.
    let blockRefreshEvents = 0;

    async function runCheck(userId: string, mode: "blocking" | "quiet") {
      const my = ++generation;
      if (mode === "blocking") {
        roleStatusRef.current = "loading";
        setRoleStatus("loading");
        setTier(null);
      }
      let held = 0;
      try {
        // Read every grant this account holds and take the strongest. The old
        // check asked only for a literal 'admin' row, which is why granting
        // somebody 'team' let them in nowhere at all. A failed read is not an
        // empty grant — that flash and a stale token both landed on No Access.
        const result = await loadStaffRoles({
          userId,
          queryRoles: async (id) => {
            const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", id);
            return rolesFromPayload(data, error);
          },
          refreshSession: async () => {
            held += 1;
            blockRefreshEvents += 1;
            const token = await refreshAuthSession(supabase.auth);
            if (token) checkedAccessTokenRef.current = token;
          },
        });
        if (cancelled || my !== generation) return;
        try {
          const { data } = await supabase.auth.getSession();
          if (data.session?.access_token) checkedAccessTokenRef.current = data.session.access_token;
        } catch {
          /* the role result still stands */
        }
        const applied = applyRoleQuery(result);
        roleStatusRef.current = applied.status;
        setRoleStatus(applied.status);
        setTier(applied.tier);
        settledUserRef.current = userId;
      } catch {
        if (cancelled || my !== generation) return;
        roleStatusRef.current = "error";
        setRoleStatus("error");
        setTier(null);
      } finally {
        blockRefreshEvents -= held;
      }
    }

    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setSession(data.session);
      setChecking(false);
      if (data.session) void runCheck(data.session.user.id, "blocking");
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      if (cancelled) return;
      setSession(next);
      setChecking(false);
      if (!next) {
        generation += 1;
        settledUserRef.current = null;
        checkedAccessTokenRef.current = null;
        setTier(null);
        roleStatusRef.current = "loading";
        setRoleStatus("loading");
        return;
      }
      if (event === "TOKEN_REFRESHED" && blockRefreshEvents > 0) {
        if (next.access_token) checkedAccessTokenRef.current = next.access_token;
        return;
      }
      if (event === "TOKEN_REFRESHED" && next.access_token && next.access_token === checkedAccessTokenRef.current) return;
      if (!authEventRechecksRoles(event)) return;
      const quiet = roleCheckMode(event, settledUserRef.current === next.user.id && roleStatusRef.current === "resolved");
      void runCheck(next.user.id, quiet);
    });

    return () => {
      cancelled = true;
      generation += 1;
      sub.subscription.unsubscribe();
    };
  }, [roleAttempt]);

  const accessScreen = adminAccessScreen({
    sessionChecking: checking,
    hasSession: !!session,
    roleStatus,
    tier,
  });
  const isAdmin = accessScreen === "admin";

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    async function load() {
      // Read on the server: migration 0030 revokes the blanket SELECT on
      // applications, and this query filters on deleted_at, which its
      // column allow-list does not carry.
      try {
        const r = await loadNotifications({ data: undefined });
        if (!cancelled) {
          setNotifs(r?.rows ?? []);
          setNotifsFailed(false);
        }
      } catch {
        // Say nothing rather than claim an empty pipeline: an unreachable
        // read is not "No Recent Activity".
        if (!cancelled) setNotifsFailed(true);
      }
      try {
        const r = await listConvs();
        if (!cancelled) setUnreadMsgs(r.unread);
      } catch {
        /* unread badge is a convenience */
      }
    }
    load();
    const t = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [isAdmin, listConvs, loadNotifications]);

  const unreadCount = notifs.filter(
    (n) => new Date(n.created_at ?? 0).getTime() > notifSeenAt,
  ).length;

  function markNotifsSeen() {
    const now = Date.now();
    setNotifSeenAt(now);
    if (typeof window !== "undefined")
      window.localStorage.setItem("admin-notif-seen-at", String(now));
  }

  async function signOut() {
    await supabase.auth.signOut();
    toast.success("Signed out");
  }

  if (accessScreen === "loading") return <AccessLoading />;
  if (accessScreen === "sign-in") return <SignIn />;
  if (accessScreen === "check-failed") return <AccessCheckFailed onRetry={retryAccessCheck} onSignOut={signOut} />;
  if (accessScreen === "no-access") return <NoAccess userId={session.user.id} onSignOut={signOut} />;

  const current = navTabs.find((t) => t.id === tab) ?? navTabs[0] ?? TABS[0];
  const emailName = session?.user?.email ?? "";
  const rawName = (
    session?.user?.user_metadata?.full_name ||
    session?.user?.user_metadata?.name ||
    emailName.split("@")[0] ||
    "Team"
  ).toString();
  const displayName = displayPersonName(rawName);
  const initials = personInitials(rawName);

  // Display-only tier: Owner in Admin view sees the Manager layout. Servers/RLS still use the real role.
  const navTier = navTierFor(tier, isPortalPreview(experience) ? null : experience);
  const createActions = visibleCreateActions(navTier);
  const ownerTab = navOwner(tab);
  const appTabs = railEntries(navTier);
  const expOptions = availableExperiences(tier, false);
  const switcher = experience && !isPortalPreview(experience)
    ? <ExperienceSwitcher value={experience} options={expOptions} onChange={chooseExperience} />
    : null;
  // Settings is off the rail, so it is not in TABS. Without a dedicated
  // workspace the fallback is Overview, which left every Settings page
  // showing that stale header.
  const workspace = tab === "settings"
    ? { id: "settings", label: "Settings", description: "" }
    : (TABS.find((t) => t.id === ownerTab) ?? current);
  const workspaceTabs = ownerTab in WORKSPACE_TABS ? visibleWorkspaceTabs(ownerTab, navTier, { reservationDepositEnabled }) : [];
  const recordParent = urlRecordId && (tab === "drivers" || tab === "vehicles") ? current : null;

  const navLink = (t: TabDef & { href?: string }, onClick?: () => void) => {
    const Icon = t.icon;
    const active = ownerTab === t.id;
    return (
      <Link
        key={t.id}
        to="/admin"
        // A root destination: the tab and nothing else, so "Drivers" always
        // lands on the list and drops any selected record.
        search={rootSearch(t.href ?? t.id)}
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition ${
          active ? "bg-real-red text-white" : "text-white/70 hover:bg-white/5 hover:text-white"
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        <span>{t.label}</span>
      </Link>
    );
  };

  const groupedNav = (onClick?: () => void) =>
    GROUP_ORDER.map((group) => {
      const items = appTabs.filter((t) => t.group === group);
      if (!items.length) return null;
      return (
        <div key={group} className="mb-4 last:mb-0">
          <div className="px-3 mb-1 text-[10px] font-semibold tracking-[0.12em] text-[#55555E]">{group}</div>
          <div className="space-y-0.5">{items.map((t) => navLink(t, onClick))}</div>
        </div>
      );
    });

  // Drivers | DNC stay one segmented toggle; Add Driver is its own button beside it.
  const toggleTabs = workspaceTabs.filter((v) => !WORKSPACE_ACTION_TABS.has(v.id));
  const actionTabs = workspaceTabs.filter((v) => WORKSPACE_ACTION_TABS.has(v.id));
  const sectionToggle = workspaceTabs.length > 1 && !recordParent ? (
    <div className="flex max-w-full flex-wrap items-center justify-end gap-2" data-testid="workspace-section-controls">
      {toggleTabs.length > 1 ? (
        <div role="tablist" aria-label={`${workspace.label} sections`} className="inline-flex rounded-lg bg-[#F0F0F2] p-0.5 w-max">
          {toggleTabs.map((v) => (
            <Link
              key={v.id}
              to="/admin"
              search={rootSearch(v.id)}
              role="tab"
              aria-selected={tab === v.id}
              className={`px-3 py-1.5 rounded-md text-[13px] font-medium whitespace-nowrap ${tab === v.id ? "bg-white text-[#111114] shadow-sm" : "text-[#55555E] hover:text-[#111114]"}`}
            >
              {v.label}
            </Link>
          ))}
        </div>
      ) : null}
      {actionTabs.map((v) => (
        <Link
          key={v.id}
          to="/admin"
          search={rootSearch(v.id)}
          aria-current={tab === v.id ? "page" : undefined}
          data-testid={`workspace-action-${v.id}`}
          className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border bg-white px-3 text-[13px] font-medium text-[#111114] hover:bg-[#FAFAFB] ${tab === v.id ? "border-[#111114]" : "border-[#EDEDF0]"}`}
        >
          <UserPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          {v.label}
        </Link>
      ))}
    </div>
  ) : null;
  // Workspace toggles (Drivers | DNC, Payments | Charges, Maintenance |
  // Inspections | Issues, Partners | Vendors) share one header: the pill sits on the
  // title row at the far right, and the subtitle stays under the title. A
  // narrow row may wrap the pill. Driver and vehicle records hide this shell.
  const shellTitle = tab !== "overview" && !recordParent;

  return (
    <DncProvider>
      {/* Optional insurance cost prompt after a swap, switch or insurance upload; never blocks them. */}
      {tier ? <InsuranceCostPromptHost /> : null}
      <div className="min-h-screen flex bg-[#FAFAFB] text-[#111114]">
        {/* Single business navigation rail */}
        <aside aria-label="Main Navigation" className="hidden md:flex w-[220px] shrink-0 flex-col bg-[#141416] sticky top-0 h-screen">
          <div className="flex justify-center pt-6 pb-4">
            <Logo offset={false} />
          </div>
          {switcher}
          <nav className="flex-1 px-2.5 pb-4 overflow-y-auto">{groupedNav()}</nav>
        </aside>

        {/* Mobile navigation drawer */}
        <Sheet open={mobileNav} onOpenChange={setMobileNav}>
          <SheetContent side="left" className="w-[280px] p-0 bg-[#141416] border-r-0 text-white">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <div className="flex justify-center pt-6 pb-3"><Logo offset={false} /></div>
            {switcher}
            <nav className="px-2.5 pb-6 overflow-y-auto max-h-[calc(100vh-170px)]">
              {(() => {
                // Drawer always lists Operations destinations.
                const ops = appTabs;
                return GROUP_ORDER.map((group) => {
                  const items = ops.filter((t) => t.group === group);
                  if (!items.length) return null;
                  return (
                    <div key={group} className="mb-4">
                      <div className="px-3 mb-1 text-[10px] font-semibold tracking-[0.12em] text-[#55555E]">{group}</div>
                      <div className="space-y-0.5">{items.map((t) => navLink(t, () => setMobileNav(false)))}</div>
                    </div>
                  );
                });
              })()}
            </nav>
          </SheetContent>
        </Sheet>

        {/* Workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Locked while scrolling: top bar, page title, section tabs. Its
              height is published as --admin-sticky-h so panel filter rows
              can lock directly underneath. */}
          <div ref={stickyRef} className="max-md:contents md:sticky md:top-0 z-20 bg-[#FAFAFB]">
          <header className="sticky top-0 z-20 md:static bg-[#FAFAFB] px-3 md:px-8 py-3 flex items-center justify-between gap-3 border-b border-[#EDEDF0] md:border-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                aria-label="Open Navigation"
                onClick={() => setMobileNav(true)}
                className="md:hidden w-11 h-11 -ml-1 grid place-items-center rounded-lg text-[#111114] hover:bg-[#F4F4F6]"
              >
                <Menu className="w-5 h-5" strokeWidth={1.75} />
              </button>
              <AdminGlobalSearch key={`${session.user.id}:${tier}`} userId={session.user.id}
                allowed={(["drivers", "vehicles", "partners"] as SearchKind[]).filter((kind) => navTabs.some((item) => item.id === kind))}
                onSelect={(result) => setPartnerSearch(result.kind === "partners" ? result.label : "")} />
            </div>
            <div className="flex items-center gap-1.5 md:gap-2">
              {createActions.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label="Add"
                    className="h-10 md:h-9 px-3 rounded-full bg-[#D03020] text-white text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#B5281A] transition-colors focus:outline-none focus:ring-2 focus:ring-[#D03020]/30"
                  >
                    <Plus className="w-4 h-4" strokeWidth={2.25} />
                    <span className="hidden sm:inline">Add</span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44 min-w-[11rem]">
                    {createActions.map((a) => {
                      const Icon = a.icon;
                      return (
                        <DropdownMenuItem
                          key={a.id}
                          onSelect={() =>
                            void navigate({ to: "/admin", search: a.add ? { tab: a.tab, ...a.search, add: "1" } : rootSearch(a.tab) })
                          }
                          className="gap-2.5 py-2"
                        >
                          <Icon className="w-4 h-4 text-[#55555E]" strokeWidth={1.75} />
                          {a.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <button
                aria-label={`Messages${unreadMsgs > 0 ? ` (${unreadMsgs} unread)` : ""}`}
                onClick={() => setMsg("inbox")}
                className="relative w-10 h-10 rounded-full border border-[#EDEDF0] bg-white grid place-items-center text-[#55555E] hover:text-[#111114] hover:border-[#D6D6DB] transition-colors duration-150"
              >
                <MessageSquare className="w-[18px] h-[18px]" strokeWidth={1.75} />
                {unreadMsgs > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#111114] text-white text-[10px] font-semibold grid place-items-center">{unreadMsgs}</span>
                )}
              </button>
              <DropdownMenu onOpenChange={(o) => { if (o) markNotifsSeen(); }}>
                <DropdownMenuTrigger
                  aria-label="Notifications"
                  className="relative w-10 h-10 rounded-full border border-[#EDEDF0] bg-white grid place-items-center text-[#55555E] hover:text-[#111114] hover:border-[#D6D6DB] transition-colors duration-150"
                >
                  <Bell className="w-[18px] h-[18px]" strokeWidth={1.75} />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#D03020] text-white text-[10px] font-semibold grid place-items-center">{unreadCount}</span>
                  )}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-80 p-0">
                  <div className="px-3 py-2 border-b border-[#EDEDF0] flex items-center justify-between">
                    <div className="text-sm font-semibold text-[#111114]">Notifications</div>
                    <div className="text-[11px] text-[#9A9AA3]">Last 7 Days</div>
                  </div>
                  <div className="max-h-80 overflow-y-auto">
                    {notifs.length === 0 && (
                      <div className="px-3 py-8 text-center text-xs text-[#9A9AA3]" data-notifs-state={notifsFailed ? "failed" : "empty"}>
                        {notifsFailed ? "Could Not Load Activity" : "No Recent Activity"}
                      </div>
                    )}
                    {notifs.map((n) => {
                      const created = n.created_at ? new Date(n.created_at) : null;
                      const isNew = created && created.getTime() > notifSeenAt;
                      return (
                        <DropdownMenuItem
                          key={n.id}
                          onSelect={() => void navigate(n.type === "payment"
                            ? { to: "/admin", search: { tab: "payments" } }
                            : { to: "/admin", search: { tab: "drivers", id: n.id } })}
                          className="block px-3 py-2.5 rounded-none border-b border-[#F4F4F6] last:border-0"
                        >
                          <div className="flex items-center gap-2">
                            {isNew && <span className="w-1.5 h-1.5 rounded-full bg-[#D03020]" />}
                            <div className="text-[13px] font-medium text-[#111114] truncate flex-1">{n.type === "payment" ? n.title : `New Lead: ${n.full_name || n.email || "Unnamed"}`}</div>
                          </div>
                          <div className="text-[11px] text-[#55555E] mt-0.5 truncate">
                            {(n.type === "payment" ? n.body : n.email || n.phone) || "—"} ·{" "}
                            {created ? fmtDateTime(created) : ""}
                          </div>
                        </DropdownMenuItem>
                      );
                    })}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Account"
                  className="w-10 h-10 rounded-full hover:bg-[#F4F4F6] grid place-items-center focus:outline-none focus:ring-2 focus:ring-[#D03020]/20"
                >
                  <div className="w-8 h-8 rounded-full bg-[#D03020]/15 text-[#D03020] grid place-items-center text-[11px] font-bold">{initials}</div>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-[300px] p-3 rounded-2xl bg-white text-[#111114] border border-[#D6D6DB] shadow-xl">
                  <div className="flex items-center gap-3 px-1 pt-1 pb-3">
                    <div className="w-12 h-12 rounded-full bg-[#D03020]/15 text-[#D03020] grid place-items-center text-[15px] font-bold shrink-0">{initials}</div>
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-[#111114] truncate">{displayName}</div>
                      <div className="text-[13px] text-[#55555E] truncate">{session?.user?.email}</div>
                      {tier && (
                        <div className="mt-1 inline-flex text-[10px] font-semibold tracking-wider px-1.5 py-0.5 rounded bg-[#F4F4F6] text-[#55555E]">
                          {TIER_LABELS[tier]}
                        </div>
                      )}
                    </div>
                  </div>
                  {tierAllows(tier, "owner") && (
                    <DropdownMenuItem
                      onSelect={() => void navigate({ to: "/admin", search: { tab: "settings", section: "team" } })}
                      className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-[#D6D6DB] bg-white text-[14px] font-semibold text-[#111114] cursor-pointer focus:bg-[#F4F4F6]"
                    >
                      <UserPlus className="w-4 h-4" strokeWidth={1.75} />
                      Invite Members
                    </DropdownMenuItem>
                  )}
                  <div className="h-px bg-[#EDEDF0] my-3" />
                  {tierAllows(tier, "manager") && (
                    <>
                      <DropdownMenuItem
                        onSelect={() => void navigate({ to: "/admin", search: { tab: "settings", section: "activity" } })}
                        className="gap-3 px-2 py-2.5 text-[14px] text-[#111114] cursor-pointer"
                      >
                        <HistoryIcon className="w-4 h-4 text-[#55555E]" strokeWidth={1.75} />
                        Activity
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => void navigate({ to: "/admin", search: rootSearch("settings") })}
                        className="gap-3 px-2 py-2.5 text-[14px] text-[#111114] cursor-pointer"
                      >
                        <SettingsGear className="w-4 h-4 text-[#55555E]" strokeWidth={1.75} />
                        Settings
                      </DropdownMenuItem>
                      <div className="h-px bg-[#EDEDF0] my-3" />
                    </>
                  )}
                  <button
                    onClick={signOut}
                    className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-[#D03020] text-white text-[14px] font-semibold hover:bg-[#B5281A] transition-colors duration-150"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={2} />
                    Log Out
                  </button>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          <div className="px-4 md:px-8 pt-3 md:pt-4">
            {/* Driver and vehicle records carry their own "Drivers ←" / "Vehicles /" breadcrumb. */}
            {shellTitle ? (
              <div className="mb-3">
                {sectionToggle ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <h1 className="shrink-0 text-[22px] font-semibold tracking-tight text-[#111114]">{workspace.label}</h1>
                    <div className="max-w-full shrink-0 overflow-x-auto">{sectionToggle}</div>
                  </div>
                ) : tab === "accounting" ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <h1 className="shrink-0 text-[22px] font-semibold tracking-tight text-[#111114]">{workspace.label}</h1>
                    {/* Overview | Revenue | Expenses (AccountingPanel portals them here). No page Add button (t874u). */}
                    <div id="accounting-header-actions" data-testid="accounting-header-actions" className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2" />
                  </div>
                ) : tab === "documents" ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <h1 className="text-[22px] font-semibold tracking-tight text-[#111114]">{workspace.label}</h1>
                      {workspace.description ? (
                        <p className="text-[13px] text-[#55555E] mt-1">{workspace.description}</p>
                      ) : null}
                    </div>
                    {/* Sent | Templates, and All Types on Sent (DocumentsPanel portals them here). */}
                    <div id="documents-header-actions" data-testid="documents-header-actions" className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2" />
                  </div>
                ) : (
                  <h1 className="text-[22px] font-semibold tracking-tight text-[#111114]">{workspace.label}</h1>
                )}
                {workspace.description && tab !== "documents" ? (
                  <p className="text-[13px] text-[#55555E] mt-1">{workspace.description}</p>
                ) : null}
              </div>
            ) : null}
          </div>
          </div>

          <main data-admin-main className="flex-1 min-w-0 px-4 pb-4 md:px-8 md:pb-8 pt-2">
            <Suspense fallback={<AdminTabFallback />}>
            {tab === "overview" && <OverviewPanel canSeeCollections={tierAllows(tier, "manager")} tier={tier} />}
            {TODAYS_OPS_ENABLED && tab === "todays_ops" && <TodaysOps />}
            {FLEET_CALENDAR_ENABLED && tab === "fleet_calendar" && <FleetCalendar />}
            {VEHICLE_TURNAROUND_ENABLED && tab === "vehicle_turnaround" && <VehicleTurnaround />}
            {RENT_RECONCILIATION_ENABLED && tab === "rent_reconciliation" && <RentReconciliationPanel />}
            {OWNER_FINANCE_SNAPSHOT_ENABLED && tab === "owner_finance_snapshot" && <OwnerFinanceSnapshotPanel />}
            {RENEWALS_DUE_ENABLED && tab === "renewals_due" && <RenewalsDue />}
            {REVENUE_FORECAST_ENABLED && tab === "revenue_forecast" && <RevenueForecastPanel />}
            {tab === "drivers" && (
              <DriversPanel initialOpenId={urlRecordId ?? undefined} isOwner={tier === "owner"} isManager={tierAllows(tier, "manager")} canManageWaitlist={tierAllows(tier, "manager")} canViewOnboarding={tierAllows(tier, "manager")} canIssueCardLink={tierAllows(tier, "manager")} urlFilter={urlFilter ?? undefined} />
            )}
            {tab === "dnc" && <DncPanel canRemove={tierAllows(tier, "manager")} />}
            {tab === "add_drivers" && tierAllows(tier, "manager") && <AddDriverRequestsPanel />}
            {tab === "vehicles" && <VehiclesPanel autoOpenAdd={urlAdd} openId={urlRecordId} canSeeMaintenanceDue={tierAllows(tier, "manager")} canManageListing={tierAllows(tier, "manager")} listState={{ q: search?.q, status: search?.vstatus, body: search?.body, partner: search?.partner, sort: search?.sort, page: search?.page, view: search?.view, ready: search?.ready }} />}
            {tab === "bookings" && (
              <BookingsWorkspace
                openId={urlRecordId}
                canViewBoard={tierAllows(tier, "manager")}
                canViewConversion={tierAllows(tier, "manager")}
                canManageReservations={tierAllows(tier, "manager")}
                view={search?.view}
                listState={{
                  q: search?.q,
                  phase: search?.phase,
                  sort: search?.sort,
                  page: search?.page,
                  vehicle: search?.vehicle,
                }}
              />
            )}
            {tab === "fleet_inbox" && <FleetInboxPanel isManager={tierAllows(tier, "manager")} />}
            {tab === "partners" && <PartnersPanel externalSearch={partnerSearch} />}
            {tab === "documents" && <DocumentsPanel />}
            {tab === "payments" && <PaymentsPanel initialFilter={urlFilter ?? undefined} autoOpenAdd={urlAdd} tier={tier} initialRecordId={urlRecordId ?? undefined} />}
            {tab === "maintenance" && <MaintenancePanel autoOpenAdd={urlAdd} />}
            {tab === "vendors" && <VendorsPanel initialTypeFilter={urlFilter ?? "all"} />}
            {RENTER_PORTAL_ENABLED && tab === "vendors" && <RenterVendorsPanel />}
            {tab === "inspections" && <InspectionsPanel />}
            {tab === "charges" && <ChargesPanel />}
            {tab === "stripe_match" && <StripeMatchPanel />}
            {tab === "collections_watch" && <CollectionsWatchPanel />}
            {tab === "deposits_ledger" && <DepositsLedgerPanel />}
            {tab === "weekly_cash_flow" && <WeeklyCashFlowPanel />}
            {tab === "issues" && (
              <IssuesPanel
                seedIssueId={search.issue ?? null}
                initialSource={urlFilter === "driver" ? "driver" : urlFilter === "incident" ? "incident" : "all"}
              />
            )}
            {INCIDENT_BOARD_ENABLED && tab === "incident_board" && <IncidentBoard />}
            {tab === "accounting" && tierAllows(tier, "manager") && <AccountingPanel tier={tier} search={search} />}
            {UNIFIED_FINANCE_ENDPOINT_ENABLED && tab === "finance" && <UnifiedFinancePanel />}
            {TOLLS_TICKETS_LEDGER_ENABLED && tab === "tolls_tickets" && <TollsTickets />}
            {VEHICLE_PROFITABILITY_ENABLED && tab === "vehicle_profit" && <VehicleProfitPanel />}
            {FLEET_AVAILABILITY_ENABLED && tab === "fleet_availability" && (
              <FleetAvailability canOpenWaitingList={tierAllows(tier, "manager")} />
            )}
            {PARTNER_STATEMENT_ENABLED && tab === "partner_statement" && <PartnerStatementPanel />}
            {OWNER_EXPENSE_ENTRY_ENABLED && tab === "expense_entry" && <OwnerExpenseEntryPanel />}
            {ACCOUNTANT_EXPORT_ENABLED && tab === "accountant_export" && <AccountantExportPanel />}
            {TAX_EXPORT_ENABLED && tab === "tax_export" && <TaxExportPanel />}
            {PAYOUT_BREAKDOWN_ENABLED && tab === "payout_breakdown" && <PayoutBreakdownPanel />}
            {BILLING_HEALTH_ENABLED && tab === "billing_health" && <BillingHealthPanel />}
            {FINANCE_DATA_QUALITY_ENABLED && tab === "finance_data_quality" && <FinanceDataQualityPanel />}
            {FINANCE_EXPENSE_CATEGORIES_ENABLED && tab === "expense_categories" && <ExpenseCategoriesPanel />}
            {FINANCE_AR_AGING_ENABLED && tab === "rent_aging" && <RentAgingPanel />}
            {FINANCE_DEPOSIT_LEDGER_ENABLED && tab === "finance_deposit_ledger" && <FinanceDepositLedgerPanel />}
            {STRIPE_RISK_MONITOR_ENABLED && tab === "stripe_risk_monitor" && <StripeRiskMonitorPanel />}
            {STRIPE_PAYOUT_RECON_ENABLED && tab === "stripe_payout_recon" && <StripePayoutReconPanel />}
            {APPLICANT_FUNNEL_ENABLED && tab === "funnel" && <ApplicantFunnelPanel />}
            {RECEIVABLES_AGING_ENABLED && tab === "receivables_aging" && <ReceivablesAgingPanel />}
            {DEPOSIT_LEDGER_ENABLED && tab === "deposit_ledger" && <DepositLedgerPanel />}
            {tab === "settings" && <SettingsWorkspace tier={tier} section={search.section ?? null} />}
            </Suspense>
          </main>
        </div>
      </div>
      <MessagesOverlay
        open={msgOpen}
        applicationId={msgApp}
        onSelect={(id) => setMsg(id ?? "inbox")}
        onClose={() => setMsg(null)}
        onUnreadChange={setUnreadMsgs}
      />
    </DncProvider>
  );
}

function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Nav />
      <main className="flex-1">{children}</main>
    </div>
  );
}

function AccessLoading() {
  return (
    <AdminShell>
      <div className="container-real py-32 text-center text-muted-foreground">Loading…</div>
    </AdminShell>
  );
}

function AccessCheckFailed({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => void }) {
  return (
    <AdminShell>
      <div className="container-real py-32 text-center max-w-lg">
        <h1 className="text-2xl font-semibold">Couldn't Check Access</h1>
        <p className="mt-3 text-muted-foreground text-sm">
          The access check didn't finish, so this isn't a permissions decision.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={onRetry} className="rounded-lg bg-real-red px-6 py-2 text-sm font-medium text-primary-foreground">Retry</button>
          <button type="button" onClick={onSignOut} className="rounded-lg border border-border px-6 py-2 text-sm">Sign Out</button>
        </div>
      </div>
    </AdminShell>
  );
}

/**
 * Back-office sign-in. Sign-in only.
 *
 * This used to offer a public "Create Account" toggle, which let anyone mint
 * an auth account for any address. The account itself was inert — no trigger
 * grants a role, and NoAccess below is what an unroled account sees — but it
 * was still an uncontrolled way to occupy an email address, and it fed the
 * squat against driver provisioning: register with a pending applicant's
 * address, and Reserved would resolve their identity to your account.
 * provisionDriverAccount refuses that now; this removes the surface as well.
 *
 * Nothing legitimate depended on it. A new teammate gets an invitation and
 * creates their account at /invite, which is bound to the invited address.
 * A partner signs up at /partner, which is a deliberate step of that
 * onboarding handshake. A driver's account is made for them at Reserved.
 */
function SignIn() {
  const requestReset = useServerFn(requestPasswordReset);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
    setLoading(false);
    if (error) return setErr(error.message);
  }

  // The app had no password recovery at all. Staff lose passwords like
  // everybody else, and without this the only fix was somebody with service
  // role access doing it by hand.
  async function sendReset() {
    if (!email.trim()) return setErr("Enter your email first.");
    setErr(null);
    setLoading(true);
    await requestReset({ data: { email: email.trim() } });
    setLoading(false);
    // Same answer whether or not the address exists — this box must not
    // confirm who has a back-office account.
    setResetSent(true);
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      {/* Left panel — image */}
      <div className="relative hidden lg:block overflow-hidden bg-black">
        <img src={adminHero} alt="" className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/40 pointer-events-none" />
        <div className="relative z-10 p-12">
          <Logo offset={false} />
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex items-center justify-center px-6 py-12 bg-background">
        <div className="w-full max-w-sm">
          <div className="lg:hidden mb-8 flex justify-center">
            <Logo offset={false} />
          </div>
          <h1 className="text-3xl font-semibold">Welcome Back</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Restricted To Authorized Team Members.
          </p>
          <form onSubmit={submit} className="mt-8 space-y-3">
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              required
              placeholder="Email"
              className="w-full bg-soft rounded-lg px-5 py-3 text-sm"
            />
            <div className="relative">
              <input
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                type={showPw ? "text" : "password"}
                required
                minLength={6}
                placeholder="Password"
                className="w-full bg-soft rounded-lg px-5 py-3 pr-12 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-3 flex items-center text-muted-foreground hover:text-foreground"
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {err && <div className="text-sm text-real-red">{err}</div>}
            <button
              disabled={loading}
              className="w-full rounded-lg bg-real-red text-white py-3 text-sm font-medium hover:bg-red-700 transition disabled:opacity-50"
            >
              {loading ? "…" : "Sign In"}
            </button>
          </form>
          {resetSent ? (
            <p className="mt-4 text-xs text-muted-foreground">
              If that address has an account, a reset link is on its way.
            </p>
          ) : (
            <button
              type="button"
              onClick={sendReset}
              disabled={loading}
              className="mt-4 text-xs text-real-red hover:underline font-medium disabled:opacity-50"
            >
              Forgot Your Password?
            </button>
          )}
          {/* No Create Account. Team access arrives by invitation. */}
          <p className="mt-4 text-xs text-muted-foreground">
            Team members join by invitation. Ask an owner to send you one.
          </p>
        </div>
      </div>
    </div>
  );
}

function NoAccess({ onSignOut }: { userId?: string; onSignOut: () => void }) {
  return (
    <AdminShell>
      <div className="container-real py-32 text-center max-w-lg">
        <h1 className="text-2xl font-semibold">Access Restricted</h1>
        <p className="mt-3 text-muted-foreground text-sm">
          This account doesn't have permission to access the management area.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <a href="/portal" className="rounded-lg bg-real-red px-6 py-2 text-sm font-medium text-primary-foreground">Go To Driver Portal</a>
          <button onClick={onSignOut} className="rounded-lg border border-border px-6 py-2 text-sm">Sign Out</button>
        </div>
      </div>
    </AdminShell>
  );
}

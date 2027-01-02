// Back-office navigation model: one grouped business rail → destinations.
// Messages is a global overlay (top-right); Automations and Team live in Settings.
// Pure data + functions (no React state) so it can be tested per role.
// Visibility is convenience only — server functions and RLS stay authoritative.
import {
  Users,
  Car,
  Handshake,
  CreditCard,
  Wrench,
  LayoutDashboard,
  ClipboardCheck,
  ListChecks,
  Truck,
  Receipt,
  ArrowLeftRight,
  Bell,
  Banknote,
  TrendingUp,
  ShieldAlert,
  Wallet,
  Inbox,
  Upload,
  Landmark,
  Ticket,
  PieChart,
  LayoutGrid,
  ScrollText,
  Scale,
  FileSpreadsheet,
  HeartPulse,
  CircleDollarSign,
  BarChart3,
  CalendarClock,
  CalendarRange,
  RotateCcw,
  RefreshCw,
  PhoneOff,
  UserPlus,
  FileSignature,
  type LucideIcon,
  HandCoins,
  ListTodo,
} from "lucide-react";
import { tierAllows, type StaffTier } from "@/lib/roles";
import { ACCOUNTING_TAB, ACCOUNTING_TITLE, isLegacyAccountingTab, isLegacyPaymentsTab } from "@/lib/accounting-nav";
import { TOLLS_TICKETS_LEDGER_ENABLED } from "@/lib/tolls-tickets-flag";
import { INCIDENT_BOARD_ENABLED } from "@/lib/incident-board";
import { FLEET_AVAILABILITY_ENABLED } from "@/lib/fleet-availability";
import { OWNER_PNL_ENABLED } from "@/lib/owner-pnl-flag";
import { FINANCE_DEPOSIT_LEDGER_ENABLED } from "@/lib/finance-deposit-ledger-flag";
import { APPLICANT_FUNNEL_ENABLED } from "@/lib/applicant-funnel";
import { TODAYS_OPS_ENABLED } from "@/lib/todays-ops-flag";
import { DEPOSIT_LEDGER_ENABLED } from "@/lib/deposit-ledger-flag";
import { VEHICLE_TURNAROUND_ENABLED } from "@/lib/vehicle-turnaround-flag";
import { RENEWALS_DUE_ENABLED } from "@/lib/renewals-due-flag";
import { DEPOSITS_LEDGER_ENABLED } from "@/lib/deposits-ledger-flag";
import { FIXED_COSTS_ENABLED } from "@/lib/fixed-costs-flag";

export type TabDef = {
  id: string;
  label: string;
  icon: LucideIcon;
  minTier: StaffTier;
  /** Contextual-nav group. Omitted = reachable but not listed (e.g. "shops" lives under Vendors). */
  group?: Group;
  description: string;
};

// Accounting (Dolmar t870u, Nov 30 2026): Expenses, P&L and Fixed Costs are one
// Accounting page under BUSINESS, so the separate ACCOUNTING section is gone.
export const GROUP_ORDER = ["HOME", "PEOPLE", "RENTALS", "FLEET", "BUSINESS", "MANAGE"] as const;
export type Group = (typeof GROUP_ORDER)[number];

/** Stored group ids stay uppercase. The rail and settings menu show Title Case. */
export function navGroupLabel(group: string): string {
  const word = group.toLowerCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export const TABS: readonly TabDef[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, minTier: "coordinator", group: "HOME", description: "Pipeline, Fleet And Revenue At A Glance" },
  // Team Tasks (Jan 2 2027): team to-dos with an optional vehicle, rental or renter. Team only.
  { id: "tasks", label: "Tasks", icon: ListTodo, minTier: "coordinator", group: "HOME", description: "Team To-Dos" },
  { id: "drivers", label: "Drivers", icon: Users, minTier: "coordinator", group: "PEOPLE", description: "Manage Applicants, Active Renters And Driver Lifecycle" },
  // Internal Do Not Contact list (public.dnc_list), a tab inside the Drivers workspace (no rail entry of its own).
  // Any staff tier reads and adds; Manager+ removes (server-checked).
  { id: "dnc", label: "DNC", icon: PhoneOff, minTier: "coordinator", description: "Everyone On The Internal Do Not Contact List" },
  // Add Driver requests from the Driver Portal (public.additional_driver_requests), a tab inside the Drivers workspace.
  // Manager+ only, the same tier that reads additional drivers and works the insurance step (server-checked).
  { id: "add_drivers", label: "Add Driver", icon: UserPlus, minTier: "manager", description: "Renter Requests To Add A Driver" },
  // Bookings: reservations (Reserved), who is out (Active), and past rentals.
  // Coordinator-visible so staff can open paperwork; the Active board stays
  // Manager+ on the server. Old ?tab=bookings links redirect here.
  {
    id: "bookings",
    label: "Bookings",
    icon: ListChecks,
    minTier: "coordinator",
    group: "RENTALS",
    description: "Reservations, Active Rentals And Past Bookings",
  },
  // Payments lives under Earnings (no rail entry). Old ?tab=payments links still resolve.
  { id: "payments", label: "Payments", icon: CreditCard, minTier: "manager", description: "Rent, Reservation Fees, Balances And Incidentals" },
  { id: "charges", label: "Charges", icon: Receipt, minTier: "manager", description: "Tolls And Violations, Matched To The Renter Who Had The Car" },
  { id: "deposits_ledger", label: "Reservation Fees", icon: Banknote, minTier: "manager", description: "Stripe Refunds, Reservation Fees Held And The Period Net" },
  { id: "vehicles", label: "Vehicles", icon: Car, minTier: "coordinator", group: "FLEET", description: "Fleet Inventory & Vehicle Status" },
  { id: "fleet_inbox", label: "Inbox", icon: Inbox, minTier: "coordinator", group: "FLEET", description: "Drop Fleet Files — Sorted, Matched To Vehicles And Ready For Review" },
  // Renewals (Dolmar, Jan 2 2027): registration, insurance, licenses and service dates with cost totals.
  { id: "renewals", label: "Renewals", icon: CalendarClock, minTier: "manager", group: "FLEET", description: "" },
  { id: "maintenance", label: "Service", icon: Wrench, minTier: "manager", group: "FLEET", description: "Maintenance, Inspections And Issues" },
  { id: "inspections", label: "Inspections", icon: ClipboardCheck, minTier: "coordinator", description: "Pre-Delivery And Return Checklists With Photo Proof" },
  // Issues lives inside Service as its third toggle (Dolmar, Nov 30 2026). No rail
  // entry; ?tab=issues still opens it with Service highlighted. Same Manager+ access.
  { id: "issues", label: "Issues", icon: ShieldAlert, minTier: "manager", description: "Accidents, Claims, Breakdowns And Driver Reports" },
  // Accounting (t870u): Overview | Payments | Expenses (Ledger | Fixed | Reimbursements) in one page.
  // Manager+ like the old Expenses and Payments pages; Owner-only parts stay Owner-only inside (lib/accounting-nav.ts).
  { id: "accounting", label: ACCOUNTING_TITLE, icon: Landmark, minTier: "manager", group: "BUSINESS", description: "Manage Revenue, Expenses And Profitability" },
  { id: "vendors", label: "Vendors", icon: Truck, minTier: "coordinator", description: "Every Vendor We Work With — Repair Shops, Towing, GPS, Insurance" },
  { id: "partners", label: "Owners", icon: Handshake, minTier: "manager", group: "BUSINESS", description: "Lenders And Owners" },
  // Documents (Dolmar t956u/t957u): one place to fill and send eSign documents.
  // Owner Agreement is the first template; rental, swap and uploaded PDFs keep
  // their existing send paths and are listed here with where to send them.
  { id: "documents", label: "Documents", icon: FileSignature, minTier: "manager", group: "BUSINESS", description: "Fill And Send Agreements For eSign" },
  // Settings is opened from the profile dropdown, not the rail — the tab stays reachable (deep links / LEGACY_TABS).
];

/** Old destinations that now live elsewhere; bookmarks resolve through this. */
export const LEGACY_TABS: Record<string, { tab: string; section?: string; filter?: string; vstatus?: string; messages?: true }> = {
  available_cars: { tab: "vehicles", vstatus: "available" },
  automations: { tab: "settings", section: "automations" },
  team: { tab: "settings", section: "team" },
  messages: { tab: "overview", messages: true },
  websites: { tab: "settings", section: "website" },
  activity: { tab: "settings", section: "activity" },
  waitlist: { tab: "drivers", filter: "waitlist" },
  shops: { tab: "vendors", filter: "repair_shop" },
  incidents: { tab: "issues" },
  driver_issues: { tab: "issues", filter: "driver" },
  // Active Rentals folded into Bookings; keep old links working.
  active_rentals: { tab: "bookings" },
  // Expenses, P&L (owner_pnl, pnl) and Fixed Costs now open Accounting: see LEGACY_ACCOUNTING_TABS in lib/accounting-nav.ts.
};

/** Settings workspace menu. Only sections with real settings/functionality. */
export type SettingsSectionDef = { id: string; label: string; group: string; minTier: StaffTier };
export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  { id: "company", label: "Company", group: "GENERAL", minTier: "owner" },
  { id: "website", label: "Website", group: "GENERAL", minTier: "manager" },
  { id: "maintenance", label: "Maintenance", group: "FLEET", minTier: "manager" },
  { id: "safe_autofill", label: "Autofill", group: "FLEET", minTier: "owner" },
  { id: "media", label: "Media", group: "FLEET", minTier: "owner" },
  { id: "vehicle_defaults", label: "Pricing", group: "RENTALS", minTier: "manager" },
  { id: "rental_terms", label: "Terms", group: "RENTALS", minTier: "owner" },
  { id: "deposits", label: "Reservation Fees", group: "RENTALS", minTier: "owner" },
  { id: "applications", label: "Applications", group: "RENTALS", minTier: "owner" },
  { id: "payments", label: "Payments", group: "PAYMENTS", minTier: "owner" },
  { id: "partners", label: "Owners", group: "BUSINESS", minTier: "owner" },
  { id: "notifications", label: "Notifications", group: "COMMUNICATIONS", minTier: "owner" },
  { id: "automations", label: "Automations", group: "AUTOMATION", minTier: "manager" },
  { id: "team", label: "Team", group: "TEAM", minTier: "owner" },
  { id: "activity", label: "Activity", group: "TEAM", minTier: "manager" },
];
export function visibleSettingsSections(tier: StaffTier | null): SettingsSectionDef[] {
  return SETTINGS_SECTIONS.filter((s) => tierAllows(tier, s.minTier));
}

/** Old Settings section ids → current ones. Bookmarks and in-app links resolve through this. */
export const SETTINGS_SECTION_ALIASES: Record<string, string> = {
  photo_enhancement: "media",
  photo_reading: "media",
  vehicle_photos: "media",
  esign: "media",
  agreement_templates: "media",
  agreements: "media",
};

/** Resolve a Settings ?section= value, including legacy ids. */
export function resolveSettingsSection(section: string | null | undefined): string | null {
  if (!section) return null;
  return SETTINGS_SECTION_ALIASES[section] ?? section;
}

/** Shown only while Fleet Availability is compiled on. Kept out of TABS so a dark build cannot list it. */
const FLEET_AVAILABILITY_TAB: TabDef = {
  id: "fleet_availability",
  label: "Fleet Availability",
  icon: LayoutGrid,
  minTier: "coordinator",
  group: "FLEET",
  description: "Which Cars Are Available, Rented, In Shop, Or Not Rentable",
};

function spliceAfter<T extends { id: string }>(entries: T[], afterId: string, item: T): T[] {
  const next = [...entries];
  const at = next.findIndex((entry) => entry.id === afterId);
  next.splice(at === -1 ? next.length : at + 1, 0, item);
  return next;
}

/** Shown only while Today's Ops is compiled on. Kept out of TABS so a dark build cannot list it. */
const TODAYS_OPS_TAB: TabDef = {
  id: "todays_ops",
  label: "Today's Ops",
  icon: CalendarClock,
  minTier: "manager",
  group: "HOME",
  description: "Pickups, Returns, Payments And Open Issues For Today",
};

/** Shown only while Vehicle Turnaround is compiled on. Kept out of TABS so a dark build cannot list it. */
const VEHICLE_TURNAROUND_TAB: TabDef = {
  id: "vehicle_turnaround",
  label: "Vehicle Turnaround",
  icon: RotateCcw,
  minTier: "manager",
  group: "FLEET",
  description: "Vehicles Between Rentals, Longest Idle First",
};

/** Shown only while Rental Renewal Due is compiled on. Kept out of TABS so a dark build cannot list it. */
const RENEWALS_DUE_TAB: TabDef = {
  id: "renewals_due",
  label: "Renewal Due",
  icon: RefreshCw,
  minTier: "manager",
  group: "RENTALS",
  description: "Active Rentals With A Billing Or End Date In The Next 7 Days",
};

/** Shown only while Deposit Ledger is compiled on. Kept out of TABS so a dark build cannot list it. */
const DEPOSIT_TAB: TabDef = {
  id: "deposit_ledger",
  label: "Fee Ledger",
  icon: Banknote,
  minTier: "manager",
  group: "BUSINESS",
  description: "Reservation Fees Held, Due Back, Or Unknown",
};

/** Shown only while Deposit Ledger is compiled on. Kept out of TABS so a dark build cannot list it. */
const FINANCE_DEPOSIT_LEDGER_TAB: TabDef = {
  id: "finance_deposit_ledger",
  label: "Fee Ledger",
  icon: CircleDollarSign,
  minTier: "manager",
  group: "BUSINESS",
  description: "Reservation Fees Collected, Held, Applied, Refunded, And Still Held",
};

function withFinanceDepositLedger<T extends TabDef>(tabs: T[], tier: StaffTier | null, href?: string): T[] {
  if (!FINANCE_DEPOSIT_LEDGER_ENABLED || !tierAllows(tier, "manager")) return tabs;
  const next = [...tabs];
  const at = next.findIndex((t) => t.id === "accounting");
  const entry = href ? { ...FINANCE_DEPOSIT_LEDGER_TAB, href } : FINANCE_DEPOSIT_LEDGER_TAB;
  next.splice(at + 1, 0, entry as T);
  return next;
}

/** Shown only while Tolls And Tickets is compiled on. Kept out of TABS so a dark build cannot list it. */
const TOLLS_TAB: TabDef = {
  id: "tolls_tickets",
  label: "Tolls And Tickets",
  icon: Ticket,
  minTier: "manager",
  group: "RENTALS",
  description: "Tolls, Tickets, And Violations For Each Rental And Vehicle",
};

function withTolls(tabs: TabDef[], tier: StaffTier | null): TabDef[] {
  if (!TOLLS_TICKETS_LEDGER_ENABLED || !tierAllows(tier, "manager")) return tabs;
  const next = [...tabs];
  const at = next.findIndex((t) => t.id === "bookings");
  next.splice(at + 1, 0, TOLLS_TAB);
  return next;
}

/**
 * Direct ?tab=tolls_tickets. Null means this URL is some other tab.
 * While the flag is off, Overview is chosen before the role lookup returns.
 */
export function resolveTollsTicketsTab(urlTab: string | null | undefined, tier: StaffTier | null): "tolls_tickets" | "overview" | null {
  if (urlTab !== "tolls_tickets") return null;
  if (!TOLLS_TICKETS_LEDGER_ENABLED || (tier && !tierAllows(tier, "manager"))) return "overview";
  return "tolls_tickets";
}

/** Shown only while the applicant funnel is compiled on. Kept out of TABS so a dark build cannot list it. */
const FUNNEL_TAB: TabDef = {
  id: "funnel",
  label: "Applicant Funnel",
  icon: BarChart3,
  minTier: "manager",
  group: "PEOPLE",
  description: "Application Counts And Conversion For An Eastern Time Range",
};

/** Shown only while the Incident Board flag is on. Kept out of TABS so a dark build cannot list it. */
const INCIDENT_BOARD_TAB: TabDef = {
  id: "incident_board",
  label: "Incident Board",
  icon: ShieldAlert,
  minTier: "coordinator",
  group: "FLEET",
  description: "Open Accidents, Damage And Breakdowns",
};

/** Shown only while Monthly Owner P&L is compiled on. Kept out of TABS so a dark build cannot list it. */
const OWNER_PNL_TAB: TabDef = {
  id: "owner_pnl",
  label: "P&L",
  icon: Scale,
  minTier: "owner",
  description: "",
};

/** Accounting > Fixed Costs: monthly insurance and GPS tally. Owner only; kept out of TABS so a dark build cannot list it. */
export const FIXED_COSTS_TAB: TabDef = {
  id: "fixed_costs",
  label: "Fixed Costs",
  icon: CircleDollarSign,
  minTier: "owner",
  description: "Monthly Insurance And GPS Costs For Every Renter And Vehicle",
};

/** Old Owner-only tab ids. They now open Accounting (Overview, Expenses > Fixed); never listed on the rail. */
export const ACCOUNTING_TAB_IDS = ["owner_pnl", "fixed_costs"] as const;

// P&L and Fixed Costs live inside Accounting now (t870u): neither is a rail entry any more.
function withFixedCosts<T extends TabDef>(tabs: T[], tier: StaffTier | null, href?: string, enabled = false): T[] {
  if (!enabled || !tierAllows(tier, "owner")) return tabs;
  const next = [...tabs];
  const pnl = next.findIndex((t) => t.id === "owner_pnl");
  const entry = href ? { ...FIXED_COSTS_TAB, href } : FIXED_COSTS_TAB;
  next.splice(pnl >= 0 ? pnl + 1 : next.length, 0, entry as T);
  return next;
}

function withOwnerPnl<T extends TabDef>(tabs: T[], tier: StaffTier | null, href?: string, enabled = false): T[] {
  if (!enabled || !OWNER_PNL_ENABLED || !tierAllows(tier, "owner")) return tabs;
  const next = [...tabs];
  const at = next.findIndex((t) => t.id === "partners");
  const entry = href ? { ...OWNER_PNL_TAB, href } : OWNER_PNL_TAB;
  next.splice(at + 1, 0, entry as T);
  return next;
}

export function visibleTabs(tier: StaffTier | null): TabDef[] {
  const tabs = TABS.filter((t) => tierAllows(tier, t.minTier));
  if (!APPLICANT_FUNNEL_ENABLED || !tierAllows(tier, "manager")) return withFinance(tabs, tier);
  return withFinance(insertFunnel(tabs), tier);
}

function insertFunnel(tabs: TabDef[]): TabDef[] {
  const next = [...tabs];
  const at = next.findIndex((tab) => tab.id === "drivers");
  next.splice(at + 1, 0, FUNNEL_TAB);
  return next;
}

function withFinance(tabs: TabDef[], tier: StaffTier | null): TabDef[] {
  let next = withTolls(tabs, tier);
  if (TODAYS_OPS_ENABLED && tierAllows(tier, "manager")) {
    next = spliceAfter(next, "overview", TODAYS_OPS_TAB);
  }
  if (VEHICLE_TURNAROUND_ENABLED && tierAllows(tier, "manager")) {
    next = spliceAfter(next, "vehicles", VEHICLE_TURNAROUND_TAB);
  }
  if (RENEWALS_DUE_ENABLED && tierAllows(tier, "manager")) {
    next = spliceAfter(next, "bookings", RENEWALS_DUE_TAB);
  }
  if (FLEET_AVAILABILITY_ENABLED && tierAllows(tier, "coordinator")) {
    next = spliceAfter(next, "vehicles", FLEET_AVAILABILITY_TAB);
  }
  if (INCIDENT_BOARD_ENABLED && tierAllows(tier, "coordinator")) {
    const at = next.findIndex((t) => t.id === "issues");
    const insertAt = at >= 0 ? at : next.findIndex((t) => t.id === "maintenance");
    next.splice(insertAt >= 0 ? insertAt : next.length, 0, INCIDENT_BOARD_TAB);
  }
  const extra: TabDef[] = [];
  if (DEPOSIT_LEDGER_ENABLED && tierAllows(tier, "manager")) extra.push(DEPOSIT_TAB);
  if (!extra.length) return withFixedCosts(withFinanceDepositLedger(withOwnerPnl(next, tier), tier), tier);
  const at = next.findIndex((t) => t.id === "accounting");
  next.splice(at + 1, 0, ...extra);
  return withFixedCosts(withFinanceDepositLedger(withOwnerPnl(next, tier), tier), tier);
}

/**
 * Consolidated workspaces: one rail entry, several tabs. Each tab keeps its
 * own id, minTier, panel and server checks — this only groups them.
 */
export const WORKSPACE_TABS: Record<string, readonly { id: string; label: string }[]> = {
  drivers: [{ id: "drivers", label: "Drivers" }, { id: "dnc", label: "DNC" }, { id: "add_drivers", label: "Add Driver" }],
  payments: [{ id: "payments", label: "Payments" }, { id: "charges", label: "Charges" }, { id: "deposits_ledger", label: "Reservation Fees" }],
  maintenance: [{ id: "maintenance", label: "Maintenance" }, { id: "inspections", label: "Inspections" }, { id: "issues", label: "Issues" }],
  partners: [{ id: "partners", label: "Owners" }, { id: "vendors", label: "Vendors" }],
};

/**
 * Workspace tabs shown as their own button beside the section toggle instead of inside it
 * (Dolmar, Nov 29 2026: Add Driver sits apart from Drivers | DNC). Still workspace tabs:
 * same id, minTier, panel and rail highlight.
 */
export const WORKSPACE_ACTION_TABS: ReadonlySet<string> = new Set(["add_drivers"]);

/** Which rail entry is highlighted for a tab (DNC → Drivers, Add Driver → Drivers, Payments/Charges → Earnings, Inspections → Service, Issues → Service, Vendors → Partners). */
export function navOwner(tab: string): string {
  if (tab === "payments" || tab === "charges" || tab === "deposits_ledger") return "accounting";
  for (const [parent, kids] of Object.entries(WORKSPACE_TABS)) if (kids.some((k) => k.id === tab)) return parent;
  return tab;
}

export type PaymentsWorkspaceOptions = {
  /** Reservation deposit setting On → show Deposits. */
  reservationDepositEnabled?: boolean;
};

/** Workspace tabs this tier may open (never broadens: each tab keeps its minTier). */
export function visibleWorkspaceTabs(
  parent: string,
  tier: StaffTier | null,
  options?: PaymentsWorkspaceOptions,
) {
  const kids = WORKSPACE_TABS[parent] ?? [{ id: parent, label: "" }];
  return kids.filter((k) => {
    const def = TABS.find((t) => t.id === k.id);
    if (!def || !tierAllows(tier, def.minTier)) return false;
    if (parent !== "payments") return true;
    // Deposits: hide until reservation deposits are on (or the source flag is on).
    if (k.id === "deposits_ledger") {
      return DEPOSITS_LEDGER_ENABLED || options?.reservationDepositEnabled === true;
    }
    return true;
  });
}

/** Rail entries: a workspace shows if any of its tabs is allowed; it links to the first allowed tab. */
export function railEntries(tier: StaffTier | null): (TabDef & { href: string })[] {
  let entries = TABS.filter((t) => t.group)
    .map((t) => ({ ...t, href: visibleWorkspaceTabs(t.id, tier)[0]?.id ?? "" }))
    .filter((t) => t.href);
  if (TOLLS_TICKETS_LEDGER_ENABLED && tierAllows(tier, "manager")) {
    const at = entries.findIndex((t) => t.id === "bookings");
    entries.splice(at + 1, 0, { ...TOLLS_TAB, href: "tolls_tickets" });
  }
  if (TODAYS_OPS_ENABLED && tierAllows(tier, "manager")) {
    entries = spliceAfter(entries, "overview", { ...TODAYS_OPS_TAB, href: "todays_ops" });
  }
  if (VEHICLE_TURNAROUND_ENABLED && tierAllows(tier, "manager")) {
    entries = spliceAfter(entries, "vehicles", { ...VEHICLE_TURNAROUND_TAB, href: "vehicle_turnaround" });
  }
  if (RENEWALS_DUE_ENABLED && tierAllows(tier, "manager")) {
    entries = spliceAfter(entries, "bookings", { ...RENEWALS_DUE_TAB, href: "renewals_due" });
  }
  if (FLEET_AVAILABILITY_ENABLED && tierAllows(tier, "coordinator")) {
    entries = spliceAfter(entries, "vehicles", { ...FLEET_AVAILABILITY_TAB, href: "fleet_availability" });
  }
  if (INCIDENT_BOARD_ENABLED && tierAllows(tier, "coordinator")) {
    const at = entries.findIndex((t) => t.id === "issues");
    const insertAt = at >= 0 ? at : entries.findIndex((t) => t.id === "maintenance");
    entries.splice(insertAt >= 0 ? insertAt : entries.length, 0, { ...INCIDENT_BOARD_TAB, href: "incident_board" });
  }
  if (APPLICANT_FUNNEL_ENABLED && tierAllows(tier, "manager")) {
    const drivers = entries.findIndex((t) => t.id === "drivers");
    entries.splice(drivers + 1, 0, { ...FUNNEL_TAB, href: "funnel" });
  }
  const extra: (TabDef & { href: string })[] = [];
  if (DEPOSIT_LEDGER_ENABLED && tierAllows(tier, "manager")) extra.push({ ...DEPOSIT_TAB, href: "deposit_ledger" });
  if (!extra.length) {
    return withFixedCosts(withFinanceDepositLedger(withOwnerPnl(entries, tier, "owner_pnl"), tier, "finance_deposit_ledger"), tier, "fixed_costs");
  }
  const at = entries.findIndex((t) => t.id === "accounting");
  entries.splice(at + 1, 0, ...extra);
  return withFixedCosts(withFinanceDepositLedger(withOwnerPnl(entries, tier, "owner_pnl"), tier, "finance_deposit_ledger"), tier, "fixed_costs");
}

/** `accounting` itself, or an old destination that now lives inside it (expenses, owner_pnl, pnl, fixed_costs, payments, ...). */
export function resolvesToAccounting(urlTab: string | null | undefined): boolean {
  return urlTab === ACCOUNTING_TAB || isLegacyAccountingTab(urlTab) || isLegacyPaymentsTab(urlTab);
}

/** Global "+ Create" — each entry is an existing flow reached by deep link. */
/** `search` adds keys to the add=1 link (Add Reimbursement opens Accounting > Expenses > Reimbursements). */
export type CreateAction = { id: string; label: string; icon: LucideIcon; tab: string; add: boolean; minTier: StaffTier; search?: Readonly<Record<string, string>> };
export const CREATE_ACTIONS: readonly CreateAction[] = [
  { id: "vehicle", label: "Vehicle", icon: Car, tab: "vehicles", add: true, minTier: "coordinator" },
  { id: "fleet_files", label: "Files", icon: Upload, tab: "fleet_inbox", add: false, minTier: "coordinator" },
  { id: "service", label: "Service", icon: Wrench, tab: "maintenance", add: true, minTier: "manager" },
  { id: "payment", label: "Payment", icon: CreditCard, tab: "accounting", add: true, minTier: "manager", search: { view: "payments" } },
  { id: "expense", label: "Expense", icon: Wallet, tab: "accounting", add: true, minTier: "manager", search: { view: "expenses", sub: "ledger" } },
  // Accounting has no page button (Dolmar t874u); its adds live here.
  { id: "reimbursement", label: "Reimbursement", icon: HandCoins, tab: "accounting", add: true, minTier: "manager", search: { view: "expenses", sub: "reimbursements" } },
];

/**
 * Where the admin shell is. An unknown tab renders Overview. A direct link to
 * a flag-gated screen falls back while that flag is off, including before the
 * role lookup returns.
 */
export function resolveAdminTab(args: {
  urlTab: string | null;
  tier: StaffTier | null;
  navTabs: readonly { id: string }[];
}): string {
  if (args.urlTab === "settings") return "settings";
  if (args.urlTab === "incident_board") {
    if (!INCIDENT_BOARD_ENABLED || (args.tier && !tierAllows(args.tier, "coordinator"))) return "overview";
    return "incident_board";
  }
  if (args.urlTab === "fleet_availability") {
    if (!FLEET_AVAILABILITY_ENABLED || (args.tier && !tierAllows(args.tier, "coordinator"))) return "overview";
    return "fleet_availability";
  }
  // Old Expenses, P&L, Fixed Costs, and Payments links open Accounting. The page
  // narrows the view to what the tier may open; Coordinators land on Overview.
  if (resolvesToAccounting(args.urlTab)) {
    if (args.tier && !tierAllows(args.tier, "manager")) return "overview";
    return "accounting";
  }
  if (args.urlTab === "funnel") {
    if (!APPLICANT_FUNNEL_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "funnel";
  }
  if (args.urlTab === "todays_ops") {
    if (!TODAYS_OPS_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "todays_ops";
  }
  if (args.urlTab === "deposit_ledger") {
    if (!DEPOSIT_LEDGER_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "deposit_ledger";
  }
  if (args.urlTab === "vehicle_turnaround") {
    if (!VEHICLE_TURNAROUND_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "vehicle_turnaround";
  }
  if (args.urlTab === "renewals_due") {
    if (!RENEWALS_DUE_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "renewals_due";
  }
  if (args.urlTab === "finance_deposit_ledger") {
    if (!FINANCE_DEPOSIT_LEDGER_ENABLED || (args.tier && !tierAllows(args.tier, "manager"))) return "overview";
    return "finance_deposit_ledger";
  }
  if (args.urlTab === "deposits_ledger") {
    // Hidden from the Payments workspace until reservation deposits are On (or the source flag).
    // A deep link still resolves for managers; the panel/server refuse when both are Off.
    if (args.tier && !tierAllows(args.tier, "manager")) return "overview";
    return "accounting";
  }
  if (!args.urlTab || !TABS.some((t) => t.id === args.urlTab)) return "overview";
  if (args.tier && !args.navTabs.some((t) => t.id === args.urlTab)) return "overview";
  return args.urlTab;
}

export function visibleCreateActions(tier: StaffTier | null): CreateAction[] {
  return CREATE_ACTIONS.filter((a) => tierAllows(tier, a.minTier));
}

/** Tabs that accept `add=1` to open their creation flow. */
export const ADD_TABS = ["vehicles", "accounting"] as const;

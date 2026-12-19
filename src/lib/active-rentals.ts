import type { DealRecord } from "@/lib/deal-schedule";
// Read-only rules for the Active Rentals board. No database access.
//
// Money, incidents, and driver issues are manager data. A failed read stays
// null so the board never prints a zero in place of a query that did not load.

import { isIssueClosed } from "@/lib/driver-issues";
import { isRentRow } from "@/lib/payment-category";
import { type DailyRentPlan } from "@/lib/rent-standing";
import { autopayNextCharge, isAutopayOn } from "@/lib/autopay-status";
import { owedBreakdownLabel, rentalLedger, type ChargeKind, type LedgerPayment, type RentalLedger } from "@/lib/rental-ledger";

/** Same window the vehicle profile already uses for plate, registration, and insurance. */
export const DOCUMENT_EXPIRING_DAYS = 45;

const CLOSED_INCIDENTS = new Set(["closed", "written_off"]);

export function isOpenIncidentStatus(status: string | null | undefined): boolean {
  return !CLOSED_INCIDENTS.has(String(status ?? "").trim().toLowerCase());
}

/** YYYY-MM-DD in America/New_York. */
export function etDateISO(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function dateOnly(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  if (!match) return null;
  const [, month, day] = match[1].split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return match[1];
}

/** Calendar days from `from` to `to`. Null when either date is missing. */
export function calendarDaysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = dateOnly(from);
  const b = dateOnly(to);
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

/** Oct 21, 2026 ET. Date-only values stay on that calendar day. */
export function formatBoardDate(value: string | null | undefined): string {
  const day = dateOnly(value);
  if (!day) return "";
  const [year, month, date] = day.split("-").map(Number);
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, date, 16)));
  return `${formatted} ET`;
}

export function weeksIn(startDate: string | null | undefined, today: string): number | null {
  const days = calendarDaysBetween(startDate, today);
  if (days == null) return null;
  if (days < 0) return 0;
  return Math.floor(days / 7);
}

/**
 * Compact rental tenure for a list row: "8 wks", "1 wk", "3 days", "1 day".
 * Day count is calendarDaysBetween, the same span Bookings uses for Weeks.
 * Under 7 days stays in days; 7 or more is whole weeks (floor), matching weeksIn.
 */
export function rentalTenureLabel(startDate: string | null | undefined, through: string | null | undefined): string | null {
  const days = calendarDaysBetween(startDate, through);
  if (days == null || days < 0) return null;
  if (days < 7) return days === 1 ? "1 day" : `${days} days`;
  const weeks = Math.floor(days / 7);
  return weeks === 1 ? "1 wk" : `${weeks} wks`;
}

/** Days past next_payment_due. Null when the due date is missing. Zero when it is today or later. */
export function overdueDays(nextPaymentDue: string | null | undefined, today: string): number | null {
  const days = calendarDaysBetween(nextPaymentDue, today);
  if (days == null) return null;
  return Math.max(0, days);
}

/** Payment statuses that mean a week's rent is still owed. */
export const UNPAID_PAYMENT_STATUSES = new Set(["failed", "overdue", "past_due", "late", "unpaid", "collections"]);

/** Due date (YYYY-MM-DD) of the rental's oldest still-unpaid payment row, or null. */
export function oldestUnpaidDue(rentalId: string, payments: PaymentFact[]): string | null {
  let oldest: string | null = null;
  for (const p of payments) {
    if (p.rentalId !== rentalId) continue;
    if (!UNPAID_PAYMENT_STATUSES.has(String(p.status ?? "").trim().toLowerCase())) continue;
    const due = dateOnly(p.dueDate);
    if (due && (oldest == null || due < oldest)) oldest = due;
  }
  return oldest;
}

/**
 * Days overdue counted from the oldest unpaid week: an older failed charge is
 * still owed after next_payment_due has moved on to a newer week. Falls back
 * to next_payment_due when no unpaid row exists.
 */
export function rentalOverdueDays(nextPaymentDue: string | null | undefined, oldestUnpaid: string | null, today: string): number | null {
  const fromDue = overdueDays(nextPaymentDue, today);
  const fromUnpaid = oldestUnpaid ? overdueDays(oldestUnpaid, today) : null;
  if (fromDue == null) return fromUnpaid;
  if (fromUnpaid == null) return fromDue;
  return Math.max(fromDue, fromUnpaid);
}

export function documentsExpiring(dates: Array<string | null | undefined>, today: string): boolean {
  return dates.some((value) => {
    const days = calendarDaysBetween(today, value);
    return days != null && days <= DOCUMENT_EXPIRING_DAYS;
  });
}

export type ReadResult<T> = { ok: true; rows: T[] } | { ok: false };

export type ActiveRentalSource = {
  id: string;
  driverId: string;
  driverName: string;
  applicationId: string | null;
  vehicleId: string | null;
  vehicleLabel: string;
  vehicleVinLast6?: string | null;
  vehicleUnit?: string | null;
  startDate: string;
  weeklyRate: number | null;
  nextPaymentDue: string | null;
  autopayActive?: boolean | null;
  stripeSubscriptionId?: string | null;
  /** rentals.autopay_next_charge_on (webhook-synced Stripe next charge date). */
  autopayNextChargeOn?: string | null;
  balanceDueCents?: number | null;
};

export type PaymentFact = {
  rentalId: string | null;
  status: string | null;
  paidDate: string | null;
  dueDate: string | null;
  createdAt: string;
  stripeInvoiceId: string | null;
  stripePaymentIntentId: string | null;
  /** payments.type / reason / notes / amount: needed to tell rent from fees and to apply payments to weeks. */
  type?: string | null;
  reason?: string | null;
  notes?: string | null;
  amount?: number | string | null;
  /** payments.id / balance_due / late_fees: one-off charges and late fees owed on the shared ledger (rental-ledger.ts). */
  id?: string | null;
  balanceDue?: number | string | null;
  lateFees?: number | string | null;
};

export type IssueFact = {
  rentalId: string | null;
  driverId: string | null;
  vehicleId: string | null;
  status: string | null;
};

export type IncidentFact = {
  id: string;
  rentalId: string | null;
  vehicleId: string | null;
  status: string | null;
};

export type ActiveRentalRow = {
  id: string;
  driverId: string;
  driverName: string;
  applicationId: string | null;
  vehicleId: string | null;
  vehicleLabel: string;
  vehicleVinLast6?: string | null;
  vehicleUnit?: string | null;
  thumbnailPath?: string | null;
  startDate: string;
  weeksIn: number | null;
  weeklyRate: number | null;
  nextPaymentDue: string | null;
  overdueDays: number | null;
  /** "daily" when a daily rent plan is in force (app_settings.daily_rent_plans). */
  cadence?: "weekly" | "daily";
  /** Daily plan rate, dollars per ET day. */
  dailyRate?: number | null;
  /** Rent still owed now from the shared rent standing (no late fees). Null when payments did not load. */
  rentOwed?: number | null;
  /** Everything owed now on the shared ledger (rent, fees, tolls, other). Null when payments did not load. */
  owedNow?: number | null;
  /** Late fees owed now on the shared ledger: the recorded fees on the unpaid rent rows, the same figure as the Fees part of the Due cell. Null when payments did not load. */
  lateFeesOwed?: number | null;
  /** Owed now by kind, and the "Rent $350 · Tolls $135.23" line. */
  owedByKind?: Record<ChargeKind, number> | null;
  owedBreakdown?: string | null;
  /** The next rent not charged yet (shows as Upcoming). */
  upcoming?: { date: string; amount: number } | null;
  /** Earliest date anything is due and the total due by then. */
  nextDue?: { date: string; amount: number } | null;
  /** Autopay On (autopay-status.ts), the same rule as the booking detail, profile, Payments and Overview. */
  autopay?: boolean;
  /** Next autopay charge date (autopay-status.ts). Separate from Due. Null when autopay is off. */
  nextCharge?: string | null;
  /** Null when the payments read failed or no payment row exists. */
  lastPaymentStatus: string | null;
  /** Null when the payments read failed or there is no payment to attribute. */
  lastPaymentViaStripe: boolean | null;
  paymentsLoaded: boolean;
  /** Null when the issues read failed. */
  openIssues: number | null;
  /** Null when the incidents read failed. */
  openIncidents: number | null;
  /** Null when the document dates could not be read. */
  documentsExpiring: boolean | null;
  /** Dollars this driver has paid us to date across all rentals (driver-revenue.ts). Null when it could not be read. Absent in older previews. */
  driverRevenue?: number | null;
  /** Dollars paid on this rental alone, swaps included (renter-history.ts). Equals driverRevenue for a first rental. */
  rentalRevenue?: number | null;
  /** Returning ("2nd Rental") and swapped tags for this rental. Absent for a first rental with no swap. */
  renterTags?: import("./renter-history").RenterTags | null;
  /** Staff only: an updated insurance card is still coming (insurance-card-pending.ts). */
  cardPending?: { note: string | null } | null;
};

function paymentRank(payment: PaymentFact): string {
  return payment.createdAt || payment.paidDate || payment.dueDate || "";
}

function isZeroAmount(payment: PaymentFact): boolean {
  if (payment.amount == null || payment.amount === "") return false;
  const amount = Number(payment.amount);
  return Number.isFinite(amount) && amount <= 0.004;
}

/**
 * The Due cell describes the period that is due, not the newest rent row.
 * A later $0 trial invoice must not make that period read Paid.
 * No positive-amount row on the due date reads Unpaid.
 */
export function duePeriodPayment(rentalId: string, payments: PaymentFact[], dueDate: string | null): PaymentFact | null {
  if (!dueDate) return null;
  const rent = payments.filter((p) => p.rentalId === rentalId && (p.type === undefined || isRentRow(p)) && !isZeroAmount(p));
  const onPeriod = rent.filter((p) => dateOnly(p.dueDate) === dueDate);
  if (!onPeriod.length) return null;
  const paid = onPeriod.filter((p) => String(p.status ?? "").trim().toLowerCase() === "paid");
  const pool = paid.length ? paid : onPeriod;
  return pool.reduce((best, row) => (paymentRank(row) > paymentRank(best) ? row : best));
}

function countsForRental(
  rental: ActiveRentalSource,
  issues: IssueFact[],
  incidents: IncidentFact[],
): { openIssues: number; openIncidents: number } {
  const openIssues = issues.filter((issue) => {
    if (isIssueClosed(issue.status)) return false;
    if (issue.rentalId && issue.rentalId === rental.id) return true;
    if (issue.rentalId) return false;
    return issue.driverId === rental.driverId || (!!rental.vehicleId && issue.vehicleId === rental.vehicleId);
  }).length;
  const seen = new Set<string>();
  let openIncidents = 0;
  for (const incident of incidents) {
    if (!isOpenIncidentStatus(incident.status)) continue;
    const onThisRental = incident.rentalId === rental.id;
    const onThisVehicle = !incident.rentalId && !!rental.vehicleId && incident.vehicleId === rental.vehicleId;
    if (!onThisRental && !onThisVehicle) continue;
    if (seen.has(incident.id)) continue;
    seen.add(incident.id);
    openIncidents += 1;
  }
  return { openIssues, openIncidents };
}

export function buildActiveRentalRows(args: {
  today: string;
  rentals: ActiveRentalSource[];
  payments: ReadResult<PaymentFact>;
  issues: ReadResult<IssueFact>;
  incidents: ReadResult<IncidentFact>;
  documentDates: ReadResult<{ rentalId: string; dates: Array<string | null | undefined> }>;
  /** Daily rent plans by rental id (app_settings.daily_rent_plans). */
  dailyPlans?: Map<string, DailyRentPlan>;
  /** Active deals on record (deal-schedule.ts); each rental's deals shape its Due, Overdue and Owes. */
  deals?: readonly DealRecord[] | null;
}): ActiveRentalRow[] {
  const documentByRental = new Map<string, Array<string | null | undefined>>();
  if (args.documentDates.ok) {
    for (const row of args.documentDates.rows) documentByRental.set(row.rentalId, row.dates);
  }
  return sortActiveRentals(
    args.rentals.map((rental) => {
      const issueCount = args.issues.ok ? countsForRental(rental, args.issues.rows, []).openIssues : null;
      const incidentCount = args.incidents.ok ? countsForRental(rental, [], args.incidents.rows).openIncidents : null;
      const plan = args.dailyPlans?.get(rental.id) ?? null;
      // One ledger for Due, Overdue and Owes (rental-ledger.ts): payments applied to their weeks,
      // daily plans honored, one-off charges counted. Falls back to the raw dates only when payments did not load.
      const ledger = args.payments.ok
        ? rentalLedger({
            today: args.today,
            rental: {
              id: rental.id,
              status: "active",
              startDate: rental.startDate,
              weeklyRate: rental.weeklyRate,
              nextPaymentDue: rental.nextPaymentDue,
              autopayActive: rental.autopayActive ?? null,
              stripeSubscriptionId: rental.stripeSubscriptionId ?? null,
              autopayNextChargeOn: rental.autopayNextChargeOn ?? null,
              balanceDueCents: rental.balanceDueCents ?? 0,
            },
            payments: args.payments.rows.filter((p) => p.rentalId === rental.id).map(toLedger),
            dailyPlan: plan,
            deals: args.deals ?? null,
          })
        : null;
      return {
        id: rental.id,
        driverId: rental.driverId,
        driverName: rental.driverName,
        applicationId: rental.applicationId,
        vehicleId: rental.vehicleId,
        vehicleLabel: rental.vehicleLabel,
        ...(rental.vehicleVinLast6 ? { vehicleVinLast6: rental.vehicleVinLast6 } : {}),
        ...(rental.vehicleUnit ? { vehicleUnit: rental.vehicleUnit } : {}),
        startDate: rental.startDate,
        weeksIn: weeksIn(rental.startDate, args.today),
        weeklyRate: rental.weeklyRate,
        nextPaymentDue: ledger ? ledger.nextRentDue : dateOnly(rental.nextPaymentDue),
        overdueDays: ledger ? ledger.overdueDays : overdueDays(rental.nextPaymentDue, args.today),
        cadence: ledger?.cadence ?? "weekly",
        dailyRate: ledger?.dailyRate ?? null,
        rentOwed: ledger ? ledger.standing.rentOwed : null,
        owedNow: ledger ? ledger.owedNow : null,
        lateFeesOwed: ledger ? ledger.overdueLateFees : null,
        owedByKind: ledger ? ledger.owedByKind : null,
        owedBreakdown: ledger ? owedBreakdownLabel(ledger.owedByKind) : null,
        upcoming: ledger ? ledger.upcoming : null,
        nextDue: ledger ? ledger.nextDue : null,
        ...autopayOf(rental, ledger, args.today),
        ...dueStatusOf(ledger),
        paymentsLoaded: args.payments.ok,
        openIssues: issueCount,
        openIncidents: incidentCount,
        documentsExpiring: args.documentDates.ok
          ? documentsExpiring(documentByRental.get(rental.id) ?? [], args.today)
          : null,
      };
    }),
  );
}

/** Autopay On and the next charge date, from the ledger or (payments not loaded) the rental row alone. */
function autopayOf(rental: ActiveRentalSource, ledger: RentalLedger | null, today: string): { autopay: boolean; nextCharge: string | null } {
  if (ledger) return { autopay: ledger.autopay, nextCharge: ledger.nextCharge };
  const autopay = isAutopayOn(rental);
  return {
    autopay,
    nextCharge: autopayNextCharge({ autopay, today, cadence: "weekly", storedNextChargeOn: rental.autopayNextChargeOn ?? null, nextRentDue: dateOnly(rental.nextPaymentDue) }),
  };
}

/**
 * The Due cell's status for the rent period that is due (rental-ledger.ts):
 * Paid, Upcoming (the week is not charged yet), Due (today), Billed, Failed or Overdue.
 * "Unpaid" is gone: a paid-up renter whose next week is not charged yet read Unpaid.
 */
function dueStatusOf(ledger: RentalLedger | null): { lastPaymentStatus: string | null; lastPaymentViaStripe: boolean | null } {
  if (!ledger) return { lastPaymentStatus: null, lastPaymentViaStripe: null };
  if (ledger.rentStatus === "none") return { lastPaymentStatus: null, lastPaymentViaStripe: null };
  return { lastPaymentStatus: ledger.rentStatus, lastPaymentViaStripe: ledger.rentViaStripe };
}

function toLedger(p: PaymentFact): LedgerPayment {
  return {
    id: p.id ?? null,
    rentalId: p.rentalId,
    type: p.type === undefined ? "rent" : p.type,
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status,
    amount: p.amount ?? null,
    balanceDue: p.balanceDue ?? null,
    lateFees: p.lateFees ?? null,
    dueDate: p.dueDate,
    paidDate: p.paidDate,
    createdAt: p.createdAt,
    stripeInvoiceId: p.stripeInvoiceId,
    stripePaymentIntentId: p.stripePaymentIntentId,
  };
}

/** Overdue first, then open driver issues, then everyone else. */
export function sortActiveRentals<T extends { overdueDays: number | null; openIssues: number | null; startDate: string }>(rows: T[]): T[] {
  const band = (row: T) => {
    if ((row.overdueDays ?? 0) > 0) return 0;
    if ((row.openIssues ?? 0) > 0) return 1;
    return 2;
  };
  return [...rows].sort((a, b) => {
    const group = band(a) - band(b);
    if (group !== 0) return group;
    if (band(a) === 0 && (b.overdueDays ?? 0) !== (a.overdueDays ?? 0)) return (b.overdueDays ?? 0) - (a.overdueDays ?? 0);
    if (band(a) === 1 && (b.openIssues ?? 0) !== (a.openIssues ?? 0)) return (b.openIssues ?? 0) - (a.openIssues ?? 0);
    const aStart = dateOnly(a.startDate) ?? "";
    const bStart = dateOnly(b.startDate) ?? "";
    if (aStart === bStart) return 0;
    return aStart < bStart ? -1 : 1;
  });
}

export function paymentStatusLabel(status: string | null, loaded: boolean): string {
  if (!loaded) return "Unavailable";
  const raw = String(status ?? "").trim();
  if (!raw) return "None";
  return raw
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function weeksInLabel(weeks: number | null): string {
  if (weeks == null) return "";
  return weeks === 1 ? "1 Week" : `${weeks} Weeks`;
}

export function overdueLabel(days: number | null): string {
  if (days == null) return "No Due Date";
  if (days <= 0) return "Current";
  return days === 1 ? "1 Day" : `${days} Days`;
}

export type DueBadge = "none" | "overdue" | "due" | "current";

/**
 * Status pill for the payment due date.
 * A due date on today's Eastern calendar day is Due, not Current.
 * A later day stays Current. Days already past stay overdue.
 */
export function dueBadge(days: number | null, due: string | null | undefined, today: string): DueBadge {
  const day = dateOnly(due);
  if (days == null && !day) return "none";
  if ((days ?? 0) > 0) return "overdue";
  if (day === today) return "due";
  return "current";
}

/** Words the Active Rentals Status column sorts by. Same labels as the pill. */
/**
 * The total due on the next due date when it is more than Owes today: under a payment deal the Dec 16 rent, fees and toll
 * all come due together (Schrita: Owes $532.62 now, $882.62 due Dec 16). Null when Owes already says it, or when
 * nothing is owed yet.
 */
export function dueTotalLine(row: Pick<ActiveRentalRow, "owedNow" | "rentOwed" | "nextDue">, today: string): { date: string; amount: number } | null {
  const owed = row.owedNow ?? row.rentOwed ?? 0;
  const next = row.nextDue;
  if (!next || owed <= 0.004 || next.date < today) return null;
  return next.amount > owed + 0.004 ? { date: next.date, amount: next.amount } : null;
}

export function rentalStatusText(row: Pick<ActiveRentalRow, "overdueDays" | "nextPaymentDue">, today: string): string {
  const state = dueBadge(row.overdueDays, row.nextPaymentDue, today);
  if (state === "overdue" || state === "none") return overdueLabel(row.overdueDays);
  if (state === "due") return "Due Today";
  return "Current";
}

export function formatWeeklyRate(amount: number | null): string {
  if (amount == null || Number.isNaN(Number(amount))) return "Not Set";
  return Number(amount).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

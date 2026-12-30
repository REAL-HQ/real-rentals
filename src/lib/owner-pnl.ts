import { collectedNet, etDay, etYmdOf } from "@/lib/money-rules";
import { reimbursementExpenses, type ReimbursementMoneyRow } from "@/lib/renter-reimbursements";
import type { OwnerFeeRead } from "./owner-pnl-fees";
import { decimalSourceCents } from "./unified-finance-live-mapping";
import { passThroughByPayment, paymentPassThrough, refundRevenueCents, revenueCentsOfCollected, type PassThroughIndex, type TollChargeLink } from "./pass-through";
import { validFinanceDate } from "./unified-finance";

/**
 * Company P&L for one Eastern Time month and the month before it.
 * Income is verified Stripe charges plus recorded non-Stripe payments.
 * A succeeded USD charge counts when one payment, rental, or metadata
 * paymentIds list names one vehicle. Deposits are excluded. A charge with
 * no single vehicle is unattributed and is not in net. A recorded payment
 * is the same transaction when it shares a PaymentIntent id, a charge id,
 * an invoice id, or a metadata paymentIds entry. Amounts are never compared.
 * The Stripe charge is kept. A Stripe-method row with none of those
 * references is unmatched, excluded, and the month is Partial coverage.
 * Cash App, Zelle, Venmo, wire, cash, and other recorded payments are income.
 * This dedupe stays here until payment-reporting.ts is the shared helper.
 * Expenses use vehicle_expenses.category, plus renter reimbursements
 * (reimbursementExpenses). A linked service and its expense
 * are one cost. Company share is the maintenance cost, and total cost is
 * used when the share is blank. A share that disagrees with the linked
 * expense is a note; the expense is counted once. Refunds are
 * payment_refunds rows. A refund of a deposit is excluded. Stripe
 * processing fees and refund fees are a company cost for the same Eastern
 * Time month. Net is income minus those refunds minus expenses minus that
 * cost. Vehicle nets do not include fees. An omitted fee read is a complete
 * zero so callers that have not loaded fees keep their previous net. A
 * failed or truncated fee read leaves fees unset and the net Partial.
 * Charge lists come from readLivePartnerCharges. Fee totals come from the
 * caller. This module does not call Stripe.
 */

export type OwnerCharge = {
  id: string;
  customerId: string | null;
  paymentIntentId: string | null;
  invoiceId: string | null;
  subscriptionId: string | null;
  amountCents: number;
  currency: string;
  succeeded: boolean;
  created: number;
  /** Payment row ids from charge metadata. Empty when the charge did not name them. */
  paymentIds?: string[];
  /** Renter, lead or rental id from the charge or invoice metadata (t902u). */
  renterHint?: { renterId?: string | null; leadId?: string | null; rentalId?: string | null };
};
export type OwnerPaymentLink = {
  id: string;
  vehicleId: string | null;
  rentalId?: string | null;
  driverId?: string | null;
  type: string | null;
  status?: string | null;
  paymentMethod?: string | null;
  amount?: string | number | null;
  balanceDue?: string | number | null;
  /** payments.late_fees, for the shared fees-only-left rule. */
  lateFees?: string | number | null;
  dueDate?: string | null;
  refundedAmount?: string | number | null;
  refundedAt?: string | null;
  paidDate?: string | null;
  paymentIntentId: string | null;
  invoiceId: string | null;
  chargeId?: string | null;
  subscriptionId: string | null;
  reason?: string | null;
  notes?: string | null;
  /** payments.net_collected. Absent on older fixtures; collectedNet then uses amount minus refunds. */
  netCollected?: string | number | null;
};

/** A completed vehicle swap. Used only to place a payment on the car it belonged to that day. */
export type VehicleSwapLink = {
  rentalId: string;
  fromVehicleId: string | null;
  toVehicleId: string | null;
  completedAt: string | null;
  /** rental_vehicle_swaps.weekly_rate: the rate on the car the renter swapped into. The shared Weekly Rate rule (rentedDaysAndRates) uses it to keep the old car on its own rate. */
  weeklyRate?: number | string | null;
};
export type OwnerVehicleRef = {
  id: string;
  year: number | null;
  make: string | null;
  model: string | null;
  licensePlate: string | null;
  vin?: string | null;
  /** vehicles.status (available, maintenance, rented, ...). The same field the Vehicles page labels. */
  status?: string | null;
  /** vehicles.created_at. Overview prorates a mid-month addition from this day. */
  createdAt?: string | null;
  /** vehicles.weekly_rate: the car's listed rate. The rate a renter paid on it before a swap changed their rate. */
  weeklyRate?: number | string | null;
};
export type OwnerIncomeSource = "stripe" | "cash_app" | "zelle" | "venmo" | "wire" | "cash" | "other";
export const OWNER_INCOME_SOURCES: readonly { source: OwnerIncomeSource; label: string }[] = [
  { source: "stripe", label: "Stripe" },
  { source: "cash_app", label: "Cash App" },
  { source: "zelle", label: "Zelle" },
  { source: "venmo", label: "Venmo" },
  { source: "wire", label: "Wire" },
  { source: "cash", label: "Cash" },
  { source: "other", label: "Other" },
];
/**
 * One income line as the P&L decided it (Accounting > Revenue, t870u). Emitted
 * from inside buildOwnerPnlMonth so the ledger can never disagree with the
 * Revenue total: the sum of "counted" lines is revenueCents. A recorded
 * payment that shares a reference with a verified Stripe charge is never
 * emitted, because the charge already is (no duplicate transactions).
 */
export type OwnerRevenueLine = {
  kind: "charge" | "payment";
  /** Stripe charge id, or payments.id. */
  id: string;
  /** Eastern Time calendar day. */
  date: string;
  amountCents: number;
  source: OwnerIncomeSource;
  vehicleId: string | null;
  status: "counted" | "unattributed" | "deposit" | "unmatched";
};
export type OwnerSourceLine = { source: OwnerIncomeSource; label: string; cents: number };
export type OwnerVehicleRow = {
  id: string;
  label: string;
  incomeCents: number;
  refundsCents: number;
  expenseCents: number;
  netCents: number;
  /**
   * Income by the rental that paid it, so Earnings > By Vehicle can give each booking on the car its own
   * row. The "" key holds income that names no rental. Sums to incomeCents.
   */
  incomeByRental?: Record<string, number>;
};
export type OwnerUnmatched = { id: string; method: string | null; reason: string };
export type OwnerCoverage = "complete" | "partial" | "unavailable";
export type OwnerRentalLink = {
  id: string;
  vehicleId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  driverId?: string | null;
  applicationId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  status?: string | null;
  depositHeld?: boolean | null;
  depositAmount?: string | number | null;
  depositRefundAmount?: string | number | null;
  depositStatus?: string | null;
  /** Ledger fields, so Earnings overdue runs the same rental ledger as Overview and Payments. */
  weeklyRate?: string | number | null;
  nextPaymentDue?: string | null;
  autopayActive?: boolean | null;
  autopayNextChargeOn?: string | null;
  balanceDueCents?: string | number | null;
};
export type OwnerExpenseRow = {
  id: string;
  vehicleId: string | null;
  category: string | null;
  amount: string | number | null;
  incurredOn: string | null;
  maintenanceRecordId: string | null;
  /** The rental the expense is tied to, when one is set (vehicle_expenses.rental_id). */
  rentalId?: string | null;
  /** vehicle_expenses.is_recurring: a recurring expense keeps the days-rented share on split booking rows. */
  isRecurring?: boolean | null;
};
/**
 * One expense the P&L counted, with the day it falls on. `service` marks a service record or an expense linked to one.
 * `rentalId` and `recurring` come from the vehicle_expenses row (Earnings By Vehicle booking rows).
 */
export type OwnerExpenseEvent = { category: string; cents: number; vehicleId: string; date: string; service: boolean; rentalId?: string | null; recurring?: boolean };
export type OwnerMaintenanceRow = {
  id: string;
  vehicleId: string | null;
  category: string | null;
  companyShare: string | number | null;
  totalCost?: string | number | null;
  performedOn: string | null;
  completedAt: string | null;
  createdAt: string | null;
};
export type OwnerRefundRow = {
  id: string;
  amount: string | number | null;
  status: string | null;
  createdAt: string | null;
  paymentIds: string[];
};
export type OwnerPerson = { driverId: string; name: string };
export type OwnerPurchase = { vehicleId: string; priceCents: number | null };
export type OwnerPnlDirectory = {
  payments: OwnerPaymentLink[];
  rentals: OwnerRentalLink[];
  expenses: OwnerExpenseRow[];
  maintenance: OwnerMaintenanceRow[];
  refunds: OwnerRefundRow[];
  vehicles?: OwnerVehicleRef[];
  people?: OwnerPerson[];
  purchases?: OwnerPurchase[];
  /** Application (lead) id to account id. payments.driver_id references applications(id). */
  applications?: { id: string; userId: string | null; name?: string | null }[];
  /** Completed swaps. Empty when the table is not installed. */
  swaps?: VehicleSwapLink[];
  /** Money paid back to renters. A company expense for the paid day. */
  reimbursements?: ReimbursementMoneyRow[];
  /** Daily rent plans by rental id, for the shared covered-rent rule. Empty means weekly cadence. */
  dailyPlans?: ReadonlyMap<string, import("@/lib/rent-standing").DailyRentPlan>;
  /** Active deals on record (deal-schedule.ts), so receivables match Payments. */
  deals?: readonly import("@/lib/deal-schedule").DealRecord[];
  /**
   * toll_charges rows billed on a payments row (payment_id set). Toll and ticket money is pass-through:
   * Revenue counts only our fee on it (lib/pass-through.ts). Absent means no payment is known to be a bill.
   */
  tollLinks?: TollChargeLink[];
  /** Damage Waiver choices on signed agreements (by-vehicle-waiver.ts). Display only: Weekly Rate's "Incl. $35 Waiver". */
  waivers?: AgreementWaiverLink[];
};
/** One signed agreement's Damage Waiver choice. weeklyFee is dollars; null when the agreement did not store it. */
export type AgreementWaiverLink = {
  rentalId: string | null;
  applicationId: string | null;
  accepted: boolean;
  weeklyFee: number | null;
  signedAt: string | null;
};

export type OwnerExpenseGroup = { category: string; label: string; cents: number };
export type OwnerPnlMonth = {
  month: string;
  from: string;
  to: string;
  through: string;
  revenueCents: number | null;
  unattributedRevenueCents: number | null;
  depositsExcludedCents: number | null;
  depositRefundsExcludedCents: number | null;
  refundsCents: number | null;
  expenseCents: number | null;
  feesCents: number | null;
  expenses: OwnerExpenseGroup[];
  netCents: number | null;
  revenueComplete: boolean;
  expensesComplete: boolean;
  refundsComplete: boolean;
  feesComplete: boolean;
  conflictingCharges: number;
  sources: OwnerSourceLine[];
  vehicles: OwnerVehicleRow[];
  unmatched: OwnerUnmatched[];
  notes: string[];
  coverage: OwnerCoverage;
};
export type OwnerPnlChange = {
  revenueCents: number | null;
  unattributedRevenueCents: number | null;
  depositsExcludedCents: number | null;
  depositRefundsExcludedCents: number | null;
  refundsCents: number | null;
  expenseCents: number | null;
  feesCents: number | null;
  netCents: number | null;
  /** Fixed Costs change. Set only when the P&L charges Fixed Costs. */
  fixedCents?: number | null;
};
export type OwnerPnlReport = {
  current: OwnerPnlMonth;
  previous: OwnerPnlMonth;
  change: OwnerPnlChange;
};

const CATEGORY_LABELS: Record<string, string> = {
  registration: "Registration",
  insurance: "Insurance",
  maintenance: "Maintenance",
  repair: "Repair",
  tires: "Tires",
  fuel: "Fuel",
  cleaning: "Cleaning",
  towing: "Towing",
  parking: "Parking",
  tolls: "Tolls",
  finance: "Finance",
  purchase: "Purchase",
  onboarding: "Onboarding",
  gps: "GPS",
  other: "Other",
  reimbursement: "Reimbursement",
  fees: "Fees",
  ticket: "Ticket",
};
const REFUND_SKIP = new Set(["pending", "failed", "canceled", "cancelled"]);
const COLLECTED = new Set(["paid", "refunded"]);
const REVENUE_TYPES = new Set(["rent", "late_fee", "other", "toll", "damage", "fee", "reservation"]);
const STRIPE_METHODS = new Set(["stripe", "card", "credit", "credit_card", "debit", "debit_card", "visa", "mastercard", "amex", "american_express", "apple_pay", "link", "ach"]);
const RECORDED_SOURCES: Record<string, OwnerIncomeSource> = {
  cash_app: "cash_app",
  cashapp: "cash_app",
  cash_app_pay: "cash_app",
  zelle: "zelle",
  venmo: "venmo",
  wire: "wire",
  wire_transfer: "wire",
  domestic_wire: "wire",
  cash: "cash",
};
const UNMATCHED_REASON = "No Payment Intent, charge, invoice, or payment reference.";

function normalizeMethod(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function referenceText(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

export function paymentSource(payment: OwnerPaymentLink): OwnerIncomeSource {
  const method = normalizeMethod(payment.paymentMethod);
  const stripeRef = !!(referenceText(payment.paymentIntentId) || referenceText(payment.invoiceId) || referenceText(payment.chargeId));
  // Staff Cash App has no Stripe id. Stripe's own Cash App charge does, and
  // stays with that charge so the same dollars are not also recorded income.
  if (method === "cash_app" && stripeRef) return "stripe";
  const named = RECORDED_SOURCES[method];
  if (named) return named;
  if (STRIPE_METHODS.has(method)) return "stripe";
  if (stripeRef) return "stripe";
  return "other";
}

function readCents(value: string | number | null | undefined): { blank: boolean; invalid: boolean; cents: number | null } {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return { blank: true, invalid: false, cents: null };
  const cents = decimalSourceCents(value);
  if (cents === null) return { blank: false, invalid: true, cents: null };
  return { blank: false, invalid: false, cents };
}

function vehicleLabel(vehicle: OwnerVehicleRef | undefined, id: string): string {
  if (!id) return "No Vehicle";
  if (!vehicle) return "Vehicle";
  const name = [vehicle.year, vehicle.make, vehicle.model].filter((part) => part !== null && String(part).trim() !== "").join(" ");
  const plate = vehicle.licensePlate?.trim();
  return [name, plate].filter(Boolean).join(" · ") || "Vehicle";
}

function sharesReference(payment: OwnerPaymentLink, charge: OwnerCharge): boolean {
  const intent = referenceText(payment.paymentIntentId);
  const invoice = referenceText(payment.invoiceId);
  const chargeId = referenceText(payment.chargeId);
  if (intent && (intent === referenceText(charge.paymentIntentId) || intent === charge.id)) return true;
  if (chargeId && (chargeId === charge.id || chargeId === referenceText(charge.paymentIntentId))) return true;
  if (invoice && (invoice === referenceText(charge.invoiceId) || invoice === charge.id)) return true;
  return (charge.paymentIds ?? []).some((id) => id === payment.id);
}

/**
 * When Stripe no longer puts the invoice on the charge, a unique same-renter,
 * same-amount, same Eastern paid day still names that charge. Used only when
 * exactly one counted charge fits, so two $50 days never collapse.
 */
function fallbackChargeForPayment(
  payment: OwnerPaymentLink,
  charges: readonly OwnerCharge[],
  rentals: readonly OwnerRentalLink[],
): OwnerCharge | null {
  const paid = referenceText(payment.paidDate).slice(0, 10);
  const amount = readCents(payment.amount).cents;
  if (!paid || amount == null) return null;
  const rental = payment.rentalId ? rentals.find((row) => row.id === payment.rentalId) : undefined;
  const customer = referenceText(rental?.customerId);
  const driver = referenceText(payment.driverId);
  const hits = charges.filter((charge) => {
    if (!charge.succeeded || charge.amountCents !== amount) return false;
    const day = etYmd(new Date(charge.created * 1000));
    if (day !== paid) return false;
    if (customer && referenceText(charge.customerId) === customer) return true;
    const hint = charge.renterHint;
    if (driver && (referenceText(hint?.renterId) === driver || referenceText(hint?.leadId) === driver)) return true;
    if (payment.rentalId && referenceText(hint?.rentalId) === payment.rentalId) return true;
    return false;
  });
  return hits.length === 1 ? hits[0]! : null;
}

/** Copy invoice ids from InvoicePayments onto charges that list by payment intent. */
export function attachInvoiceIdsFromPayments<T extends Pick<OwnerCharge, "id" | "paymentIntentId" | "invoiceId">>(
  charges: readonly T[],
  invoicePayments: readonly { invoiceId: string | null; intentId: string | null; chargeId: string | null }[],
): T[] {
  const byIntent = new Map<string, string>();
  const byCharge = new Map<string, string>();
  for (const row of invoicePayments) {
    const invoice = referenceText(row.invoiceId);
    if (!invoice) continue;
    if (row.intentId) byIntent.set(row.intentId, invoice);
    if (row.chargeId) byCharge.set(row.chargeId, invoice);
  }
  return charges.map((charge) => {
    if (charge.invoiceId) return charge;
    const invoice = (charge.paymentIntentId && byIntent.get(charge.paymentIntentId)) || byCharge.get(charge.id) || null;
    return invoice ? { ...charge, invoiceId: invoice } : charge;
  });
}

function hasAuthoritativeReference(payment: OwnerPaymentLink, charges: OwnerCharge[]): boolean {
  if (referenceText(payment.paymentIntentId) || referenceText(payment.invoiceId) || referenceText(payment.chargeId)) return true;
  return charges.some((charge) => (charge.paymentIds ?? []).some((id) => id === payment.id));
}

export function categoryLabel(category: string | null): string {
  if (!category?.trim()) return "Uncategorized";
  const known = CATEGORY_LABELS[category.trim().toLowerCase()];
  if (known) return known;
  return category.trim().split(/[_\s]+/).filter(Boolean).map((word) => word.toUpperCase() === "GPS" ? "GPS" : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(" ");
}

/** Eastern calendar date of an instant (money-rules.ts etYmdOf, the one ET day helper). */
export function etYmd(date: Date): string | null {
  return etYmdOf(date);
}

export function currentEtMonth(now: Date): string | null {
  const today = etYmd(now);
  return today ? today.slice(0, 7) : null;
}

export function shiftFinanceDate(ymd: string, days: number): string | null {
  return addDays(ymd, days);
}

function addDays(ymd: string, days: number): string | null {
  if (!validFinanceDate(ymd) || !Number.isSafeInteger(days)) return null;
  const [year, month, day] = ymd.split("-").map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + days));
  const text = next.toISOString().slice(0, 10);
  return validFinanceDate(text) ? text : null;
}

function etMidnightUnix(ymd: string): number | null {
  if (!validFinanceDate(ymd)) return null;
  const [year, month, day] = ymd.split("-").map(Number);
  const utcMidnight = Date.UTC(year!, month! - 1, day!, 0, 0, 0);
  const offset = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(instant));
    const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const asUtc = Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"), read("second"));
    return asUtc - instant;
  };
  let utc = utcMidnight - offset(utcMidnight);
  const again = offset(utc);
  if (again !== offset(utcMidnight)) utc = utcMidnight - again;
  const seconds = Math.floor(utc / 1000);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export function previousMonth(month: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, mon] = month.split("-").map(Number);
  if (!year || !mon) return null;
  return mon === 1 ? `${year - 1}-12` : `${year}-${String(mon - 1).padStart(2, "0")}`;
}

export type OwnerPnlWindow = { month: string; from: string; to: string; through: string; gte: number; lt: number };

/** Inclusive Eastern Time dates. `to` is the following midnight, exclusive. */
export function spanWindow(from: string, through: string, month = `${from}:${through}`): OwnerPnlWindow | null {
  if (!validFinanceDate(from) || !validFinanceDate(through) || from > through) return null;
  const to = addDays(through, 1);
  const gte = etMidnightUnix(from);
  const lt = to ? etMidnightUnix(to) : null;
  if (!to || gte === null || lt === null || lt <= gte) return null;
  return { month, from, to, through, gte, lt };
}

export function monthWindow(month: string): OwnerPnlWindow | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const from = `${month}-01`;
  if (!validFinanceDate(from)) return null;
  const [year, mon] = month.split("-").map(Number);
  const to = mon === 12 ? `${year! + 1}-01-01` : `${year}-${String(mon! + 1).padStart(2, "0")}-01`;
  const through = addDays(to, -1);
  const gte = etMidnightUnix(from);
  const lt = etMidnightUnix(to);
  if (!through || gte === null || lt === null || lt <= gte) return null;
  return { month, from, to, through, gte, lt };
}

function calendarDay(value: string | null | undefined): { date: string | null; invalid: boolean } {
  if (value === null || value === undefined || value === "") return { date: null, invalid: false };
  if (validFinanceDate(value)) return { date: value, invalid: false };
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value);
    const date = Number.isNaN(parsed.getTime()) ? null : etYmd(parsed);
    return date && validFinanceDate(date) ? { date, invalid: false } : { date: null, invalid: true };
  }
  return { date: null, invalid: true };
}

function placed(candidates: (string | null | undefined)[]): { date: string | null; invalid: boolean } {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate === "") continue;
    const day = calendarDay(candidate);
    return day.invalid ? { date: null, invalid: true } : { date: day.date, invalid: false };
  }
  return { date: null, invalid: true };
}

type ChargeDecision = { kind: "vehicle"; vehicleId: string } | { kind: "unattributed"; conflict: boolean } | { kind: "deposit" };

/**
 * The car a payment belongs to. The payment's own vehicle_id wins, so a swap
 * does not move earlier money onto the new car. Otherwise the rental's vehicle
 * on the paid day (from completed swaps), then the rental's current vehicle.
 */
export function paymentVehicleId(payment: OwnerPaymentLink, rentals: OwnerRentalLink[], swaps: readonly VehicleSwapLink[] = []): string | null {
  const rent = String(payment.type ?? "rent").trim().toLowerCase() === "rent" || String(payment.type ?? "").trim().toLowerCase() === "reservation";
  const rental = payment.rentalId ? rentals.find((row) => row.id === payment.rentalId) : undefined;
  const swapped = !!(payment.rentalId && swaps.some((swap) => swap.rentalId === payment.rentalId && swap.completedAt));
  // Rent follows the car the renter had for the covered period. A swap day belongs
  // to the new car. payments.vehicle_id is only the fallback when there is no rental or swap.
  const covered = payment.dueDate ?? payment.paidDate;
  if (rent && rental && covered && (swapped || !payment.vehicleId)) {
    const dated = vehicleOnPaymentDate(rental, covered, swaps);
    if (dated) return dated;
    if (rental.vehicleId) return rental.vehicleId;
  }
  if (payment.vehicleId) return payment.vehicleId;
  if (!payment.rentalId) return null;
  const dated = vehicleOnPaymentDate(rental, payment.dueDate ?? payment.paidDate, swaps);
  if (dated) return dated;
  return rental?.vehicleId ?? null;
}

/** The car this rental had on an Eastern Time day, from completed swaps. */
export function rentalVehicleOnDay(rental: OwnerRentalLink | undefined, paidOn: string | null | undefined, swaps: readonly VehicleSwapLink[] = []): string | null {
  if (!rental) return null;
  const mine = swaps
    .filter((swap) => swap.rentalId === rental.id && swap.completedAt)
    .slice()
    .sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  if (!mine.length) return rental.vehicleId;
  const day = etDay(paidOn) ?? (paidOn ? paidOn.slice(0, 10) : null);
  if (!day) return rental.vehicleId;
  const done = mine.filter((swap) => (etDay(swap.completedAt) ?? String(swap.completedAt).slice(0, 10)) <= day);
  if (!done.length) return mine[0]!.fromVehicleId ?? rental.vehicleId;
  return done[done.length - 1]!.toVehicleId ?? rental.vehicleId;
}

function vehicleOnPaymentDate(rental: OwnerRentalLink | undefined, paidOn: string | null | undefined, swaps: readonly VehicleSwapLink[]): string | null {
  return rentalVehicleOnDay(rental, paidOn, swaps);
}

/**
 * Stripe lists charges with `invoice` as an id string unless the call expands
 * the invoice. The subscription id on that invoice is already stored on the
 * payment or the rental this charge belongs to. Copy that one id onto the
 * charge so decideCharge and the renter lookup see the same link they saw
 * when the invoice object was expanded. A charge that already has a
 * subscription id is left as it was. Conflicting ids are not guessed.
 */
export function fillChargeIdsFromDirectory<T extends Pick<OwnerCharge, "paymentIntentId" | "invoiceId" | "subscriptionId" | "paymentIds">>(
  charges: readonly T[],
  payments: readonly Pick<OwnerPaymentLink, "id" | "paymentIntentId" | "invoiceId" | "subscriptionId" | "rentalId">[],
  rentals: readonly Pick<OwnerRentalLink, "id" | "subscriptionId">[],
): T[] {
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]));
  const rentalById = new Map(rentals.map((rental) => [rental.id, rental]));
  const byInvoice = new Map<string, typeof payments[number][]>();
  const byIntent = new Map<string, typeof payments[number][]>();
  for (const payment of payments) {
    if (payment.invoiceId) {
      const rows = byInvoice.get(payment.invoiceId) ?? [];
      rows.push(payment);
      byInvoice.set(payment.invoiceId, rows);
    }
    if (payment.paymentIntentId) {
      const rows = byIntent.get(payment.paymentIntentId) ?? [];
      rows.push(payment);
      byIntent.set(payment.paymentIntentId, rows);
    }
  }
  return charges.map((charge) => {
    const linked = new Map<string, typeof payments[number]>();
    for (const id of charge.paymentIds ?? []) {
      const payment = paymentById.get(id);
      if (payment) linked.set(payment.id, payment);
    }
    if (charge.invoiceId) for (const payment of byInvoice.get(charge.invoiceId) ?? []) linked.set(payment.id, payment);
    if (charge.paymentIntentId) for (const payment of byIntent.get(charge.paymentIntentId) ?? []) linked.set(payment.id, payment);
    // A payment that already stored both ids can name the invoice on a charge
    // whose list payload no longer carries invoice.
    if (!charge.invoiceId) {
      const invoices = new Set([...linked.values()].map((payment) => payment.invoiceId).filter((id): id is string => !!id));
      if (invoices.size === 1) {
        charge = { ...charge, invoiceId: [...invoices][0]! };
        for (const payment of byInvoice.get(charge.invoiceId!) ?? []) linked.set(payment.id, payment);
      }
    }
    if (charge.subscriptionId) return charge;
    const subscriptions = new Set<string>();
    for (const payment of linked.values()) {
      if (payment.subscriptionId) subscriptions.add(payment.subscriptionId);
      const rental = payment.rentalId ? rentalById.get(payment.rentalId) : undefined;
      if (rental?.subscriptionId) subscriptions.add(rental.subscriptionId);
    }
    if (subscriptions.size !== 1) return charge;
    return { ...charge, subscriptionId: [...subscriptions][0]! };
  });
}

/**
 * The rental a counted Stripe charge paid, for the By Vehicle booking rows. Linked payments first
 * (named ids, PaymentIntent, charge or invoice), then the charge's renter hint, then the one rental of
 * the subscription or customer that had the charged car that day. Null when nothing names one rental.
 */
export function chargeRentalId(charge: OwnerCharge, payments: readonly OwnerPaymentLink[], rentals: readonly OwnerRentalLink[], vehicleId: string, swaps: readonly VehicleSwapLink[] = []): string | null {
  const named = new Set((charge.paymentIds ?? []).filter(Boolean));
  const linked = payments.filter((payment) => (
    named.has(payment.id)
    || (charge.paymentIntentId && payment.paymentIntentId === charge.paymentIntentId)
    || (payment.chargeId && payment.chargeId === charge.id)
    || (charge.invoiceId && payment.invoiceId === charge.invoiceId)
  ));
  const fromPayments = new Set(linked.map((payment) => payment.rentalId).filter((id): id is string => !!id));
  if (fromPayments.size === 1) return [...fromPayments][0]!;
  if (fromPayments.size > 1) return null;
  const hinted = referenceText(charge.renterHint?.rentalId);
  if (hinted && rentals.some((rental) => rental.id === hinted)) return hinted;
  const day = etYmd(new Date(charge.created * 1000));
  const candidates = rentals.filter((rental) => (
    (charge.subscriptionId && rental.subscriptionId === charge.subscriptionId)
    || (charge.customerId && rental.customerId === charge.customerId)
  ) && rentalVehicleOnDay(rental, day, swaps) === vehicleId);
  return candidates.length === 1 ? candidates[0]!.id : null;
}

function rentalIncomeRecord(byRental: Map<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [rentalId, cents] of byRental ?? []) out[rentalId] = cents;
  return out;
}

export function decideCharge(charge: OwnerCharge, payments: OwnerPaymentLink[], rentals: OwnerRentalLink[], swaps: readonly VehicleSwapLink[] = []): ChargeDecision {
  const namedIds = (charge.paymentIds ?? []).filter(Boolean);
  if (namedIds.length) {
    const named = namedIds.map((id) => payments.find((payment) => payment.id === id));
    if (named.every((payment) => payment)) {
      const rows = named as OwnerPaymentLink[];
      if (rows.every((payment) => payment.type === "deposit")) return { kind: "deposit" };
      if (rows.some((payment) => payment.type === "deposit")) return { kind: "unattributed", conflict: true };
      const vehicles = new Set(rows.map((payment) => paymentVehicleId(payment, rentals, swaps)).filter((id): id is string => Boolean(id)));
      if (vehicles.size === 1) return { kind: "vehicle", vehicleId: [...vehicles][0]! };
      if (vehicles.size > 1) return { kind: "unattributed", conflict: true };
    }
  }
  const chargeDay = etYmd(new Date(charge.created * 1000));
  // A PaymentIntent or invoice names this charge. The subscription is shared by
  // every week of the rental, including weeks on the car before a swap, so it
  // must not pull those older rows into this charge.
  const directHits = payments.filter((payment) => (
    (charge.paymentIntentId && payment.paymentIntentId === charge.paymentIntentId)
    || (payment.chargeId && payment.chargeId === charge.id)
    || (charge.invoiceId && payment.invoiceId === charge.invoiceId)
  ));
  const subscriptionPaymentHits = !directHits.length && charge.subscriptionId
    ? payments.filter((payment) => payment.subscriptionId === charge.subscriptionId)
    : [];
  const paymentHits = directHits.length ? directHits : subscriptionPaymentHits;
  const subscriptionHits = charge.subscriptionId
    ? rentals.filter((rental) => rental.subscriptionId === charge.subscriptionId)
    : [];
  // A linked payment's car wins. After a swap the rental names the new car, so
  // mixing that pointer with the payment's old car would unattribute the charge.
  if (paymentHits.length) {
    // Subscription-only: the car on the charge date, not the car named on an older week.
    if (!directHits.length) {
      const dated = new Set(paymentHits.map((payment) => {
        const rental = payment.rentalId ? rentals.find((row) => row.id === payment.rentalId) : undefined;
        return rentalVehicleOnDay(rental, chargeDay, swaps) ?? paymentVehicleId(payment, rentals, swaps);
      }).filter((id): id is string => Boolean(id)));
      if (dated.size === 1) return { kind: "vehicle", vehicleId: [...dated][0]! };
      if (dated.size > 1) return { kind: "unattributed", conflict: true };
    }
    const ids = new Set(paymentHits.map((payment) => paymentVehicleId(payment, rentals, swaps)).filter((id): id is string => Boolean(id)));
    if (ids.size > 1) return { kind: "unattributed", conflict: true };
    if (ids.size === 1) {
      if (paymentHits.some((payment) => payment.type === "deposit") && paymentHits.some((payment) => payment.type !== "deposit")) return { kind: "unattributed", conflict: true };
      if (paymentHits.every((payment) => payment.type === "deposit")) return { kind: "deposit" };
      return { kind: "vehicle", vehicleId: [...ids][0]! };
    }
  }
  if (subscriptionHits.length) {
    const ids = new Set(subscriptionHits.map((rental) => rentalVehicleOnDay(rental, chargeDay, swaps)).filter((id): id is string => Boolean(id)));
    if (ids.size !== 1) return { kind: "unattributed", conflict: true };
    return { kind: "vehicle", vehicleId: [...ids][0]! };
  }
  const customerHits = charge.customerId ? rentals.filter((rental) => rental.customerId === charge.customerId) : [];
  const customers = new Set(customerHits.map((rental) => rentalVehicleOnDay(rental, chargeDay, swaps)).filter((id): id is string => Boolean(id)));
  if (customers.size > 1) return { kind: "unattributed", conflict: true };
  if (customers.size === 1) return { kind: "vehicle", vehicleId: [...customers][0]! };
  return { kind: "unattributed", conflict: false };
}

/**
 * What a Stripe charge adds to Revenue. A charge that paid toll or ticket payments counts only our fee
 * on them: the bill itself is passed through to the agency, never revenue (Dolmar t1155u). Payments are
 * matched the way decideCharge matches them: named ids first, else the PaymentIntent or invoice.
 */
export function chargeRevenueCents(charge: OwnerCharge, payments: readonly OwnerPaymentLink[], index: PassThroughIndex | null | undefined): number {
  const named = (charge.paymentIds ?? []).filter(Boolean);
  const matched = named.length
    ? payments.filter((payment) => named.includes(payment.id))
    : payments.filter((payment) => (charge.paymentIntentId && payment.paymentIntentId === charge.paymentIntentId) || (payment.chargeId && payment.chargeId === charge.id) || (charge.invoiceId && payment.invoiceId === charge.invoiceId));
  let principal = 0;
  for (const payment of matched) {
    const amount = readCents(payment.amount).cents;
    if (amount === null) continue;
    principal += paymentPassThrough(payment, amount, index)?.principalCents ?? 0;
  }
  return Math.max(0, charge.amountCents - principal);
}

function sum(values: number[]): number | null {
  const total = values.reduce((acc, value) => acc + value, 0);
  return Number.isSafeInteger(total) ? total : null;
}

function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  const value = current - previous;
  return Number.isSafeInteger(value) ? value : null;
}

export function buildOwnerPnlMonth(input: OwnerPnlDirectory & {
  month: string;
  charges: OwnerCharge[];
  fees?: OwnerFeeRead;
  window?: OwnerPnlWindow;
  /** When set, income and its refunds from other sources are left out. */
  sources?: readonly OwnerIncomeSource[] | null;
  /** When set, expenses in other categories are left out. */
  categories?: readonly string[] | null;
  /** False when the Stripe charge list did not finish. Revenue stays unknown. */
  revenueKnown?: boolean;
  /** Receives every income line in the window, with the decision the P&L made. Read only. */
  onLine?: (line: OwnerRevenueLine) => void;
  /** Receives every dated vehicle or service expense the P&L counted, once each. Read only. */
  onExpense?: (event: OwnerExpenseEvent) => void;
}): OwnerPnlMonth | null {
  const window = input.window ?? monthWindow(input.month);
  if (!window) return null;
  const swaps = input.swaps ?? [];
  const vehicleOf = (payment: OwnerPaymentLink) => paymentVehicleId(payment, input.rentals, swaps);
  const sourceAllow = input.sources && input.sources.length ? new Set(input.sources) : null;
  const categoryAllow = input.categories && input.categories.length
    ? new Set(input.categories.map((category) => category.trim().toLowerCase() || "other"))
    : null;
  const inWindow = (date: string) => date >= window.from && date < window.to;
  // Toll and ticket money is pass-through: Revenue counts only our fee on it (lib/pass-through.ts).
  const passIndex = passThroughByPayment(input.tollLinks, input.payments);
  let passThroughCents = 0;
  const categories = new Map<string, number>();
  const expenseByVehicle = new Map<string, number>();
  const vehicleDirectory = new Map((input.vehicles ?? []).map((vehicle) => [vehicle.id, vehicle]));
  let expensesComplete = true;
  const addExpense = (category: string | null, cents: number, vehicleId: string, at?: { date: string; service: boolean; rentalId?: string | null; recurring?: boolean }) => {
    const key = category?.trim() || "other";
    if (categoryAllow && !categoryAllow.has(key.toLowerCase())) return;
    if (at && input.onExpense) input.onExpense({ category: key, cents, vehicleId, date: at.date, service: at.service, rentalId: at.rentalId ?? null, recurring: at.recurring === true });
    const next = (categories.get(key) ?? 0) + cents;
    const vehicleNext = (expenseByVehicle.get(vehicleId) ?? 0) + cents;
    if (!Number.isSafeInteger(next) || !Number.isSafeInteger(vehicleNext)) expensesComplete = false;
    else {
      categories.set(key, next);
      expenseByVehicle.set(vehicleId, vehicleNext);
    }
  };

  const linked = new Map<string, OwnerExpenseRow[]>();
  for (const expense of input.expenses) {
    if (!expense.maintenanceRecordId) continue;
    const rows = linked.get(expense.maintenanceRecordId) ?? [];
    rows.push(expense);
    linked.set(expense.maintenanceRecordId, rows);
  }
  for (const expense of input.expenses) {
    if (expense.maintenanceRecordId) continue;
    const place = placed([expense.incurredOn]);
    if (place.invalid || !place.date) { expensesComplete = false; continue; }
    if (!inWindow(place.date)) continue;
    const cents = decimalSourceCents(expense.amount);
    if (cents === null || !expense.vehicleId) { expensesComplete = false; continue; }
    addExpense(expense.category, cents, expense.vehicleId, { date: place.date, service: false, rentalId: expense.rentalId ?? null, recurring: expense.isRecurring === true });
  }
  const notes: string[] = [];
  const seenMaintenance = new Set(input.maintenance.map((record) => record.id));
  for (const [recordId, rows] of linked) {
    if (seenMaintenance.has(recordId)) continue;
    if (rows.length) expensesComplete = false;
  }
  for (const record of input.maintenance) {
    const place = placed([record.performedOn, record.completedAt, record.createdAt]);
    const links = (linked.get(record.id) ?? []).map((expense) => ({ expense, place: placed([expense.incurredOn]) }));
    if (links.some((link) => link.place.invalid || !link.place.date)) expensesComplete = false;
    if (place.invalid || !place.date) { expensesComplete = false; continue; }
    const inside = inWindow(place.date);
    const expensesInside = links.filter((link) => link.place.date && inWindow(link.place.date));
    if (!inside && expensesInside.length === 0) continue;
    if (!record.vehicleId || expensesInside.some((link) => link.expense.vehicleId !== record.vehicleId)) { expensesComplete = false; continue; }
    const share = readCents(record.companyShare);
    const total = readCents(record.totalCost);
    const amounts = expensesInside.map((link) => decimalSourceCents(link.expense.amount));
    if (amounts.some((amount) => amount === null)) { expensesComplete = false; continue; }
    const linkedCents = (amounts as number[]).reduce((acc, amount) => acc + amount, 0);
    if (!Number.isSafeInteger(linkedCents)) { expensesComplete = false; continue; }
    const serviceName = `${categoryLabel(record.category)} for ${vehicleLabel(vehicleDirectory.get(record.vehicleId), record.vehicleId)}`;
    if (expensesInside.length === 0) {
      if (!inside) continue;
      if (share.invalid) { expensesComplete = false; continue; }
      if (share.blank) {
        if (total.invalid || total.blank || total.cents === null) { expensesComplete = false; continue; }
        if (total.cents) addExpense(record.category, total.cents, record.vehicleId, { date: place.date, service: true });
        notes.push(`Company share was blank for ${serviceName}. Total cost was used.`);
        continue;
      }
      if (share.cents) addExpense(record.category, share.cents, record.vehicleId, { date: place.date, service: true });
      continue;
    }
    for (const link of expensesInside) addExpense(link.expense.category, decimalSourceCents(link.expense.amount) ?? 0, link.expense.vehicleId ?? record.vehicleId, { date: link.place.date ?? place.date, service: true, rentalId: link.expense.rentalId ?? null, recurring: link.expense.isRecurring === true });
    if (!inside) continue;
    if (share.blank) notes.push(`Company share was blank for ${serviceName}. The linked expense is counted once.`);
    else if (share.invalid) notes.push(`Company share could not be read for ${serviceName}. The linked expense is counted once.`);
    else if (share.cents !== null && share.cents !== linkedCents) notes.push(`Company share ${centsText(share.cents)} does not match the linked expense ${centsText(linkedCents)} for ${serviceName}. The linked expense is counted once.`);
  }
  const paidBack = reimbursementExpenses(input.reimbursements ?? [], { from: window.from, before: window.to });
  if (!paidBack.complete) expensesComplete = false;
  // Dated so the reserve and the By Vehicle breakdown see them too (Dolmar, Dec 9 2026: reimbursements come out of the reserve).
  for (const part of paidBack.parts) addExpense("reimbursement", part.cents, part.vehicleId, { date: part.paidOn, service: false });

  let unattributed = 0;
  let conflicting = 0;
  let deposits = 0;
  let revenue = 0;
  const countedChargeIds = new Set<string>();
  let revenueComplete = input.revenueKnown !== false;
  let undatedPayments = 0;
  const sourceTotals = new Map<OwnerIncomeSource, number>(OWNER_INCOME_SOURCES.map((row) => [row.source, 0]));
  const incomeByVehicle = new Map<string, number>();
  const incomeByVehicleRental = new Map<string, Map<string, number>>();
  const addRentalIncome = (vehicleId: string, rentalId: string | null | undefined, cents: number) => {
    const byRental = incomeByVehicleRental.get(vehicleId) ?? new Map<string, number>();
    byRental.set(rentalId ?? "", (byRental.get(rentalId ?? "") ?? 0) + cents);
    incomeByVehicleRental.set(vehicleId, byRental);
  };
  const verifiedCharges = input.charges.filter((charge) => charge.succeeded && charge.currency === "usd" && Number.isSafeInteger(charge.amountCents) && charge.amountCents >= 0 && charge.created >= window.gte && charge.created < window.lt);
  const addIncome = (cents: number, source: OwnerIncomeSource, vehicleId: string) => {
    const next = revenue + cents;
    const sourceNext = (sourceTotals.get(source) ?? 0) + cents;
    const vehicleNext = (incomeByVehicle.get(vehicleId) ?? 0) + cents;
    if (!Number.isSafeInteger(next) || !Number.isSafeInteger(sourceNext) || !Number.isSafeInteger(vehicleNext)) {
      revenueComplete = false;
      return;
    }
    revenue = next;
    sourceTotals.set(source, sourceNext);
    incomeByVehicle.set(vehicleId, vehicleNext);
  };
  // Stripe: a succeeded charge counts on the Eastern Time day it was created,
  // at gross. Refunds, including partial refunds, come off afterwards from
  // payment_refunds, so gross minus refunds matches Overview and Payments
  // collectedOn (net_collected on the paid day).
  for (const charge of input.charges) {
    if (!charge.succeeded) continue;
    if (charge.currency !== "usd" || !Number.isSafeInteger(charge.amountCents) || charge.amountCents < 0) { revenueComplete = false; continue; }
    if (charge.created < window.gte || charge.created >= window.lt) continue;
    const decision = decideCharge(charge, input.payments, input.rentals, swaps);
    if (sourceAllow && !sourceAllow.has("stripe")) continue;
    const counted = decision.kind === "deposit" ? charge.amountCents : chargeRevenueCents(charge, input.payments, passIndex);
    passThroughCents += charge.amountCents - counted;
    if (input.onLine && !(counted === 0 && charge.amountCents > 0)) {
      const day = etYmd(new Date(charge.created * 1000));
      if (day) input.onLine({ kind: "charge", id: charge.id, date: day, amountCents: counted, source: "stripe", vehicleId: decision.kind === "vehicle" ? decision.vehicleId : null, status: decision.kind === "vehicle" ? "counted" : decision.kind });
    }
    if (decision.kind === "deposit") {
      const next = deposits + charge.amountCents;
      if (!Number.isSafeInteger(next)) revenueComplete = false;
      else deposits = next;
      continue;
    }
    if (decision.kind === "unattributed") {
      if (decision.conflict) conflicting += 1;
      const next = unattributed + counted;
      if (!Number.isSafeInteger(next)) revenueComplete = false;
      else unattributed = next;
      continue;
    }
    addIncome(counted, "stripe", decision.vehicleId);
    addRentalIncome(decision.vehicleId, chargeRentalId(charge, input.payments, input.rentals, decision.vehicleId, swaps), counted);
    countedChargeIds.add(charge.id);
  }

  const unmatched: OwnerUnmatched[] = [];
  const recordedIncome: { id: string; vehicleId: string }[] = [];
  for (const payment of input.payments) {
    const status = (payment.status ?? "").trim().toLowerCase();
    if (!COLLECTED.has(status)) continue;
    const type = (payment.type ?? "").trim().toLowerCase();
    const source = paymentSource(payment);
    const matched = verifiedCharges.some((charge) => countedChargeIds.has(charge.id) && sharesReference(payment, charge))
      || (() => {
        const fallback = fallbackChargeForPayment(payment, verifiedCharges.filter((charge) => countedChargeIds.has(charge.id)), input.rentals);
        return !!fallback;
      })();
    const missingDate = payment.paidDate === null || payment.paidDate === undefined || payment.paidDate === "";
    const place = missingDate ? { date: null, invalid: false } : placed([payment.paidDate]);
    if (!missingDate && place.invalid) { revenueComplete = false; continue; }
    if (type === "deposit") {
      if (matched || source === "stripe") continue;
      if (place.invalid) { revenueComplete = false; continue; }
      if (!place.date) { undatedPayments += 1; continue; }
      if (!inWindow(place.date)) continue;
      if (sourceAllow && !sourceAllow.has(source)) continue;
      const amount = readCents(payment.amount);
      if (amount.blank || amount.invalid || amount.cents === null) { revenueComplete = false; continue; }
      input.onLine?.({ kind: "payment", id: payment.id, date: place.date, amountCents: amount.cents, source, vehicleId: vehicleOf(payment), status: "deposit" });
      const next = deposits + amount.cents;
      if (!Number.isSafeInteger(next)) revenueComplete = false;
      else deposits = next;
      continue;
    }
    if (!REVENUE_TYPES.has(type)) continue;
    if (place.invalid) { revenueComplete = false; continue; }
    if (!place.date) {
      if (sourceAllow && !sourceAllow.has(source)) continue;
      if (source === "stripe" && !hasAuthoritativeReference(payment, verifiedCharges)) unmatched.push({ id: payment.id, method: payment.paymentMethod ?? null, reason: UNMATCHED_REASON });
      else undatedPayments += 1;
      continue;
    }
    if (!inWindow(place.date)) continue;
    if (sourceAllow && !sourceAllow.has(source)) continue;
    if (matched) continue;
    if (source === "stripe") {
      // A counted Stripe charge already holds this money. Invoice-paid rows
      // that share the invoice, the payment intent, or the charge stay off
      // Revenue so the same dollars are not counted twice. A Stripe row with
      // no counted charge in this window is not added again: the charge is
      // the income, on the day Stripe captured it.
      if (!hasAuthoritativeReference(payment, verifiedCharges) && !fallbackChargeForPayment(payment, verifiedCharges, input.rentals)) {
        unmatched.push({ id: payment.id, method: payment.paymentMethod ?? null, reason: UNMATCHED_REASON });
        const shown = readCents(payment.amount);
        if (shown.cents !== null) input.onLine?.({ kind: "payment", id: payment.id, date: place.date, amountCents: shown.cents, source, vehicleId: vehicleOf(payment), status: "unmatched" });
      }
      continue;
    }
    // Non-Stripe income is the net received on the paid day, the same figure
    // Overview and Payments use (collectedOn / collectedNet). Refunds are
    // already inside that net, so they are not subtracted again below.
    const net = collectedNet({
      status: payment.status,
      net_collected: payment.netCollected,
      amount: payment.amount,
      refunded_amount: payment.refundedAmount,
      late_fees: payment.lateFees,
      type: payment.type,
    });
    const collectedCents = Math.round(net * 100);
    if (!Number.isSafeInteger(collectedCents) || collectedCents < 0) { revenueComplete = false; continue; }
    // Toll and ticket money counts only our fee.
    const paymentCents = readCents(payment.amount).cents ?? collectedCents;
    const netCents = revenueCentsOfCollected(payment, paymentCents, collectedCents, passIndex);
    passThroughCents += collectedCents - netCents;
    const vehicleId = vehicleOf(payment) ?? "";
    if (!(netCents === 0 && collectedCents > 0)) input.onLine?.({ kind: "payment", id: payment.id, date: place.date, amountCents: netCents, source, vehicleId: vehicleId || null, status: "counted" });
    addIncome(netCents, source, vehicleId);
    addRentalIncome(vehicleId, payment.rentalId, netCents);
    recordedIncome.push({ id: payment.id, vehicleId });
  }
  if (undatedPayments) notes.push(`${undatedPayments} paid ${undatedPayments === 1 ? "payment has" : "payments have"} no paid date, so ${undatedPayments === 1 ? "it is" : "they are"} not in this month.`);

  if (passThroughCents > 0) notes.push(`$${centsText(passThroughCents)} of toll and ticket money is not revenue. Only our fee on it counts.`);

  const paymentsById = new Map(input.payments.map((payment) => [payment.id, payment]));
  const refundsByVehicle = new Map<string, number>();
  let refunds = 0;
  let depositRefunds = 0;
  let refundsComplete = true;
  const addRefund = (cents: number, vehicleId: string) => {
    const next = refunds + cents;
    const vehicleNext = (refundsByVehicle.get(vehicleId) ?? 0) + cents;
    if (!Number.isSafeInteger(next) || !Number.isSafeInteger(vehicleNext)) refundsComplete = false;
    else {
      refunds = next;
      refundsByVehicle.set(vehicleId, vehicleNext);
    }
  };
  for (const refund of input.refunds) {
    const place = placed([refund.createdAt]);
    if (place.invalid || !place.date) { refundsComplete = false; continue; }
    if (!inWindow(place.date)) continue;
    const status = (refund.status ?? "").trim().toLowerCase();
    if (REFUND_SKIP.has(status)) continue;
    if (status !== "succeeded") { refundsComplete = false; continue; }
    const cents = decimalSourceCents(refund.amount);
    if (cents === null) { refundsComplete = false; continue; }
    if (!refund.paymentIds.length) { refundsComplete = false; continue; }
    const linkedPayments = refund.paymentIds.map((id) => paymentsById.get(id));
    if (linkedPayments.some((payment) => !payment)) { refundsComplete = false; continue; }
    const types = linkedPayments.map((payment) => payment?.type ?? null);
    if (types.some((type) => type === "deposit") && types.some((type) => type !== "deposit")) { refundsComplete = false; continue; }
    if (types.every((type) => type === "deposit")) {
      const next = depositRefunds + cents;
      if (!Number.isSafeInteger(next)) refundsComplete = false;
      else depositRefunds = next;
      continue;
    }
    if (sourceAllow && linkedPayments.some((payment) => payment && !sourceAllow.has(paymentSource(payment)))) continue;
    if (refund.paymentIds.every((id) => recordedIncome.some((row) => row.id === id))) continue;
    const vehicles = new Set(linkedPayments.map((payment) => payment ? vehicleOf(payment) ?? "" : ""));
    // Giving back toll or ticket money only gives back the fee part: the bill itself was never revenue.
    const refundRevenue = refundRevenueCents(cents, linkedPayments.map((payment) => ({ payment: payment!, amountCents: readCents(payment!.amount).cents ?? 0 })), passIndex);
    addRefund(refundRevenue, vehicles.size === 1 ? [...vehicles][0]! : "");
  }
  // Recorded non-Stripe income is already net (collectedNet). A refunded_amount
  // on those rows is not subtracted again. Stripe refunds stay on payment_refunds.

  const expenseValues = [...categories.values()];
  const expenseCents = expensesComplete ? sum(expenseValues) : null;
  const revenueCents = revenueComplete ? revenue : null;
  const refundsCents = refundsComplete ? refunds : null;
  const feeRead = input.fees;
  const feesComplete = feeRead ? feeRead.ok && Number.isSafeInteger(feeRead.feesCents) : true;
  const feesCents = feesComplete ? (feeRead && feeRead.ok ? feeRead.feesCents : 0) : null;
  const net = revenueCents !== null && refundsCents !== null && expenseCents !== null && feesCents !== null
    ? revenueCents - refundsCents - expenseCents - feesCents
    : null;
  const expenses = expensesComplete
    ? [...categories.entries()].map(([category, cents]) => ({ category, label: categoryLabel(category), cents })).sort((a, b) => a.label.localeCompare(b.label) || a.category.localeCompare(b.category))
    : [];
  const sources = revenueComplete
    ? OWNER_INCOME_SOURCES.map((row) => ({ source: row.source, label: row.label, cents: sourceTotals.get(row.source) ?? 0 }))
    : [];
  const vehicleIds = new Set<string>([...incomeByVehicle.keys(), ...expenseByVehicle.keys(), ...refundsByVehicle.keys()]);
  const vehicles = revenueComplete && expensesComplete && refundsComplete
    ? [...vehicleIds].map((id): OwnerVehicleRow | null => {
      const income = incomeByVehicle.get(id) ?? 0;
      const expense = expenseByVehicle.get(id) ?? 0;
      const refund = refundsByVehicle.get(id) ?? 0;
      const rowNet = income - refund - expense;
      return Number.isSafeInteger(rowNet)
        ? { id: id || "none", label: vehicleLabel(vehicleDirectory.get(id), id), incomeCents: income, refundsCents: refund, expenseCents: expense, netCents: rowNet, incomeByRental: rentalIncomeRecord(incomeByVehicleRental.get(id)) }
        : null;
    }).filter((row): row is OwnerVehicleRow => row !== null).sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    : [];
  const coverage: OwnerCoverage = !revenueComplete ? "unavailable" : !feesComplete || unmatched.length || undatedPayments ? "partial" : "complete";
  return {
    month: window.month,
    from: window.from,
    to: window.to,
    through: window.through,
    revenueCents,
    unattributedRevenueCents: revenueComplete ? unattributed : null,
    depositsExcludedCents: revenueComplete ? deposits : null,
    depositRefundsExcludedCents: refundsComplete ? depositRefunds : null,
    refundsCents,
    expenseCents,
    feesCents,
    expenses,
    netCents: net !== null && Number.isSafeInteger(net) ? net : null,
    revenueComplete,
    expensesComplete,
    refundsComplete,
    feesComplete,
    conflictingCharges: conflicting,
    sources,
    vehicles,
    unmatched,
    notes: [...new Set(notes)],
    coverage,
  };
}

export function buildOwnerPnl(input: OwnerPnlDirectory & {
  month: string;
  currentCharges: OwnerCharge[];
  previousCharges: OwnerCharge[];
  currentFees?: OwnerFeeRead;
  previousFees?: OwnerFeeRead;
}): OwnerPnlReport | null {
  const previous = previousMonth(input.month);
  if (!previous) return null;
  const current = buildOwnerPnlMonth({ ...input, month: input.month, charges: input.currentCharges, fees: input.currentFees });
  const prior = buildOwnerPnlMonth({ ...input, month: previous, charges: input.previousCharges, fees: input.previousFees });
  if (!current || !prior) return null;
  return {
    current,
    previous: prior,
    change: {
      revenueCents: delta(current.revenueCents, prior.revenueCents),
      unattributedRevenueCents: delta(current.unattributedRevenueCents, prior.unattributedRevenueCents),
      depositsExcludedCents: delta(current.depositsExcludedCents, prior.depositsExcludedCents),
      depositRefundsExcludedCents: delta(current.depositRefundsExcludedCents, prior.depositRefundsExcludedCents),
      refundsCents: delta(current.refundsCents, prior.refundsCents),
      expenseCents: delta(current.expenseCents, prior.expenseCents),
      feesCents: delta(current.feesCents, prior.feesCents),
      netCents: delta(current.netCents, prior.netCents),
    },
  };
}

function feeCsv(month: OwnerPnlMonth): string {
  return month.feesComplete ? centsText(month.feesCents) : "Unavailable";
}

function netCsv(month: OwnerPnlMonth): string {
  if (!month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete) return "Partial";
  return centsText(month.netCents);
}

function centsText(cents: number | null): string {
  if (cents === null || !Number.isSafeInteger(cents)) return "";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function csvField(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Client-side download. Amounts are dollars. */
export function ownerPnlCsv(report: OwnerPnlReport): string {
  const categories = new Map<string, { label: string; current: number | null; previous: number | null }>();
  for (const row of report.current.expenses) categories.set(row.category, { label: row.label, current: row.cents, previous: 0 });
  for (const row of report.previous.expenses) {
    const existing = categories.get(row.category);
    if (existing) existing.previous = row.cents;
    else categories.set(row.category, { label: row.label, current: 0, previous: row.cents });
  }
  const lines: string[][] = [
    ["Month", report.current.month],
    ["From", report.current.from],
    ["Through", report.current.through],
    ["Previous Month", report.previous.month],
    [],
    ["Line", "This Month", "Previous Month", "Change"],
    ["Revenue", centsText(report.current.revenueCents), centsText(report.previous.revenueCents), centsText(report.change.revenueCents)],
    ["Unattributed Revenue", centsText(report.current.unattributedRevenueCents), centsText(report.previous.unattributedRevenueCents), centsText(report.change.unattributedRevenueCents)],
    ["Deposits Excluded", centsText(report.current.depositsExcludedCents), centsText(report.previous.depositsExcludedCents), centsText(report.change.depositsExcludedCents)],
    ["Deposit Refunds Excluded", centsText(report.current.depositRefundsExcludedCents), centsText(report.previous.depositRefundsExcludedCents), centsText(report.change.depositRefundsExcludedCents)],
    ["Refunds", centsText(report.current.refundsCents), centsText(report.previous.refundsCents), centsText(report.change.refundsCents)],
    ["Expenses", centsText(report.current.expenseCents), centsText(report.previous.expenseCents), centsText(report.change.expenseCents)],
    ["Fees", feeCsv(report.current), feeCsv(report.previous), centsText(report.change.feesCents)],
    ["Net", netCsv(report.current), netCsv(report.previous), centsText(report.change.netCents)],
    ["Coverage", report.current.coverage, report.previous.coverage, ""],
    [],
    ["Source", "This Month", "Previous Month"],
    ...OWNER_INCOME_SOURCES.map((row) => [
      row.label,
      centsText(report.current.sources.find((source) => source.source === row.source)?.cents ?? null),
      centsText(report.previous.sources.find((source) => source.source === row.source)?.cents ?? null),
    ]),
    [],
    ["Vehicle", "Income", "Refunds", "Expenses", "Net"],
    ...report.current.vehicles.map((row) => [row.label, centsText(row.incomeCents), centsText(row.refundsCents), centsText(row.expenseCents), centsText(row.netCents)]),
    [],
    ["Unmatched", "Method", "Reason"],
    ...report.current.unmatched.map((row) => [row.id, row.method ?? "", row.reason]),
    [],
    ["Notes"],
    ...report.current.notes.map((note) => [note]),
    [],
    ["Category", "This Month", "Previous Month", "Change"],
    ...[...categories.values()].sort((a, b) => a.label.localeCompare(b.label)).map((row) => [
      row.label,
      centsText(row.current),
      centsText(row.previous),
      centsText(delta(row.current, row.previous)),
    ]),
  ];
  return lines.map((line) => line.map((cell) => csvField(String(cell ?? ""))).join(",")).join("\n");
}

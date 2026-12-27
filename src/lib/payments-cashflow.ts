// Earnings > Payments cash-flow summary. Pure: the same ledger, overdue,
// collected-on-paid-date and collections rules the rest of Earnings uses.
import { collectionsTotal, type CollectionItemLike } from "@/lib/collections";
import { isPastDueDay } from "@/lib/due-today";
import { monthRange } from "@/lib/money-rules";
import {
  chargeKindOf,
  collectedFullInRange,
  collectedRevenueInRange,
  expectedInRange,
  fleetOverdue,
  fleetOverdueItemCount,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  type LedgerPayment,
  type LedgerRental,
} from "@/lib/rental-ledger";
import { isPickupHoldStatus, reservedExpectedRent } from "@/lib/earnings-expected";
import type { SummaryPayment } from "@/lib/payments-summary";
import { formatRentalDuration, formatRentalDurationForRental } from "@/lib/rental-duration";
import type { DailyRentPlan } from "@/lib/rent-standing";
import type { PassThroughIndex } from "@/lib/pass-through";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";
import { expectedFromItems, snapshotWithDeals } from "@/lib/deal-resolver";
import { scheduledItemsForRental } from "@/lib/week-calendar";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export type MonthStatusKind = "collected" | "pending" | "overdue" | "future";

export type MonthStatus = {
  key: string;
  label: string;
  kind: MonthStatusKind;
};

export type PaymentsCashflowSummary = {
  monthName: string;
  collected: number;
  upcoming: number;
  overdue: number;
  overdueRenters: number;
  /** Overdue items included in `overdue` (failed charges, unpaid overdue toll/ticket bills, unbilled overdue rent). */
  overdueItems: number;
  recovery: number;
  recoveryRenters: number;
  months: MonthStatus[];
  year: string;
};

const money = (v: number) => Math.round(v * 100) / 100;

function expectedForRental(args: {
  today: string;
  rental: LedgerRental;
  payments: readonly LedgerPayment[];
  from: string;
  through: string;
  dailyPlan: DailyRentPlan | null;
  deals?: readonly DealRecord[] | null;
}) {
  const mine = args.payments.filter((p) => !p.rentalId || p.rentalId === args.rental.id);
  if (activeDeals(args.deals, args.rental.id).length) {
    return expectedFromItems(scheduledItemsForRental({ today: args.today, from: args.from, through: args.through, rental: args.rental, payments: mine, dailyPlan: args.dailyPlan, deals: args.deals }).items);
  }
  return expectedInRange({ rental: args.rental, payments: mine, from: args.from, through: args.through, dailyPlan: args.dailyPlan });
}

function yearMonths(today: string): { key: string; from: string; through: string; label: string; monthIndex: number }[] {
  const year = today.slice(0, 4);
  return MONTHS.map((label, i) => {
    const from = `${year}-${String(i + 1).padStart(2, "0")}-01`;
    return { key: from.slice(0, 7), from, through: monthRange(from).through, label, monthIndex: i };
  });
}

export function rentalDurationLabel(start?: string | null, end?: string | null, today?: string, status?: string | null): string | null {
  if (status) return formatRentalDurationForRental({ status, start_date: start, end_date: end }, today);
  return formatRentalDuration(start, end, today);
}

export function buildPaymentsCashflowSummary(input: {
  today: string;
  payments: readonly SummaryPayment[];
  rentals: readonly { id: string; status?: string | null; next_payment_due?: string | null; weekly_rate?: number | string | null; start_date?: string | null; end_date?: string | null; autopay_active?: boolean | null; stripe_subscription_id?: string | null; balance_due_cents?: number | null; reservation_deposit_amount?: number | string | null; reservation_deposit_status?: string | null; reservation_deposit_payment_id?: string | null; agreement_balance_due?: string | number | null; agreement_weekly_amount?: number | null }[];
  /** Held rentals (reserved / pending_reservation). When omitted, holds already present in `rentals` are used. */
  reservedRows?: readonly Record<string, unknown>[] | null;
  /** Payments on those holds, including Reservation Fee rows. When omitted, `payments` is used. */
  reservedPayments?: readonly LedgerPayment[] | null;
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  deals?: readonly DealRecord[] | null;
  passThrough?: PassThroughIndex | null;
  collectionItems?: readonly (CollectionItemLike & { application_id?: string | null })[] | null;
  coveredIds?: ReadonlySet<string>;
  now?: Date;
}): PaymentsCashflowSummary {
  const today = input.today;
  const month = monthRange(today);
  const monthName = MONTHS_LONG[Number(today.slice(5, 7)) - 1] ?? "This Month";
  const ledgerPayments: LedgerPayment[] = input.payments.map((p) => ledgerPaymentFromRow(p as unknown as Record<string, unknown>));
  const ledgerRentals: LedgerRental[] = input.rentals.map((r) => ledgerRentalFromRow(r as unknown as Record<string, unknown>));
  const snapshot = snapshotWithDeals({
    today,
    deals: input.deals ?? null,
    rentals: ledgerRentals,
    payments: ledgerPayments,
    dailyPlans: input.dailyPlans ?? null,
    passThrough: input.passThrough ?? null,
  });

  // Payments Collected is what the renter paid, including toll and ticket principal.
  const collected = collectedFullInRange(ledgerPayments, month.from, today < month.through ? today : month.through).total;

  let upcoming = 0;
  const activeRentals = ledgerRentals.filter((r) => String(r.status ?? "active").toLowerCase() === "active");
  const activeIds = new Set(activeRentals.map((r) => r.id));
  for (const rental of activeRentals) {
    const plan = input.dailyPlans?.get(rental.id) ?? null;
    const expected = expectedForRental({ today, rental, payments: ledgerPayments, from: today, through: month.through, dailyPlan: plan, deals: input.deals });
    upcoming += expected.total;
  }
  // Reserved and Pending Reservation: pickup balance on the start date, then weekly rent, same helper as Overview.
  const holdRows = (input.reservedRows ?? input.rentals).filter((r) => isPickupHoldStatus((r as { status?: unknown }).status) && !activeIds.has(String((r as { id: unknown }).id)));
  const holdPayments: LedgerPayment[] = (input.reservedPayments ?? ledgerPayments).map((p) => (
    p && typeof p === "object" && ("rentalId" in p || "dueDate" in p) ? p as LedgerPayment : ledgerPaymentFromRow(p as unknown as Record<string, unknown>)
  ));
  for (const row of holdRows) {
    const { dates } = reservedExpectedRent(row as Record<string, unknown>, holdPayments, today, month.through);
    for (const d of dates) upcoming += d.cents / 100;
  }
  // A closed rental's open toll or ticket due this month is still Upcoming.
  for (const p of ledgerPayments) {
    if (p.rentalId && activeIds.has(p.rentalId)) continue;
    const kind = String(p.type ?? "").toLowerCase();
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    const st = String(p.status ?? "").toLowerCase();
    if (["paid", "void", "voided", "waived", "refunded", "collections", "cancelled", "canceled"].includes(st)) continue;
    const due = String(p.dueDate ?? "").slice(0, 10);
    if (!due || due < today || due > month.through) continue;
    const bal = p.balanceDue == null || p.balanceDue === "" ? Number(p.amount ?? 0) : Number(p.balanceDue);
    if (bal > 0.004) upcoming += bal;
  }
  // Subtract prepaid rent (and other charges that were counted as Upcoming) already collected.
  // Reservation Fees and deposits were never Upcoming, so they are left out of this subtraction.
  const collectedTowardUpcoming = collectedFullInRange(
    ledgerPayments.filter((p) => {
      const kind = chargeKindOf(p);
      if (kind === "reservation" || kind === "deposit") return false;
      const due = String(p.dueDate ?? "").slice(0, 10);
      return due >= today && due <= month.through;
    }),
    month.from,
    today,
  ).total;
  upcoming = money(Math.max(0, upcoming - collectedTowardUpcoming));

  const overdue = fleetOverdue(snapshot.rentals, ledgerPayments, input.coveredIds ?? new Set(), today, input.deals ?? null);
  const overdueItems = fleetOverdueItemCount(snapshot.rentals, ledgerPayments, input.coveredIds ?? new Set(), today, input.deals ?? null);

  const recovery = input.collectionItems == null ? 0 : collectionsTotal(input.collectionItems);
  const recoveryRenters = input.collectionItems == null
    ? 0
    : new Set(input.collectionItems.filter((i) => collectionsTotal([i]) > 0).map((i) => i.application_id ?? "")).size;

  const months: MonthStatus[] = yearMonths(today).map((slot) => {
    if (slot.from > today) return { key: slot.key, label: slot.label, kind: "future" };
    const collectedInMonth = collectedRevenueInRange(ledgerPayments, slot.from, slot.through < today ? slot.through : today, input.passThrough).total;
    let remaining = 0;
    let overdueInMonth = 0;
    for (const rental of ledgerRentals.filter((r) => String(r.status ?? "active").toLowerCase() === "active")) {
      const plan = input.dailyPlans?.get(rental.id) ?? null;
      const expected = expectedForRental({ today, rental, payments: ledgerPayments, from: slot.from, through: slot.through, dailyPlan: plan, deals: input.deals });
      remaining += expected.total;
    }
    remaining = money(Math.max(0, remaining - collectedInMonth));
    for (const p of ledgerPayments) {
      const due = String(p.dueDate ?? "").slice(0, 10);
      if (due < slot.from || due > slot.through) continue;
      if (isPastDueDay(due, today) && !["paid", "refunded", "void", "waived", "collections"].includes(String(p.status ?? "").toLowerCase())) {
        overdueInMonth += 1;
      }
    }
    if (overdueInMonth > 0 || (slot.through < today && remaining > 0.004 && overdue.total > 0 && slot.key === today.slice(0, 7) === false && remaining > 0)) {
      // Past month with unpaid past-due rows is Overdue. Current month with unpaid remaining is Pending.
    }
    if (slot.key === today.slice(0, 7)) {
      if (overdue.total > 0.004 && remaining > 0.004 && overdueInMonth > 0) return { key: slot.key, label: slot.label, kind: "pending" };
      if (remaining > 0.004) return { key: slot.key, label: slot.label, kind: "pending" };
      return { key: slot.key, label: slot.label, kind: "collected" };
    }
    if (overdueInMonth > 0 || remaining > 0.004) return { key: slot.key, label: slot.label, kind: "overdue" };
    return { key: slot.key, label: slot.label, kind: collectedInMonth > 0.004 || remaining <= 0.004 ? "collected" : "collected" };
  });

  return {
    monthName,
    collected: money(collected),
    upcoming: money(upcoming),
    overdue: money(overdue.total),
    overdueRenters: overdue.renters,
    overdueItems,
    recovery: money(recovery),
    recoveryRenters,
    months,
    year: today.slice(0, 4),
  };
}

// Earnings > Payments cash-flow summary. Pure: the same ledger, overdue,
// collected-on-paid-date and collections rules the rest of Earnings uses.
import { collectionsTotal, type CollectionItemLike } from "@/lib/collections";
import { isPastDueDay } from "@/lib/due-today";
import { monthRange } from "@/lib/money-rules";
import {
  collectedRevenueInRange,
  expectedInRange,
  fleetOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  type LedgerPayment,
  type LedgerRental,
} from "@/lib/rental-ledger";
import { isRecentFailure, type SummaryPayment } from "@/lib/payments-summary";
import type { DailyRentPlan } from "@/lib/rent-standing";
import type { PassThroughIndex } from "@/lib/pass-through";
import type { DealRecord } from "@/lib/deal-schedule";
import { snapshotWithDeals } from "@/lib/deal-resolver";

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
  failedCharges: number;
  recovery: number;
  recoveryRenters: number;
  months: MonthStatus[];
  year: string;
};

const money = (v: number) => Math.round(v * 100) / 100;

function yearMonths(today: string): { key: string; from: string; through: string; label: string; monthIndex: number }[] {
  const year = today.slice(0, 4);
  return MONTHS.map((label, i) => {
    const from = `${year}-${String(i + 1).padStart(2, "0")}-01`;
    return { key: from.slice(0, 7), from, through: monthRange(from).through, label, monthIndex: i };
  });
}

function halfMonths(days: number): number {
  return Math.max(1, Math.round((days / 30.4375) * 2) / 2);
}

function monthPart(months: number): string {
  const text = Number.isInteger(months) ? String(months) : months.toFixed(1);
  return `${text} ${months === 1 ? "mo" : "mos"}`;
}

export function rentalDurationLabel(start?: string | null, end?: string | null, today?: string): string | null {
  const from = String(start ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return null;
  const through = /^\d{4}-\d{2}-\d{2}$/.test(String(end ?? "").slice(0, 10)) ? String(end).slice(0, 10) : (today ?? from);
  const days = Math.max(1, Math.round((Date.parse(`${through}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"}`;
  const weeks = Math.floor(days / 7);
  if (weeks <= 4) return `${weeks} ${weeks === 1 ? "wk" : "wks"}`;
  const months = halfMonths(days);
  if (weeks < 52) return `${weeks} wks (${monthPart(months)})`;
  const years = Math.floor(months / 12);
  const rem = Math.round((months - years * 12) * 2) / 2;
  const yearText = `${years} ${years === 1 ? "yr" : "yrs"}`;
  return rem > 0 ? `${yearText} ${monthPart(rem)}` : yearText;
}

export function buildPaymentsCashflowSummary(input: {
  today: string;
  payments: readonly SummaryPayment[];
  rentals: readonly { id: string; status?: string | null; next_payment_due?: string | null; weekly_rate?: number | string | null; start_date?: string | null; end_date?: string | null; autopay_active?: boolean | null; stripe_subscription_id?: string | null; balance_due_cents?: number | null }[];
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

  const collected = collectedRevenueInRange(ledgerPayments, month.from, today < month.through ? today : month.through, input.passThrough).total;

  let upcoming = 0;
  for (const rental of ledgerRentals.filter((r) => String(r.status ?? "active").toLowerCase() === "active")) {
    const plan = input.dailyPlans?.get(rental.id) ?? null;
    const expected = expectedInRange({ rental, payments: ledgerPayments.filter((p) => !p.rentalId || p.rentalId === rental.id), from: today, through: month.through, dailyPlan: plan });
    upcoming += expected.total;
  }
  // Subtract anything already collected toward those upcoming dues so Upcoming is remaining due.
  const collectedTowardUpcoming = collectedRevenueInRange(
    ledgerPayments.filter((p) => {
      const due = String(p.dueDate ?? "").slice(0, 10);
      return due >= today && due <= month.through;
    }),
    month.from,
    today,
    input.passThrough,
  ).total;
  upcoming = money(Math.max(0, upcoming - collectedTowardUpcoming));

  const overdue = fleetOverdue(snapshot.rentals, ledgerPayments, input.coveredIds ?? new Set(), today, input.deals ?? null);
  const failedCharges = input.payments.filter((p) => isRecentFailure(p, input.now ?? new Date(), input.coveredIds)).length;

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
      const expected = expectedInRange({
        rental,
        payments: ledgerPayments.filter((p) => !p.rentalId || p.rentalId === rental.id),
        from: slot.from,
        through: slot.through,
        dailyPlan: plan,
      });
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
    failedCharges,
    recovery: money(recovery),
    recoveryRenters,
    months,
    year: today.slice(0, 4),
  };
}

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
  scheduledWeekRentAmount,
  fleetOverdueItemCount,
  overdueRows,
  rowBalance,
  summarizeOverdue,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  type LedgerPayment,
  type LedgerRental,
} from "@/lib/rental-ledger";
import { isPickupHoldStatus, reservedExpectedRent } from "@/lib/earnings-expected";
import { NOT_BILLED_STATUSES, collectedOn, withoutCoveringLumps } from "@/lib/money-rules";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { withDealDueDates } from "@/lib/deal-schedule";
import { paymentPassThrough, revenueCentsOfCollected } from "@/lib/pass-through";
import type { SummaryPayment } from "@/lib/payments-summary";
import { formatRentalDuration, formatRentalDurationForRental } from "@/lib/rental-duration";
import type { DailyRentPlan } from "@/lib/rent-standing";
import type { PassThroughIndex } from "@/lib/pass-through";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";
import { expectedFromItems, snapshotWithDeals } from "@/lib/deal-resolver";
import { scheduledItemsForRental } from "@/lib/week-calendar";

const dayOf = (v: unknown) => String(v ?? "").slice(0, 10);
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const statusLower = (p: { status?: unknown }) => String(p.status ?? "").trim().toLowerCase();
/** Same notes the collected Revenue rule reads (collectedRevenueInRange): notes and reason together. */
const notesOf = (p: LedgerPayment) => [p.notes, p.reason].map((v) => (v == null ? "" : String(v))).filter(Boolean).join(" ") || null;
const passKey = (p: LedgerPayment) => ({ id: p.id ?? null, type: p.type == null ? null : String(p.type), notes: notesOf(p) });

/** True when the row is a toll, citation or ticket bill (linked toll_charges row, or a toll/ticket payment type). */
function isPassThroughBill(p: LedgerPayment, index: PassThroughIndex | null | undefined): boolean {
  const amountCents = Math.round(Math.max(0, num(p.amount)) * 100);
  return paymentPassThrough(passKey(p), amountCents || 1, index) != null || (!!p.id && !!index?.get(String(p.id)));
}

/**
 * Cents of \`includedCents\` on this row that are pass-through principal: the included part minus the
 * part the shared Revenue rule (revenueCentsOfCollected, lib/pass-through.ts) counts as revenue.
 */
function passThroughCentsOf(p: LedgerPayment, includedCents: number, index: PassThroughIndex | null | undefined): number {
  if (includedCents <= 0 || !isPassThroughBill(p, index)) return 0;
  const amountCents = Math.round(Math.max(0, num(p.amount)) * 100);
  const revenue = revenueCentsOfCollected(passKey(p), amountCents || includedCents, includedCents, index);
  return Math.max(0, includedCents - revenue);
}

/** Collected: Payments Collected (full) minus Collected as Revenue, same rows and paid days. */
function collectedPassThroughInRange(payments: readonly LedgerPayment[], from: string, through: string, index: PassThroughIndex | null | undefined): number {
  const full = collectedFullInRange(payments, from, through).total;
  const revenue = collectedRevenueInRange(payments, from, through, index).total;
  return money(Math.max(0, full - revenue));
}

/**
 * Upcoming: the pass-through principal inside Payments Upcoming for this month. Follows the same
 * branches buildPaymentsCashflowSummary uses for Upcoming (active rentals' expected one-off charges,
 * deal rentals' dated items, open toll/ticket bills on closed rentals, minus prepaid amounts already
 * collected), keeping only toll, citation and ticket bills and counting only their principal.
 */
function upcomingPassThroughFor(args: {
  today: string;
  monthFrom: string;
  monthThrough: string;
  ledgerPayments: readonly LedgerPayment[];
  ledgerRentals: readonly LedgerRental[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  deals?: readonly DealRecord[] | null;
  passThrough?: PassThroughIndex | null;
}): number {
  const { today, monthThrough, ledgerPayments } = args;
  const index = args.passThrough ?? null;
  const byId = new Map<string, LedgerPayment>();
  for (const p of ledgerPayments) if (p.id) byId.set(String(p.id), p);
  // Included cents per bill (a bill counted by two branches is kept once per inclusion, as Upcoming counts it).
  let includedPassThrough = 0;
  const addIncluded = (p: LedgerPayment | undefined, dollars: number) => {
    if (!p) return;
    includedPassThrough += passThroughCentsOf(p, Math.round(dollars * 100), index);
  };
  const notExpected = (p: LedgerPayment) => NOT_BILLED_STATUSES.has(statusLower(p)) || statusLower(p) === "collections";
  const activeRentals = args.ledgerRentals.filter((r) => String(r.status ?? "active").toLowerCase() === "active");
  const activeIds = new Set(activeRentals.map((r) => r.id));
  for (const rental of activeRentals) {
    const mine = ledgerPayments.filter((p) => !p.rentalId || p.rentalId === rental.id);
    const plan = args.dailyPlans?.get(rental.id) ?? null;
    if (activeDeals(args.deals, rental.id).length) {
      const { items } = scheduledItemsForRental({ today, from: today, through: monthThrough, rental, payments: mine, dailyPlan: plan, deals: args.deals });
      for (const item of items) {
        if (!item.paymentId || item.kind === "rent") continue;
        addIncluded(byId.get(String(item.paymentId)), item.amount);
      }
      continue;
    }
    // expectedInRange one-off charges: full row amount, due in [today, month end], not void/waived/Collections.
    for (const p of withoutSupersededCharges(mine)) {
      if (p.rentalId && p.rentalId !== rental.id) continue;
      const kind = chargeKindOf(p);
      if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
      if (notExpected(p)) continue;
      const d = dayOf(p.dueDate);
      if (!d || d < today || d > monthThrough) continue;
      addIncluded(p, num(p.amount));
    }
  }
  // Closed rentals' open toll or ticket bills due this month.
  const closedSkip = new Set(["paid", "void", "voided", "waived", "refunded", "collections", "cancelled", "canceled"]);
  for (const p of ledgerPayments) {
    if (p.rentalId && activeIds.has(p.rentalId)) continue;
    const kind = String(p.type ?? "").toLowerCase();
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    if (closedSkip.has(String(p.status ?? "").toLowerCase())) continue;
    const due = dayOf(p.dueDate);
    if (!due || due < today || due > monthThrough) continue;
    const bal = p.balanceDue == null || p.balanceDue === "" ? num(p.amount) : num(p.balanceDue);
    if (bal > 0.004) addIncluded(p, bal);
  }
  // Prepaid amounts already collected are subtracted from Upcoming; take out their pass-through part too.
  for (const p of withoutCoveringLumps(ledgerPayments.filter((p) => {
    const kind = chargeKindOf(p);
    if (kind === "reservation" || kind === "deposit") return false;
    const due = dayOf(p.dueDate);
    return due >= today && due <= monthThrough;
  }))) {
    const got = collectedOn(p);
    if (!got || got.day > today) continue;
    if (chargeKindOf(p) === "deposit") continue;
    includedPassThrough -= passThroughCentsOf(p, Math.round(got.net * 100), index);
  }
  return money(Math.max(0, includedPassThrough) / 100);
}

/**
 * Overdue: the pass-through principal inside Payments Overdue. Mirrors fleetOverdue's choice for each
 * rental (its ledger's overdue charges, or its overdue-status rows when those say more) and counts
 * only the principal of toll, citation and ticket bills on the side that won.
 */
function overduePassThroughFor(args: {
  today: string;
  ledgers: readonly { rentalId: string; overdueNow: number; charges?: readonly { overdue: boolean; amount: number; paymentId: string | null }[] }[];
  ledgerPayments: readonly LedgerPayment[];
  covered: ReadonlySet<string>;
  deals?: readonly DealRecord[] | null;
  passThrough?: PassThroughIndex | null;
}): number {
  const { today, ledgerPayments } = args;
  const index = args.passThrough ?? null;
  const byId = new Map<string, LedgerPayment>();
  for (const p of ledgerPayments) if (p.id) byId.set(String(p.id), p);
  const activeIds = new Set(args.ledgers.map((l) => l.rentalId));
  const rows = overdueRows(withDealDueDates(withoutSupersededCharges(ledgerPayments), args.deals), args.covered, today);
  const rowsByRental = new Map<string, LedgerPayment[]>();
  let cents = 0;
  for (const p of rows) {
    if (p.rentalId && activeIds.has(p.rentalId)) (rowsByRental.get(p.rentalId) ?? rowsByRental.set(p.rentalId, []).get(p.rentalId)!).push(p);
    else cents += passThroughCentsOf(p, Math.round(rowBalance(p) * 100), index);
  }
  for (const l of args.ledgers) {
    const mine = rowsByRental.get(l.rentalId) ?? [];
    const fromRows = summarizeOverdue(mine, args.covered, today);
    const amount = Math.max(l.overdueNow, fromRows.total);
    if (amount <= 0) continue;
    if (l.overdueNow >= fromRows.total) {
      let left = Math.round(l.overdueNow * 100);
      for (const c of l.charges ?? []) {
        if (!c.overdue || c.amount <= 0) continue;
        const amt = Math.min(left, Math.round(c.amount * 100));
        if (amt <= 0) continue;
        left -= amt;
        const p = c.paymentId ? byId.get(String(c.paymentId)) : undefined;
        if (p) cents += passThroughCentsOf(p, amt, index);
      }
    } else {
      for (const p of mine) cents += passThroughCentsOf(p, Math.round(rowBalance(p) * 100), index);
    }
  }
  return money(cents / 100);
}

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
  /**
   * Pass-through principal (toll, citation and ticket money paid on to the agency) inside each card.
   * Payments cards show the full amount the renter pays; Earnings > Overview counts only our fee.
   * Each is the card's full amount minus the profit-counted part of the same rows.
   */
  collectedPassThrough: number;
  upcomingPassThrough: number;
  overduePassThrough: number;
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

/**
 * Paid Reservation Fees credited to week 1, for active rentals whose first week falls in [today, through]:
 * the part of that fee still inside Upcoming after the week's own rent payments. Per rental, never below
 * zero: week-1 rent still expected in the window, minus rent already collected for days due in the window.
 */
function creditedReservationTowardUpcoming(args: {
  today: string;
  through: string;
  rentals: readonly LedgerRental[];
  payments: readonly LedgerPayment[];
  dailyPlans: ReadonlyMap<string, DailyRentPlan> | null;
  deals: readonly DealRecord[] | null;
}): number {
  let total = 0;
  for (const rental of args.rentals) {
    if (String(rental.reservationDepositStatus ?? "").toLowerCase() !== "applied") continue;
    const start = String(rental.startDate ?? "").slice(0, 10);
    if (!start || start < args.today || start > args.through) continue;
    const mine = args.payments.filter((p) => p.rentalId === rental.id);
    const fee = mine
      .filter((p) => chargeKindOf(p) === "reservation" && String(p.status ?? "").toLowerCase() === "paid" && !/\bkept:/.test(String(p.notes ?? "")))
      .reduce((sum, p) => sum + Math.max(0, Number(p.amount ?? 0) - Number(p.refundedAmount ?? 0)), 0);
    if (!(fee > 0.004)) continue;
    const plan = args.dailyPlans?.get(rental.id) ?? null;
    // Week 1 rent as Upcoming expects it. A week-1 bill already written net of the fee (the $335 pickup
    // balance on a $385 week) has the credit in it, so only the part of the fee not already taken off
    // that bill is subtracted here: the credit counts once.
    const weekly = Number(rental.weeklyRate ?? 0);
    const rentRows = mine.filter((p) => chargeKindOf(p) === "rent");
    const week1Expected = weekly > 0 ? scheduledWeekRentAmount({ rental, weekDate: start, rentRows, payments: mine, plan }).amount : 0;
    const alreadyOff = Math.max(0, weekly - week1Expected);
    const credit = Math.max(0, fee - alreadyOff);
    if (!(credit > 0.004)) continue;
    const expected = expectedForRental({ today: args.today, rental, payments: args.payments, from: args.today, through: args.through, dailyPlan: plan, deals: args.deals }).total;
    const collected = collectedFullInRange(
      mine.filter((p) => {
        const kind = chargeKindOf(p);
        if (kind === "reservation" || kind === "deposit") return false;
        const due = String(p.dueDate ?? "").slice(0, 10);
        return due >= args.today && due <= args.through;
      }),
      "0000-01-01",
      args.today,
    ).total;
    total += Math.max(0, Math.min(credit, expected - collected));
  }
  return total;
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
  // Subtract prepaid rent (and other charges that were counted as Upcoming) already collected, whenever it
  // was paid: a week due this month and paid last month (Lisette's Jan 1 week, paid Dec 31) is not Upcoming.
  // Reservation Fees and deposits were never Upcoming, so they are left out of this subtraction.
  const collectedTowardUpcoming = collectedFullInRange(
    ledgerPayments.filter((p) => {
      const kind = chargeKindOf(p);
      if (kind === "reservation" || kind === "deposit") return false;
      const due = String(p.dueDate ?? "").slice(0, 10);
      return due >= today && due <= month.through;
    }),
    "0000-01-01",
    today,
  ).total;
  upcoming = money(Math.max(0, upcoming - collectedTowardUpcoming));
  // A Reservation Fee credited to week 1 counts toward that week's rent (Dolmar: the $50 is credited to
  // week 1). Expected keeps the full week, and the fee itself is never subtracted above, so take off the
  // part of week 1 the fee covers and that rent payments have not already paid.
  upcoming = money(Math.max(0, upcoming - creditedReservationTowardUpcoming({ today, through: month.through, rentals: activeRentals, payments: ledgerPayments, dailyPlans: input.dailyPlans ?? null, deals: input.deals ?? null })));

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

  const collectedThrough = today < month.through ? today : month.through;
  const collectedPassThrough = collectedPassThroughInRange(ledgerPayments, month.from, collectedThrough, input.passThrough);
  const upcomingPassThrough = Math.min(money(upcoming), upcomingPassThroughFor({
    today,
    monthFrom: month.from,
    monthThrough: month.through,
    ledgerPayments,
    ledgerRentals,
    dailyPlans: input.dailyPlans ?? null,
    deals: input.deals ?? null,
    passThrough: input.passThrough ?? null,
  }));
  const overduePassThrough = Math.min(money(overdue.total), overduePassThroughFor({
    today,
    ledgers: snapshot.rentals,
    ledgerPayments,
    covered: input.coveredIds ?? new Set(),
    deals: input.deals ?? null,
    passThrough: input.passThrough ?? null,
  }));

  return {
    monthName,
    collected: money(collected),
    collectedPassThrough,
    upcomingPassThrough,
    overduePassThrough,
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

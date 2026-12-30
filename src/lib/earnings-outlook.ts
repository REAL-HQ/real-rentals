/**
 * Upcoming and Overdue for the Earnings hub (plan step 2, Dolmar t985u, Dec 4
 * 2026). Pure: no database, no Stripe. Both series come from the same rows and
 * rules the Payments cards read (lib/rental-ledger.ts), so the hub's Overdue
 * total always equals Payments > Overdue Now, and Upcoming is the rent the
 * schedule still expects this year.
 *
 * - Upcoming: rent on active rentals from today through Dec 31, by the month
 *   it is due. Today counts only what is still unpaid and not already in
 *   Overdue (the ledger's rent charges due today), so a paid week is never
 *   counted twice and Projected Net does not dip on a due date before the
 *   charge goes through (Dolmar, Dec 14 2026). Tomorrow on is the schedule
 *   (scheduledRent, daily plans honored). Weeks due inside a rent pause
 *   (rent-pause.ts: the subscription's Stripe pause) are left out.
 * - Overdue: fleetOverdue split by the month each amount was due. An active
 *   rental counts its ledger's overdue (or its overdue rows when those say
 *   more), the same max() fleetOverdue takes. Rows on other rentals count by
 *   their own balance and are marked `closed`: they belong to an earlier
 *   renter, so they stay in Collections and the Earnings projections leave
 *   them out (scopedOutlook). Dolmar t1058u, Dec 10 2026: a closed rental's
 *   debt on CZO7DA was landing in the current renter's Projected Net.
 * - Expected beyond the active schedules (earnings-expected.ts; Dolmar t1110u,
 *   Dec 14 2026: "we expect it will happen, we adjust down if it doesn't"):
 *   a reserved or pending_reservation rental's pickup balance on its start date
 *   and its weekly rent after that, and scheduled one-off charges that have not
 *   run yet. Both land in Upcoming on their own date and leave it once the money
 *   exists (an active rental, a payments row), so Revenue never holds them twice.
 *
 * Amounts are whole cents. Each entry carries the vehicle so the hub's Vehicle
 * filter narrows both series.
 */
import {
  coveredRentIds,
  fleetOverdue,
  ledgerRentalFromRow,
  weekStartOf,
  overdueRows,
  rentalLedger,
  rowBalance,
  scheduledRent,
  type LedgerPayment,
} from "@/lib/rental-ledger";
import { addDaysISO, paidTowardWeek, type DailyRentPlan, type StandingPayment } from "@/lib/rent-standing";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { isRentPaused, type RentPauses } from "@/lib/rent-pause";
import { paymentDealDue, skippedRentWeeks } from "@/lib/payment-deal";
import { expectedItemsInRange, scheduledItemsForRental } from "@/lib/week-calendar";
import { activeDeals, type DealRecord } from "@/lib/deal-schedule";
import { feePortionCents, passThroughByPayment, type TollChargeLink } from "@/lib/pass-through";
import { isPickupHoldStatus, pendingScheduledCharges, reservedExpectedRent, type ReservedSkip, type ScheduledCharge, type ScheduledSkip } from "@/lib/earnings-expected";

export type OutlookEntry = {
  /** YYYY-MM */
  month: string;
  /**
   * YYYY-MM-DD: the day the amount is due (Upcoming) or fell due (Overdue), so a week can pick its own.
   * Missing on an entry read from before this field existed: the week view then treats it as the 1st of its month.
   */
  day?: string;
  vehicleId: string | null;
  /** The renter the amount is owed by (rentals.driver_id). Null when the rental names none. Lets the Renter filter narrow both series. */
  driverId?: string | null;
  upcomingCents: number;
  overdueCents: number;
  /**
   * Toll and ticket bills billed to a renter and not paid yet, in the month their Tolls And Tickets
   * expense sits in. Pass-through: the renter pays us back, so this part of the expense is not a cost
   * of the projected month. Upcoming and Overdue hold only our fee on those bills (pass-through.ts).
   */
  reimbursableCents?: number;
  /** Set only when a remainder could not be attached to a real rental or vehicle. */
  unassigned?: boolean;
  /**
   * Set when the overdue amount is on a rental that is not active (a closed or returned rental, or
   * a row tied to no rental). It still counts toward Payments > Overdue Now, but it is not the car's
   * current renter's money, so Earnings projections skip it.
   */
  closed?: boolean;
};

export type EarningsOutlook = {
  today: string;
  /**
   * Look-ahead (earnings-hub earningsLookaheadEnd): the entries also hold Upcoming due after upcomingThrough,
   * through this day. Every total on this object still covers upcomingFrom through upcomingThrough only.
   */
  aheadThrough?: string;
  /** Upcoming runs from this day (today) through Dec 31 of today's year. */
  upcomingFrom: string;
  upcomingThrough: string;
  entries: OutlookEntry[];
  upcomingCents: number;
  /** Equals fleetOverdue(...).total in cents: Payments > Overdue Now. Includes closedOverdueCents. */
  overdueCents: number;
  /** The part of overdueCents on rentals that are not active (entries marked closed). */
  closedOverdueCents: number;
  /** Payments > Overdue Now, full renter-owed dollars, including closed rentals and toll principal. */
  renterOverdueCents: number;
  /** Rent left out of Upcoming because it falls due inside a rent pause. */
  pausedCents: number;
  /** The part of upcomingCents from reserved and pending_reservation rentals (pickup balance on start, then weekly rent). */
  reservedCents: number;
  /** The part of upcomingCents from scheduled one-off charges that have not run yet. */
  scheduledCents: number;
  /** Reservations left out of Upcoming, and why (no pickup date, pickup date passed, no rate). */
  reservedSkipped: ReservedSkip[];
  /** Active rentals paused in Stripe with no deal on record: the pause alone is a warning, never a rent holiday once deals are recorded. */
  pausedNoDeal?: string[];
  /** Scheduled charges left out of Upcoming, and why. */
  scheduledSkipped: ScheduledSkip[];
};

const cents = (dollars: number) => Math.round(dollars * 100);
/** The due day (YYYY-MM-DD) when the date has one, else the fallback. */
const dayOf = (ymd: string | null | undefined, fallback: string) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? ymd.slice(0, 10) : fallback);

/** Ledger rows in the rent-standing shape, so a prepaid week is measured the same way Payments measures it. */
function standingOf(p: LedgerPayment): StandingPayment {
  return {
    type: p.type ?? "rent",
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status,
    amount: p.amount ?? 0,
    balanceDue: p.balanceDue ?? null,
    lateFees: p.lateFees ?? null,
    dueDate: p.dueDate,
    paidDate: p.paidDate ?? null,
    createdAt: p.createdAt ?? null,
    stripeInvoiceId: p.stripeInvoiceId ?? null,
    stripePaymentIntentId: p.stripePaymentIntentId ?? null,
  };
}

/**
 * Rent still due on one scheduled week. A week paid early (Lisette, Dec 25 week paid Dec 24)
 * is already in Revenue, so Upcoming keeps only what is still owed. Payments Upcoming uses
 * the same paidTowardWeek rule.
 */
export function remainingScheduledRent(weekDate: string, weekly: number, payments: readonly LedgerPayment[], plan: DailyRentPlan | null): number {
  const paid = paidTowardWeek(weekDate, payments.map(standingOf), { dailyPlan: plan });
  return Math.max(0, Math.round((weekly - paid) * 100) / 100);
}

export function buildEarningsOutlook(input: {
  today: string;
  rentalRows: readonly Record<string, unknown>[];
  payments: readonly LedgerPayment[];
  dailyPlans?: ReadonlyMap<string, DailyRentPlan> | null;
  /** Rent pauses by rental id (rent-pause.server.ts). Missing = none. */
  rentPauses?: RentPauses | null;
  /** Rentals with status reserved or pending_reservation (car held, not picked up), with the reservation_deposit_* columns and optional signed-agreement pickup amounts. */
  reservedRows?: readonly Record<string, unknown>[];
  /** Every payments row on those reservations, plus their Reservation Fee rows. */
  reservedPayments?: readonly LedgerPayment[];
  /** scheduled_charges rows with status scheduled (earnings-expected.ts). */
  scheduledCharges?: readonly ScheduledCharge[];
  /** toll_charges rows billed to renters (pass-through.ts): only our fee on them is expected revenue. */
  tollCharges?: readonly TollChargeLink[];
  /**
   * Deals on record (deal-schedule.ts). A rental with an active deal is projected from the shared resolver
   * (its dated items, the deal decides and a Stripe pause does not); every other rental as before.
   */
  deals?: readonly DealRecord[] | null;
  /** Project Upcoming through this day instead (YYYY-MM-DD). Only a later day than the default end counts. */
  through?: string | null;
}): EarningsOutlook {
  const { today } = input;
  const plans = input.dailyPlans ?? new Map<string, DailyRentPlan>();
  const thisMonth = today.slice(0, 7);
  const upcomingFrom = today;
  const tomorrow = addDaysISO(today, 1);
  // A pause with a resume date is a rent holiday: those weeks are not owed. A pause with no end date is
  // only autopay stopped (a payment deal, a card problem): the weeks are still owed and still expected
  // (Dolmar, Dec 15 2026: Schrita's weeks through Dec 31).
  const pauses: RentPauses | null = input.rentPauses ? new Map([...input.rentPauses].filter(([, pause]) => !!pause.through)) : null;
  let pausedCents = 0;
  // Through Dec 31, or through the Saturday of the current Sun-Sat week when that week
  // crosses into next year (Dec 27 2026 - Jan 2 2027), so This Week sees Jan 1-2 rent.
  // Month, year and All Time scopes end in December, so they still leave January out.
  const yearEnd = `${today.slice(0, 4)}-12-31`;
  const weekEnd = addDaysISO(weekStartOf(today), 6);
  const defaultThrough = weekEnd > yearEnd ? weekEnd : yearEnd;
  const upcomingThrough = input.through && /^\d{4}-\d{2}-\d{2}$/.test(input.through) && input.through > defaultThrough ? input.through : defaultThrough;
  const map = new Map<string, OutlookEntry>();
  // `when` is the due day (YYYY-MM-DD) or, when only the month is known, YYYY-MM. Entries are kept per day so a week can read its own.
  const add = (when: string, vehicleId: string | null, field: "upcomingCents" | "overdueCents" | "reimbursableCents", amount: number, driverId: string | null = null, closed = false) => {
    if (!amount) return;
    const month = when.slice(0, 7);
    const day = when.length >= 10 ? when.slice(0, 10) : undefined;
    const key = `${day ?? month}|${vehicleId ?? ""}|${driverId ?? ""}|${closed ? "closed" : ""}`;
    const e = map.get(key) ?? map.set(key, { month, ...(day ? { day } : {}), vehicleId, ...(driverId ? { driverId } : {}), upcomingCents: 0, overdueCents: 0, ...(closed ? { closed: true } : {}) }).get(key)!;
    e[field] = (e[field] ?? 0) + amount;
  };
  // Toll and ticket bills (pass-through.ts): the renter pays the bill, only our fee is revenue. A bill the renter
  // owes back is not our cost either (accounting-expense-ledger.ts), so there is nothing to carry as reimbursable.
  const passThrough = passThroughByPayment(input.tollCharges, input.payments);
  let passThroughOverdueCents = 0;
  /** Cents of this open row that count as revenue: the whole row, or only our fee when it is a toll or ticket bill. */
  const revenueCents = (p: LedgerPayment, owedCents: number, driverId: string | null, series: "upcoming" | "overdue"): number => {
    const hit = p.id ? passThrough.get(String(p.id)) : undefined;
    if (!hit) return owedCents;
    const fee = feePortionCents(hit.split, owedCents);
    if (series === "overdue") passThroughOverdueCents += owedCents - fee;
    return fee;
  };

  const active = input.rentalRows.filter((r) => String(r.status ?? "active").trim().toLowerCase() === "active");
  const dealt = new Set(activeDeals(input.deals).map((d) => d.rentalId));
  const vehicleOf = new Map<string, string | null>(input.rentalRows.map((r) => [String(r.id), r.vehicle_id == null ? null : String(r.vehicle_id)]));
  // Payment's own vehicle, then the rental's vehicle (closed rentals included
  // once their row is loaded). A missing both stays unassigned.
  // The renter: the rental's driver_id (the account), else the account of the application the payment names.
  const text = (value: unknown) => (value == null || value === "" ? null : String(value));
  const driverOfRental = new Map<string, string | null>(input.rentalRows.map((r) => [String(r.id), text(r.driver_id)]));
  const driverOfApplication = new Map<string, string | null>(input.rentalRows.filter((r) => r.application_id != null && r.driver_id != null).map((r) => [String(r.application_id), text(r.driver_id)]));
  const driverFor = (p: LedgerPayment): string | null => {
    if (p.rentalId && driverOfRental.get(p.rentalId)) return driverOfRental.get(p.rentalId) ?? null;
    if (p.driverId) return driverOfApplication.get(p.driverId) ?? p.driverId;
    return null;
  };
  const vehicleFor = (p: LedgerPayment): string | null => {
    if (p.vehicleId) return p.vehicleId;
    if (p.rentalId) {
      const fromRental = vehicleOf.get(p.rentalId);
      if (fromRental) return fromRental;
    }
    return null;
  };
  const payments = withoutSupersededCharges(input.payments);
  const byRental = new Map<string, LedgerPayment[]>();
  for (const p of payments) if (p.rentalId) (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)!).push(p);

  // Upcoming, tomorrow on: what the schedule still expects this year, by due month.
  // Today's unpaid rent is added below, from the ledger, once Overdue is known.
  if (tomorrow <= upcomingThrough) {
    for (const row of active) {
      const rental = ledgerRentalFromRow(row);
      if (dealt.has(rental.id)) continue;
      const plan = plans.get(rental.id) ?? null;
      const vehicleId = vehicleOf.get(rental.id) ?? null;
      const driverId = driverOfRental.get(rental.id) ?? null;
      const mine = byRental.get(rental.id) ?? [];
      const sched = scheduledRent(rental, tomorrow, upcomingThrough, plan, skippedRentWeeks(mine));
      const weekly = Number(rental.weeklyRate ?? 0) || 0;
      for (const d of sched.dates) {
        if (isRentPaused(pauses, rental.id, d, today)) { pausedCents += cents(weekly); continue; }
        // Tomorrow on used to add the full weekly rate even when that week was already paid.
        const left = remainingScheduledRent(d, weekly, mine, plan);
        if (left > 0.004) add(d, vehicleId, "upcomingCents", cents(left), driverId);
      }
      if (plan && sched.dailyDays > 0) {
        // Daily plan days, one month at a time.
        let d = [tomorrow, plan.startsOn, rental.startDate ?? tomorrow].sort().at(-1)!;
        const last = [upcomingThrough, plan.endsOn ?? upcomingThrough, rental.endDate ?? upcomingThrough].sort()[0]!;
        for (let i = 0; i < 1200 && d <= last; i++, d = addDaysISO(d, 1)) {
          if (isRentPaused(pauses, rental.id, d, today)) { pausedCents += cents(plan.dailyRate ?? 0); continue; }
          const row = mine.find((p) => String(p.dueDate ?? "").slice(0, 10) === d && String(p.type ?? "rent").toLowerCase() === "rent");
          const billed = row ? Number(row.amount ?? 0) + Number(row.lateFees ?? 0) : (plan.dailyRate ?? 0);
          add(d, vehicleId, "upcomingCents", cents(billed > 0 ? billed : (plan.dailyRate ?? 0)), driverId);
        }
      }
    }
  }

  // Overdue: the fleetOverdue rule, split by the month each amount was due.
  const ledgers = active.map((row) => {
    const rental = ledgerRentalFromRow(row);
    return rentalLedger({ today, rental, payments: byRental.get(rental.id) ?? [], dailyPlan: plans.get(rental.id) ?? null, deals: input.deals ?? null });
  });
  const covered = coveredRentIds(payments, plans);
  const activeIds = new Set(ledgers.map((l) => l.rentalId));
  const rows = overdueRows(payments, covered, today);
  for (const p of rows) {
    if (p.rentalId && activeIds.has(p.rentalId)) continue;
    // Not on an active rental: an earlier renter's balance (Collections), marked closed.
    add(dayOf(p.dueDate, today), vehicleFor(p), "overdueCents", cents(rowBalance(p)), driverFor(p), true);
  }
  // Rows this section counts as Overdue, so today's Upcoming never repeats one.
  const countedInOverdue = new Set<string>();
  for (const l of ledgers) {
    const vehicleId = vehicleOf.get(l.rentalId) ?? null;
    const driverId = driverOfRental.get(l.rentalId) ?? null;
    const mine = rows.filter((p) => p.rentalId === l.rentalId);
    const rowsCents = mine.reduce((s, p) => s + cents(rowBalance(p)), 0);
    const ledgerCents = cents(l.overdueNow);
    if (Math.max(rowsCents, ledgerCents) <= 0) continue;
    // A rental with a deal: the deal's ledger decides what is past due.
    if (rowsCents >= ledgerCents && !dealt.has(l.rentalId)) {
      for (const p of mine) if (p.id) countedInOverdue.add(p.id);
      for (const p of mine) add(dayOf(p.dueDate, today), vehicleFor(p) ?? vehicleId, "overdueCents", revenueCents(p, cents(rowBalance(p)), driverId, "overdue"), driverId);
      continue;
    }
    // The ledger knows more (rent past due before a row was written): its overdue charges, by due month.
    let left = ledgerCents;
    for (const c of l.charges.filter((x) => x.overdue)) {
      const amt = Math.min(left, cents(c.amount));
      if (amt <= 0) continue;
      // A toll or ticket bill is pass-through: only our fee on it is revenue (Dolmar, Dec 15 2026), the same as on a rental without a deal.
      const hit = c.paymentId ? passThrough.get(c.paymentId) : undefined;
      const fee = hit ? feePortionCents(hit.split, amt) : amt;
      if (hit) passThroughOverdueCents += amt - fee;
      add(dayOf(c.dueDate, today), vehicleId, "overdueCents", fee, driverId);
      left -= amt;
    }
    if (left > 0) {
      const oldest = l.overdueDays && l.overdueDays > 0 ? addDaysISO(today, -l.overdueDays) : today;
      add(oldest, vehicleId, "overdueCents", left, driverId);
    }
  }

  // Upcoming, today: rent due today that is still unpaid. A paid week has no
  // charge (it is in Revenue), an overdue row already counted above is skipped,
  // and a paused day is left out.
  // A renter behind on an earlier week has no charge for today in the ledger
  // (it bills one reached week at a time), but today's week is still expected
  // and is not paid: weeks are paid in order, so a next due date before today
  // means today's week is open. That week counts at the weekly rate.
  if (today <= upcomingThrough) {
    const rentalById = new Map(active.map((row) => [String(row.id), row]));
    // A row moved by a payment deal is counted on its deal date by the deal section below
    // (Schrita, Dec 16 2026: the moved Dec 9 week was counted here and again as the deal).
    const dealRowIds = new Set(payments.filter((p) => p.id && paymentDealDue(p)).map((p) => p.id!));
    for (const l of ledgers) {
      const vehicleId = vehicleOf.get(l.rentalId) ?? null;
      const driverId = driverOfRental.get(l.rentalId) ?? null;
      if (dealt.has(l.rentalId)) continue;
      const paused = isRentPaused(pauses, l.rentalId, today, today);
      let todayRent = 0;
      let hadCharge = false;
      for (const c of l.charges) {
        if (c.kind !== "rent" || c.overdue || c.dueDate !== today) continue;
        hadCharge = true;
        if (c.paymentId && countedInOverdue.has(c.paymentId)) continue;
        if (c.paymentId && dealRowIds.has(c.paymentId)) continue;
        todayRent += cents(c.amount);
      }
      if (!hadCharge && l.cadence === "weekly" && l.nextRentDue && l.nextRentDue < today) {
        const row = rentalById.get(l.rentalId);
        const rental = row ? ledgerRentalFromRow(row) : null;
        if (rental && scheduledRent(rental, today, today, plans.get(rental.id) ?? null).dates.includes(today)) todayRent += cents(Number(rental.weeklyRate ?? 0) || 0);
      }
      if (todayRent <= 0) continue;
      if (paused) { pausedCents += todayRent; continue; }
      add(today, vehicleId, "upcomingCents", todayRent, driverId);
    }
  }

  // Upcoming, expected but not on an active schedule yet: reserved and pending_reservation rentals, and scheduled one-off charges.
  let reservedCents = 0;
  let scheduledCents = 0;
  const reservedSkipped: ReservedSkip[] = [];
  const activeIds0 = new Set(active.map((r) => String(r.id)));
  const reservedRows = (input.reservedRows ?? []).filter((r) => isPickupHoldStatus(r.status) && !activeIds0.has(String(r.id)));
  const reservedPayments = input.reservedPayments ?? [];
  for (const row of reservedRows) {
    const id = String(row.id);
    const vehicleId = row.vehicle_id == null ? null : String(row.vehicle_id);
    const driverId = text(row.driver_id);
    vehicleOf.set(id, vehicleId);
    driverOfRental.set(id, driverId);
    const { dates, skip } = reservedExpectedRent(row, reservedPayments, today, upcomingThrough);
    if (skip) reservedSkipped.push(skip);
    for (const d of dates) {
      add(d.date, vehicleId, "upcomingCents", d.cents, driverId);
      reservedCents += d.cents;
    }
  }
  const knownRentals = new Set([...active.map((r) => String(r.id)), ...reservedRows.map((r) => String(r.id))]);
  // Payment deals (payment-deal.ts): balances moved to an agreed date, and open tolls, tickets
  // and fees, are Upcoming on the day they are due, the same items the Earnings History strip
  // lists (expectedItemsInRange). Scheduled rent is already counted above.
  for (const row of active) {
    const rental = ledgerRentalFromRow(row);
    const mine = byRental.get(rental.id) ?? [];
    if (dealt.has(rental.id) || !mine.some((p) => paymentDealDue(p))) continue;
    const vehicleId = vehicleOf.get(rental.id) ?? null;
    const driverId = driverOfRental.get(rental.id) ?? null;
    const dealDates = new Set(mine.map((p) => paymentDealDue(p)).filter(Boolean) as string[]);
    const items = expectedItemsInRange({ rental, payments: mine, from: today, through: upcomingThrough, dailyPlan: plans.get(rental.id) ?? null });
    for (const x of items) {
      // Due today is not projected from tomorrow on, and is counted by the ledger section above
      // only for rent that is not paused. Add what that section left out on the deal date.
      if (x.date === today) {
        if (x.key.includes(":deal-") || (x.kind === "rent" && isRentPaused(pauses, rental.id, x.date, today))) {
          add(x.date, vehicleId, "upcomingCents", cents(x.amount), driverId);
          if (x.kind === "rent" && isRentPaused(pauses, rental.id, x.date, today)) pausedCents -= cents(x.amount);
        }
        continue;
      }
      if (x.key.includes(":deal-")) {
        add(x.date, vehicleId, "upcomingCents", cents(x.amount), driverId);
      } else if (x.kind === "rent" && dealDates.has(x.date) && isRentPaused(pauses, rental.id, x.date, today)) {
        // The renewal is paused so it does not charge on top of the deal, but the deal week is still owed.
        add(x.date, vehicleId, "upcomingCents", cents(x.amount), driverId);
        pausedCents -= cents(x.amount);
      }
    }
  }
  const scheduledLinked = new Set((input.scheduledCharges ?? []).map((c) => c.paymentId).filter(Boolean) as string[]);
  for (const row of active) {
    const rental = ledgerRentalFromRow(row);
    const mine = byRental.get(rental.id) ?? [];
    const vehicleId = vehicleOf.get(rental.id) ?? null;
    const driverId = driverOfRental.get(rental.id) ?? null;
    if (dealt.has(rental.id)) continue;
    for (const p of mine) {
      if (p.id && scheduledLinked.has(p.id)) continue;
      // A scheduled charge for the same rental, amount and day already counts it (Damon's $200 late fees, Dec 19).
      if ((input.scheduledCharges ?? []).some((c) => c.status === "scheduled" && c.rentalId === rental.id && c.chargeOn === String(p.dueDate ?? "").slice(0, 10) && c.amountCents === cents(p.balanceDue == null || p.balanceDue === "" ? Number(p.amount ?? 0) : Number(p.balanceDue)))) continue;
      const k = String(p.type ?? "rent").toLowerCase();
      if (k === "rent" || k === "reservation" || k === "deposit") continue;
      const st = String(p.status ?? "").toLowerCase();
      if (["paid", "void", "voided", "waived", "refunded", "collections", "cancelled", "canceled"].includes(st)) continue;
      const d = String(p.dueDate ?? "").slice(0, 10);
      if (!d || d < today || d > upcomingThrough) continue;
      const bal = p.balanceDue == null || p.balanceDue === "" ? Number(p.amount ?? 0) : Number(p.balanceDue);
      if (!(bal > 0.004)) continue;
      add(d, vehicleId, "upcomingCents", revenueCents(p, cents(bal), driverId, "upcoming"), driverId);
    }
  }

  // Rentals with a deal: every dated item still open from today on (rent, deal charges, tolls at our fee),
  // from the same resolver Bookings, Payments and the calendar read. Past due items are in Overdue above.
  for (const row of active) {
    const rental = ledgerRentalFromRow(row);
    if (!dealt.has(rental.id) || today > upcomingThrough) continue;
    const mine = byRental.get(rental.id) ?? [];
    const rowById = new Map(mine.filter((p) => p.id).map((p) => [String(p.id), p]));
    const vehicleId = vehicleOf.get(rental.id) ?? null;
    const driverId = driverOfRental.get(rental.id) ?? null;
    const { items } = scheduledItemsForRental({ today, from: today, through: upcomingThrough, rental, payments: mine, dailyPlan: plans.get(rental.id) ?? null, deals: input.deals ?? null });
    for (const x of items) {
      if (x.status === "paid" || x.status === "overdue" || !(x.amount > 0.004)) continue;
      const row = x.paymentId ? rowById.get(x.paymentId) : undefined;
      add(x.date, vehicleId, "upcomingCents", row ? revenueCents(row, cents(x.amount), driverId, "upcoming") : cents(x.amount), driverId);
    }
  }

  // Open tolls, tickets, and fees on a closed rental stay Upcoming on their due
  // day. Payments counts the full bill; Overview counts only our fee.
  const activeRentalIds = new Set(active.map((row) => String(row.id)));
  for (const p of payments) {
    if (p.rentalId && activeRentalIds.has(p.rentalId)) continue;
    const k = String(p.type ?? "rent").toLowerCase();
    if (k === "rent" || k === "reservation" || k === "deposit") continue;
    const st = String(p.status ?? "").toLowerCase();
    if (["paid", "void", "voided", "waived", "refunded", "collections", "cancelled", "canceled"].includes(st)) continue;
    const d = String(p.dueDate ?? "").slice(0, 10);
    if (!d || d < today || d > upcomingThrough) continue;
    const bal = p.balanceDue == null || p.balanceDue === "" ? Number(p.amount ?? 0) : Number(p.balanceDue);
    if (!(bal > 0.004)) continue;
    add(d, vehicleFor(p), "upcomingCents", revenueCents(p, cents(bal), driverFor(p), "upcoming"), driverFor(p), true);
  }

  const scheduled = pendingScheduledCharges(input.scheduledCharges ?? [], [...input.payments, ...reservedPayments], today, upcomingThrough, knownRentals);
  for (const c of scheduled.due) {
    add(c.chargeOn, vehicleOf.get(c.rentalId) ?? null, "upcomingCents", c.amountCents, driverOfRental.get(c.rentalId) ?? null);
    scheduledCents += c.amountCents;
  }

  const entries = [...map.values()].sort((a, b) => a.month.localeCompare(b.month) || String(a.vehicleId ?? "").localeCompare(String(b.vehicleId ?? "")) || String(a.day ?? "").localeCompare(String(b.day ?? "")) || String(a.driverId ?? "").localeCompare(String(b.driverId ?? "")) || Number(!!a.closed) - Number(!!b.closed));
  const upcomingCents = entries.reduce((s, e) => s + e.upcomingCents, 0);
  let overdueCents = entries.reduce((s, e) => s + e.overdueCents, 0);
  // One number with Payments. A rounding cent stays on the largest real
  // overdue line (its rental, vehicle and due month). Only a gap with no
  // line at all is marked Unassigned, and it stays on the current month
  // instead of being silently parked on a blank vehicle.
  // Payments > Overdue Now holds the whole toll bill; the projection holds only our fee on it.
  const target = cents(fleetOverdue(ledgers, input.payments, covered, today, input.deals ?? null).total) - passThroughOverdueCents;
  if (target !== overdueCents) {
    const gap = target - overdueCents;
    // Prefer an active rental's line, so a rounding cent never moves into or out of the projections unseen.
    const real = entries.filter((x) => x.overdueCents > 0 && !x.closed);
    if (!real.length) real.push(...entries.filter((x) => x.overdueCents > 0));
    if (real.length) {
      real.sort((a, b) => b.overdueCents - a.overdueCents || a.month.localeCompare(b.month))[0]!.overdueCents += gap;
    } else if (gap !== 0) {
      entries.push({ month: thisMonth, vehicleId: null, upcomingCents: 0, overdueCents: gap, unassigned: true });
    }
    overdueCents = target;
  }
  const closedOverdueCents = entries.filter((e) => e.closed).reduce((s, e) => s + e.overdueCents, 0);
  const pausedNoDeal = input.deals && input.rentPauses ? [...input.rentPauses.keys()].filter((id) => activeIds.has(id) && !dealt.has(id)).sort() : undefined;
  const renterOverdueCents = cents(fleetOverdue(ledgers, input.payments, covered, today, input.deals ?? null).total);
  return { today, upcomingFrom, upcomingThrough, entries, upcomingCents, overdueCents, closedOverdueCents, renterOverdueCents, pausedCents, reservedCents, scheduledCents, reservedSkipped, scheduledSkipped: scheduled.skipped, ...(pausedNoDeal ? { pausedNoDeal } : {}) };
}

/** Upcoming and Overdue for one year's months (and one vehicle, when set), in cents. */
export function outlookForYear(outlook: EarningsOutlook | null | undefined, year: number, vehicleId?: string | null): {
  upcomingByMonth: number[];
  overdueByMonth: number[];
  upcomingCents: number;
  overdueCents: number;
} {
  const upcomingByMonth = Array.from({ length: 12 }, () => 0);
  const overdueByMonth = Array.from({ length: 12 }, () => 0);
  // Overdue is money owed now: it shows on its due month, and anything due in an earlier year shows in January.
  for (const e of outlook?.entries ?? []) {
    if (vehicleId && e.vehicleId !== vehicleId) continue;
    const y = Number(e.month.slice(0, 4));
    const m = Number(e.month.slice(5, 7)) - 1;
    if (!(m >= 0 && m < 12)) continue;
    if (y === year) {
      upcomingByMonth[m] += e.upcomingCents;
      overdueByMonth[m] += e.overdueCents;
    } else if (y < year && outlook && Number(outlook.today.slice(0, 4)) === year) {
      overdueByMonth[0] += e.overdueCents;
    }
  }
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
  return { upcomingByMonth, overdueByMonth, upcomingCents: sum(upcomingByMonth), overdueCents: sum(overdueByMonth) };
}

/**
 * The same for several years end to end (All Years): Jan through Dec of each year, in order.
 * Each entry sits on its own month. Money overdue from before the first year shown is put on that
 * year's January, so nothing owed is dropped and nothing is counted twice.
 */
export function outlookForYears(outlook: EarningsOutlook | null | undefined, years: readonly number[], vehicleId?: string | null): {
  upcomingByMonth: number[];
  overdueByMonth: number[];
  upcomingCents: number;
  overdueCents: number;
} {
  const first = years[0];
  if (years.length <= 1 || first === undefined) return outlookForYear(outlook, first ?? 0, vehicleId);
  const size = years.length * 12;
  const upcomingByMonth = Array.from({ length: size }, () => 0);
  const overdueByMonth = Array.from({ length: size }, () => 0);
  for (const e of outlook?.entries ?? []) {
    if (vehicleId && e.vehicleId !== vehicleId) continue;
    const y = Number(e.month.slice(0, 4));
    const m = Number(e.month.slice(5, 7)) - 1;
    if (!(m >= 0 && m < 12)) continue;
    const yearIndex = years.indexOf(y);
    if (yearIndex >= 0) {
      const at = yearIndex * 12 + m;
      upcomingByMonth[at] = (upcomingByMonth[at] ?? 0) + e.upcomingCents;
      overdueByMonth[at] = (overdueByMonth[at] ?? 0) + e.overdueCents;
    } else if (y < first) {
      overdueByMonth[0] = (overdueByMonth[0] ?? 0) + e.overdueCents;
    }
  }
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
  return { upcomingByMonth, overdueByMonth, upcomingCents: sum(upcomingByMonth), overdueCents: sum(overdueByMonth) };
}


/**
 * The outlook plus the look-ahead months (Dolmar, Dec 30 2026). The outlook is built exactly as before, so every
 * figure through Dec 31 (or this week's Saturday) is unchanged; a second build with the same rows runs the schedule
 * through aheadThrough and only its Upcoming due after that end is added. Overdue is owed now, so it is never ahead.
 */
export function buildEarningsOutlookAhead(input: Parameters<typeof buildEarningsOutlook>[0], aheadThrough: string | null | undefined): EarningsOutlook {
  const base = buildEarningsOutlook({ ...input, through: null });
  if (!aheadThrough || aheadThrough <= base.upcomingThrough) return base;
  const ahead = buildEarningsOutlook({ ...input, through: aheadThrough });
  const end = base.upcomingThrough;
  const later = ahead.entries
    .filter((e) => e.upcomingCents > 0 && (e.day ? e.day > end : e.month > end.slice(0, 7)))
    .map((e): OutlookEntry => ({ month: e.month, ...(e.day ? { day: e.day } : {}), vehicleId: e.vehicleId, ...(e.driverId ? { driverId: e.driverId } : {}), upcomingCents: e.upcomingCents, overdueCents: 0, ...(e.unassigned ? { unassigned: true } : {}) }));
  return { ...base, entries: [...base.entries, ...later], aheadThrough };
}

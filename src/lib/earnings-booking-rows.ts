/**
 * Earnings > Overview > By Vehicle: one row per booking (Dolmar, Dec 29 2026). When two or more bookings
 * had a car in the period, such as a renter who swapped off it and a new renter after them, each gets its
 * own row with its own renter, time on the car, rate and figures. The car row stays whole everywhere else
 * (ROI, the chart, fixed-cost totals), and the booking rows always add up to it, so Total never moves.
 *
 * Revenue follows the rental each payment names. A one-time expense goes to the booking it is tied to
 * (rental_id), else to the booking that had the car on its day (Dolmar, Dec 30 2026). Recurring expenses,
 * expenses no booking can claim, fixed costs, fees and refunds follow the days each booking had the car
 * (all of it to the current booking when nobody had a day yet). What is still
 * owed or still ahead stays with the booking that holds the car now. The goal is shared by booked days.
 *
 * The row that keeps the car's id is the booking named by the car's swap mark (so the Swap / Returned
 * grouping still pairs the two cars), else the current booking. Every other booking gets its own id and
 * no swap mark. Pure, so the table, its CSV and the tests share one rule.
 */
import type { MetricParts, EarningsMetrics } from "./earnings-metrics";
import { earningsMetrics } from "./earnings-metrics";
import type { PnlCarBooking, PnlCarRow } from "./owner-pnl-range";

export type BookingSplitRow = PnlCarRow & {
  metrics: EarningsMetrics;
  parts: MetricParts;
  projected?: (NonNullable<PnlCarRow["projected"]> & { goalCents: number; factor?: number }) | undefined;
};

/** The car behind a row: the row id for a car row, the car id for a booking row of its own. */
export function rowVehicleId(row: { id: string; vehicleId?: string | null }): string {
  return row.vehicleId || row.id;
}

/** "carId~rentalId": a booking row's own id. */
export function bookingRowId(vehicleId: string, rentalId: string): string {
  return vehicleId + "~" + rentalId;
}

/** Split cents by weights with largest remainders, so the shares always add back to the whole. */
export function shareCents(total: number, weights: readonly number[], fallback: number): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (!total) return weights.map(() => 0);
  if (sum <= 0) return weights.map((_, i) => (i === fallback ? total : 0));
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (Math.max(0, w) / sum) * abs);
  const out = raw.map(Math.floor);
  let left = abs - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, r: v - Math.floor(v) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left -= 1) out[order[k]!.i]! += 1;
  return out.map((v) => v * sign);
}

function keeperIndex(car: PnlCarRow, bookings: readonly PnlCarBooking[]): number {
  const marked = car.periodSwap ? bookings.findIndex((b) => b.rentalId === car.periodSwap!.rentalId) : -1;
  if (marked >= 0) return marked;
  const current = bookings.findIndex((b) => b.current);
  return current >= 0 ? current : bookings.length - 1;
}

/**
 * Replace each car row that holds two or more bookings with one row per booking. Rows without bookings
 * pass through untouched (with vehicleId set). Booking rows sum to the car row in every money field.
 */
export function splitBookingRows<T extends BookingSplitRow>(rows: readonly T[]): (T & { vehicleId: string; bookingRentalId?: string })[] {
  return rows.flatMap((car) => {
    const bookings = car.bookings ?? [];
    if (bookings.length < 2) return [{ ...car, vehicleId: car.id }];
    const n = bookings.length;
    const currentAt = Math.max(0, bookings.findIndex((b) => b.current));
    const keeper = keeperIndex(car, bookings);
    const days = bookings.map((b) => b.daysRented);
    const booked = bookings.map((b) => b.bookedDays);
    const byDays = (cents: number) => shareCents(cents, days, currentAt);
    const p = car.parts;
    // Revenue: each booking's own payments; income naming no booking on this car stays with the current one.
    const own = bookings.map((b) => b.revenueCents);
    const loose = p.collectedCents - own.reduce((a, b) => a + b, 0);
    const collected = own.map((cents, i) => cents + (i === currentAt ? loose : 0));
    const refunds = byDays(p.refundsCents);
    const fees = byDays(p.feesCents);
    const reimbursable = byDays(p.reimbursableCents);
    const company = byDays(p.companyCents);
    // Expenses by category, then whatever the categories do not hold, so each row's popover adds up.
    // One-time expenses owned by a booking go to its row; the rest of each category keeps the days share.
    const ownParts = bookings.map((b) => b.ownExpenseParts);
    const ownExpKnown = ownParts.every((list) => Array.isArray(list));
    const categoryShares = (car.expenseParts ?? []).map((part) => {
      if (!ownExpKnown) return byDays(part.cents);
      const own = ownParts.map((list) => (list ?? []).filter((row) => row.category === part.category).reduce((a, row) => a + row.cents, 0));
      const ownSum = own.reduce((a, b) => a + b, 0);
      const fits = part.cents >= 0 ? ownSum >= 0 && ownSum <= part.cents : ownSum <= 0 && ownSum >= part.cents;
      if (!fits) return byDays(part.cents);
      return byDays(part.cents - ownSum).map((c, i) => c + own[i]!);
    });
    const expenseLoose = byDays(p.vehicleExpenseCents - (car.expenseParts ?? []).reduce((a, part) => a + part.cents, 0));
    const fp = car.fixedParts;
    const gps = byDays(fp?.gpsCents ?? 0);
    const commercial = byDays(fp?.commercialCents ?? 0);
    // A rental-scoped fixed cost (a Renter Policy) goes to that rental's own row only. Whatever renter
    // insurance is not one of these bookings' own policies keeps the days-rented share.
    const renterTotal = fp?.renterCents ?? 0;
    const ownPolicy = bookings.map((b) => b.renterPolicyCents);
    const ownKnown = ownPolicy.every((c) => typeof c === "number");
    const ownSum = ownKnown ? ownPolicy.reduce((a, c) => a + (c ?? 0), 0) : 0;
    const renter = ownKnown && ownSum <= renterTotal
      ? byDays(renterTotal - ownSum).map((c, i) => c + (ownPolicy[i] ?? 0))
      : byDays(renterTotal);
    const reserve = byDays(fp?.reserveCents ?? 0);
    const fixedLoose = byDays(p.fixedCents - ((fp?.gpsCents ?? 0) + (fp?.commercialCents ?? 0) + (fp?.renterCents ?? 0)));
    const goal = car.projected ? shareCents(car.projected.goalCents, booked, currentAt) : null;
    const totalBooked = booked.reduce((a, b) => a + b, 0);
    return bookings.map((booking, i) => {
      const isCurrent = i === currentAt;
      const vehicleExpenseCents = categoryShares.reduce((a, s) => a + s[i]!, 0) + expenseLoose[i]!;
      const fixedCents = gps[i]! + commercial[i]! + renter[i]! + fixedLoose[i]!;
      const parts: MetricParts = {
        ...p,
        collectedCents: collected[i]!,
        refundsCents: refunds[i]!,
        vehicleExpenseCents,
        fixedCents,
        companyCents: company[i]!,
        feesCents: fees[i]!,
        upcomingCents: isCurrent ? p.upcomingCents : 0,
        overdueCents: isCurrent ? p.overdueCents : 0,
        remainingFixedCents: isCurrent ? p.remainingFixedCents : 0,
        reimbursableCents: reimbursable[i]!,
      };
      const metrics = earningsMetrics(parts);
      const projected = car.projected && goal
        ? {
          ...car.projected,
          goalCents: goal[i]!,
          netCents: metrics.projectedNetCents,
          ...("factor" in car.projected && typeof car.projected.factor === "number"
            ? { factor: totalBooked > 0 ? car.projected.factor * (booked[i]! / totalBooked) : (isCurrent ? car.projected.factor : 0) }
            : {}),
        }
        : undefined;
      const keep = i === keeper;
      return {
        ...car,
        id: keep ? car.id : bookingRowId(car.id, booking.rentalId),
        vehicleId: car.id,
        bookingRentalId: booking.rentalId,
        bookings: undefined,
        parts,
        metrics,
        revenueCents: metrics.revenueCents,
        refundsCents: parts.refundsCents,
        expenseCents: vehicleExpenseCents,
        fixedCents: car.fixedCents == null ? car.fixedCents : fixedCents,
        ...(fp ? { fixedParts: { gpsCents: gps[i]!, commercialCents: commercial[i]!, renterCents: renter[i]!, reserveCents: reserve[i]! } } : {}),
        expenseParts: (car.expenseParts ?? [])
          .map((part, k) => ({ ...part, cents: categoryShares[k]![i]! }))
          .filter((part) => part.cents !== 0),
        feesCents: car.feesCents == null ? null : parts.feesCents,
        netCents: metrics.actualNetCents,
        projected,
        ...(car.projectedNetCents !== undefined ? { projectedNetCents: metrics.projectedNetCents } : {}),
        weeklyRate: booking.weeklyRate,
        weeklyRateSource: booking.weeklyRateSource,
        weeklyRateCount: booking.weeklyRateCount,
        waiverWeekly: booking.waiverWeekly,
        periodRenter: booking.renter,
        periodSwap: keep ? car.periodSwap ?? null : null,
        firstRentedDayInRange: booking.firstRentedDayInRange,
        daysRented: booking.daysRented,
        rentedInRange: booking.daysRented > 0,
        // The car's reserve is one balance; it sits on the row that keeps the car.
        ...(car.reserveBalanceCents !== undefined ? { reserveBalanceCents: keep ? car.reserveBalanceCents : 0 } : {}),
        ...(car.reserve !== undefined && !keep ? { reserve: undefined } : {}),
      } as T & { vehicleId: string; bookingRentalId?: string };
    });
  });
}

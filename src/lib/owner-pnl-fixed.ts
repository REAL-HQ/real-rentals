import { computeCarNet, type FixedCostCar } from "./fixed-costs";
import { overviewMonthShare } from "./overview-car-share";
import { periodFixedCosts } from "./fixed-cost-period";
import { decimalSourceCents } from "./unified-finance-live-mapping";
import {
  buildOwnerPnlMonth,
  spanWindow,
  type OwnerCharge,
  type OwnerExpenseRow,
  type OwnerPnlDirectory,
  type OwnerPnlMonth,
  type OwnerPnlWindow,
} from "./owner-pnl";

/**
 * Fixed Costs inside the Owner P&L. Pure: no reads, no writes.
 *
 * Fixed Costs (Commercial insurance, Renter Policy, GPS, Maintenance Reserve)
 * are flat monthly fees: GPS, insurance and Spare Trackers count IN FULL on the
 * first day of their month (Dolmar, Dec 8 2026), so a range holds a month's
 * costs only when it holds that day, and a day or week that does not holds $0.
 * The Maintenance Reserve alone is still set aside by the day. They
 * count only from `since` on, because the bills were loaded then and earlier
 * months were never priced. The per car math is the one the Fixed Costs page
 * uses (computeCarNet), so the reserve shrinks to protect the $1,000 goal.
 *
 * No double counting: a recorded GPS expense on a fleet car is left out of
 * Expenses because Fixed Costs already charge a tracker fee to every car. A
 * recorded Insurance expense stays in Expenses: renter policies are paid by
 * different renters at different times, so a recorded payment (for example a
 * past renter's down payment) is a different cost from the policy line that
 * Fixed Costs charge. Any other recorded cost stays in Expenses.
 */

export const FIXED_COSTS_SINCE = "2026-11-01";

export type FixedPnlBasis = {
  /** First day Fixed Costs count (YYYY-MM-DD). */
  since: string;
  cars: FixedCostCar[];
  /** Spare Trackers: fleet overhead, in Fixed Costs but not on any car. */
  spareMonthly: number;
  /** The fleet-wide monthly net goal per car in force, in dollars. Omitted: NET_GOAL_PER_CAR. */
  netGoal?: number;
  vehicles?: import("./fixed-costs").FixedCostVehicle[];
  fleetNotes?: string | null;
  fleetMonthly?: number;
  renterPolicies?: { rentalId: string; monthly: number; vehicleId: string | null }[];
  rentals?: import("./fixed-cost-period").PeriodRental[];
  swaps?: import("./fixed-cost-period").PeriodSwap[];
};

export type FixedLineCents = {
  commercialCents: number;
  renterCents: number;
  /** All GPS, Spare Trackers included. */
  gpsCents: number;
  spareCents: number;
  reserveCents: number;
  totalCents: number;
};

export const ZERO_FIXED_LINE: FixedLineCents = { commercialCents: 0, renterCents: 0, gpsCents: 0, spareCents: 0, reserveCents: 0, totalCents: 0 };

/**
 * The reserve is a set-aside, not a company expense. `expenseCents` is the
 * part of a fixed-cost line that belongs in Expenses and lowers Net.
 * `reserveCents` is shown on its own, below Net, and is not subtracted there.
 */
export function reserveSetAside(line: Pick<FixedLineCents, "totalCents" | "reserveCents"> | null | undefined): { expenseCents: number; reserveCents: number } {
  const reserveCents = line?.reserveCents ?? 0;
  const totalCents = line?.totalCents ?? 0;
  return { reserveCents, expenseCents: totalCents - reserveCents };
}

/** Net minus the set-aside. A secondary figure. Net itself is unchanged. */
export function netAfterReserve(netCents: number | null, reserveCents: number): number | null {
  if (netCents === null || !Number.isSafeInteger(reserveCents)) return null;
  const value = netCents - reserveCents;
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Toll and ticket cents that change Net. A missing, unsafe, or zero read
 * leaves Net as the Owner P&L computed it. Tiles, the statement, and the
 * owner statement CSV all use this gate.
 */
export function ledgerTollCents(tollsCents: number | null | undefined): number {
  if (tollsCents == null || !Number.isSafeInteger(tollsCents) || tollsCents === 0) return 0;
  return tollsCents;
}

/** Owner P&L net minus the toll and ticket bills for the same period. */
export function netWithLedgerTolls(netCents: number | null, tollsCents: number | null | undefined): number | null {
  const tolls = ledgerTollCents(tollsCents);
  if (netCents === null || tolls === 0) return netCents;
  const value = netCents - tolls;
  return Number.isSafeInteger(value) ? value : null;
}

export function addFixedLines(a: FixedLineCents, b: FixedLineCents): FixedLineCents {
  return {
    commercialCents: a.commercialCents + b.commercialCents,
    renterCents: a.renterCents + b.renterCents,
    gpsCents: a.gpsCents + b.gpsCents,
    spareCents: a.spareCents + b.spareCents,
    reserveCents: a.reserveCents + b.reserveCents,
    totalCents: a.totalCents + b.totalCents,
  };
}

export type FixedSegment = {
  month: string; from: string; through: string;
  /** Days covered / days in the month. The reserve set-aside and the net goal scale by it. */
  fraction: number;
  /** 1 when the segment holds the day the month's fixed costs are booked (the 1st, or `since` in its own month), else 0. */
  costFraction: number;
};

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The part of each month inside from..through that is on or after `since`. */
export function fixedSegments(from: string, through: string, since: string): FixedSegment[] {
  const start = from > since ? from : since;
  if (start > through) return [];
  const out: FixedSegment[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  for (let guard = 0; guard < 400; guard++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const monthFrom = `${key}-01`;
    const monthLength = daysInMonth(year, month);
    const monthThrough = `${key}-${String(monthLength).padStart(2, "0")}`;
    if (monthFrom > through) break;
    const segFrom = start > monthFrom ? start : monthFrom;
    const segThrough = through < monthThrough ? through : monthThrough;
    if (segFrom <= segThrough) {
      const days = Number(segThrough.slice(8, 10)) - Number(segFrom.slice(8, 10)) + 1;
      const bookedOn = since > monthFrom ? since : monthFrom;
      out.push({ month: key, from: segFrom, through: segThrough, fraction: days / monthLength, costFraction: segFrom <= bookedOn && bookedOn <= segThrough ? 1 : 0 });
    }
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return out;
}

/** Drop recorded GPS expenses on fleet cars: Fixed Costs already charge each car a tracker fee. */
export function excludeCoveredExpenses(expenses: OwnerExpenseRow[], basis: FixedPnlBasis): { kept: OwnerExpenseRow[]; excludedCents: number; excludedCount: number } {
  const cars = new Map(basis.cars.map((car) => [car.vehicleId, car]));
  const kept: OwnerExpenseRow[] = [];
  let excludedCents = 0;
  let excludedCount = 0;
  for (const row of expenses) {
    const category = (row.category ?? "").trim().toLowerCase();
    const car = row.vehicleId ? cars.get(row.vehicleId) : undefined;
    const dated = !!row.incurredOn && row.incurredOn >= basis.since;
    const covered = !!car && dated && !row.maintenanceRecordId
      && category === "gps" && car.gps != null;
    if (!covered) {
      kept.push(row);
      continue;
    }
    excludedCount += 1;
    excludedCents += row.amount == null ? 0 : decimalSourceCents(row.amount) ?? 0;
  }
  return { kept, excludedCents, excludedCount };
}

export type FixedMonthCar = { vehicleId: string; revenue: number | null; expenses: number | null };
export type FixedMonth = FixedSegment & { cars: FixedMonthCar[] };

export type FixedForWindow = {
  line: FixedLineCents;
  byCar: Record<string, FixedLineCents>;
  /** Renter Insurance cents on each car by the rental whose policy it is: byCarRental[vehicleId][rentalId]. */
  byCarRental: Record<string, Record<string, number>>;
  months: FixedMonth[];
};

const cents = (dollars: number) => Math.round(dollars * 100);

/**
 * Builds a calculator over one directory and charge list. Per month results
 * are cached, so the range, the prior range, the trend and all-time share work.
 */
export function makeFixedCalculator(input: { basis: FixedPnlBasis; directory: OwnerPnlDirectory; charges: OwnerCharge[]; today: string }) {
  const monthCache = new Map<string, OwnerPnlMonth | null>();
  const built = (seg: FixedSegment, revenueKnown: boolean): OwnerPnlMonth | null => {
    const key = `${seg.from}|${seg.through}|${revenueKnown}`;
    if (monthCache.has(key)) return monthCache.get(key) ?? null;
    const window = spanWindow(seg.from, seg.through, seg.month);
    const month = window
      ? buildOwnerPnlMonth({ ...input.directory, month: seg.month, window, charges: input.charges, revenueKnown })
      : null;
    monthCache.set(key, month);
    return month;
  };

  return function fixedFor(window: Pick<OwnerPnlWindow, "from" | "through">, revenueKnown: boolean, vehicleId: string | null): FixedForWindow {
    const byCar: Record<string, FixedLineCents> = {};
    const byCarRental: Record<string, Record<string, number>> = {};
    const months: FixedMonth[] = [];
    let line = ZERO_FIXED_LINE;
    // A month still running is read through today: its fixed costs are already in full (booked on the 1st), its reserve is by the day.
    const through = window.through < input.today ? window.through : input.today;
    for (const seg of fixedSegments(window.from, through, input.basis.since)) {
      const month = built(seg, revenueKnown);
      const known = !!month && month.revenueCents !== null && month.expensesComplete && month.refundsCents !== null;
      const rows = new Map((month?.vehicles ?? []).map((row) => [row.id, row]));
      const monthCars: FixedMonthCar[] = [];
      const monthEnd = `${seg.month}-${String(new Date(Date.UTC(Number(seg.month.slice(0, 4)), Number(seg.month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
      const period = seg.costFraction && input.basis.vehicles?.length
        ? periodFixedCosts({
          month: seg.month,
          from: `${seg.month}-01`,
          through: monthEnd,
          vehicles: input.basis.vehicles,
          cars: input.basis.cars,
          fleetMonthly: input.basis.fleetMonthly ?? 0,
          fleetNotes: input.basis.fleetNotes ?? null,
          renterPolicies: (input.basis.renterPolicies ?? []).map((p) => ({ rentalId: p.rentalId, monthly: p.monthly })),
          rentals: input.basis.rentals ?? [],
          swaps: input.basis.swaps ?? [],
          spareMonthly: input.basis.spareMonthly,
        })
        : null;
      for (const car of input.basis.cars) {
        const row = rows.get(car.vehicleId);
        const revenue = known ? ((row?.incomeCents ?? 0) - (row?.refundsCents ?? 0)) / 100 : null;
        const expenses = known ? (row?.expenseCents ?? 0) / 100 : null;
        monthCars.push({ vehicleId: car.vehicleId, revenue, expenses });
        if (vehicleId && car.vehicleId !== vehicleId) continue;
        const share = overviewMonthShare({ month: seg.month, createdAt: car.createdAt, status: car.status });
        const priced = period?.byCar[car.vehicleId];
        const net = computeCarNet({
          car: priced ? { ...car, roamly: priced.commercial, renterPolicy: priced.renter, gps: priced.gps } : car,
          revenue,
          expenses,
          fraction: seg.fraction * share,
          costFraction: priced ? 1 : seg.costFraction * share,
        });
        const carLine: FixedLineCents = {
          commercialCents: cents(priced ? priced.commercial : net.roamlyCost),
          renterCents: cents(priced ? priced.renter : net.renterCost),
          gpsCents: cents(priced ? priced.gps : net.gpsCost),
          spareCents: 0,
          reserveCents: cents(net.reserveApplied),
          totalCents: 0,
        };
        carLine.totalCents = carLine.commercialCents + carLine.renterCents + carLine.gpsCents + carLine.reserveCents;
        byCar[car.vehicleId] = addFixedLines(byCar[car.vehicleId] ?? ZERO_FIXED_LINE, carLine);
        const mine = priced ? period?.byCarRental[car.vehicleId] : undefined;
        if (mine) {
          const into = (byCarRental[car.vehicleId] ??= {});
          for (const [rentalId, dollars] of Object.entries(mine)) into[rentalId] = (into[rentalId] ?? 0) + cents(dollars);
        }
        line = addFixedLines(line, carLine);
      }
      if (!vehicleId && seg.costFraction) {
        const spare = cents((period?.spare ?? input.basis.spareMonthly) * (period ? 1 : seg.costFraction));
        const overhead = cents((period?.overheadCommercial ?? 0) + (period?.overheadGps ?? 0));
        if (spare > 0) line = addFixedLines(line, { ...ZERO_FIXED_LINE, gpsCents: spare, spareCents: spare, totalCents: spare });
        if (overhead > 0) line = addFixedLines(line, { ...ZERO_FIXED_LINE, commercialCents: cents(period?.overheadCommercial ?? 0), gpsCents: cents(period?.overheadGps ?? 0), totalCents: overhead });
      }
      months.push({ ...seg, cars: monthCars });
    }
    return { line, byCar, byCarRental, months };
  };
}

/**
 * Earnings > Overview: ONE definition per number (Dolmar, Dec 8 2026). The headline, the KPI
 * cards, the chart's hover overlay, the By Vehicle rows and Totals, and every other pill get their
 * figures from this file, so none of them can compute its own version. Pure: no database, no
 * Stripe, no React. Amounts are whole cents.
 *
 *   Revenue (Collected)   verified Stripe charges + recorded payments, refunds taken off
 *   Expenses              vehicle expenses (purchase and onboarding costs left out) + fixed costs + Stripe fees
 *                         + company costs (tolls and tickets, overhead not split by car)
 *   Fees                  Stripe processing fees: each car carries the fees on its own charges; fees with no
 *                         car (Stripe Billing and Invoicing usage, Reservation Fees) sit on the Company Costs row
 *   Actual Net            Revenue - Expenses
 *   Projected Revenue     Revenue + Upcoming + Overdue
 *   Projected Expenses    Expenses + the fixed costs of months that have not started yet
 *                         - toll and ticket bills a renter still owes us (pass-through, below)
 *
 * Fixed costs (GPS, insurance, Spare Trackers) are flat monthly fees: each counts IN FULL from the
 * 1st of its month, never by the day (Dolmar, Dec 8 2026). So the month now running already holds
 * all of its fixed costs and has none ahead; only a month wholly in the future has them ahead.
 *   Projected Net         Projected Revenue - Projected Expenses
 *
 * A finished period has nothing upcoming, nothing overdue and no fixed costs ahead, so its
 * Projected figures ARE its Actual figures (Dolmar's rule). Overdue is money owed now: an amount
 * that fell due in a month before the current one counts in the CURRENT month, never in the
 * month it was due. So a past month viewed alone shows Upcoming $0 and Overdue $0, the current
 * month's Overdue includes earlier months still unpaid, and the year and All Years still hold
 * every dollar owed once.
 *
 * A WEEK (Dolmar, Dec 16 2026) is one more scope (MetricsScope.week), Sunday through Saturday ET, the
 * Revenue tab's week. The same formulas apply to the week's days:
 *   - Revenue, Expenses, Actual Net: what the P&L read for the week's days through today holds.
 *   - Fixed costs: booked in full on the 1st (the rule above), so the week that holds the 1st carries the
 *     month's fixed costs and the other weeks carry none (the P&L's own range rule, owner-pnl-fixed.ts).
 *     A 1st that is still ahead of today (the week now running ends in the next month) is the week's
 *     remaining fixed cost, so Projected Net counts it.
 *   - Upcoming: rent, deals, late fees and scheduled charges due on the week's days from today on.
 *   - Overdue: owed now, so it counts in the week now running (earlier weeks' overdue carried in, like a
 *     month); a finished week keeps none of its own.
 * A week that is over has nothing upcoming, overdue or ahead, so its Projected figures ARE its Actual figures.
 *
 * Company costs are not split by car. They count only when no Vehicle, Renter, Source or Category
 * filter is on (companyCostsOn); with a car picked, the cards, the overlay and the table all leave
 * them out, so the three still agree.
 */
import type { EarningsOutlook } from "./earnings-outlook";
import { ledgerTollCents, reserveSetAside } from "./owner-pnl-fixed";
import type { OwnerPnlView, PnlCarRow, PnlExpenseMonth } from "./owner-pnl-range";
import { reserveFor } from "./reserve-balance";
import { weekEndOf } from "./earnings-week";
import { isOnboardingVehicle, overviewMonthShare } from "./overview-car-share";
import { ALL_GPS_TRACKERS, FLEET_INSURANCE, RENTERS_INSURANCE, SPARE_GPS_TRACKERS } from "@/lib/insurance-labels";

/** The raw amounts every figure is made of. One set per car row, per month, or per period. */
export type MetricParts = {
  /** Counted income, before refunds. */
  collectedCents: number;
  refundsCents: number;
  /** Operating expenses recorded on cars. */
  vehicleExpenseCents: number;
  /** Fixed costs of every month the period has started: each month in full (GPS, commercial insurance, renter insurance). No reserve. */
  fixedCents: number;
  /** Costs not split by car: tolls and tickets, expenses with no car. Stripe fees are in feesCents. */
  companyCents: number;
  /** Stripe processing fees: the car's own on a car row, the ones with no car on the Company Costs row. */
  feesCents: number;
  upcomingCents: number;
  overdueCents: number;
  /** Fixed costs of the period's months that have not started yet. $0 for the month now running. */
  remainingFixedCents: number;
  /**
   * Pass-through: toll and ticket bills billed to a renter who has not paid yet. The bill is already
   * in Company Costs (Tolls And Tickets) but the renter pays it back, so it is not a cost of the
   * projected month. Upcoming and Overdue hold only our fee on those bills (lib/pass-through.ts).
   */
  reimbursableCents: number;
};

export const ZERO_PARTS: MetricParts = { collectedCents: 0, refundsCents: 0, vehicleExpenseCents: 0, fixedCents: 0, companyCents: 0, feesCents: 0, upcomingCents: 0, overdueCents: 0, remainingFixedCents: 0, reimbursableCents: 0 };

export function addParts(a: MetricParts, b: MetricParts): MetricParts {
  return {
    collectedCents: a.collectedCents + b.collectedCents,
    refundsCents: a.refundsCents + b.refundsCents,
    vehicleExpenseCents: a.vehicleExpenseCents + b.vehicleExpenseCents,
    fixedCents: a.fixedCents + b.fixedCents,
    companyCents: a.companyCents + b.companyCents,
    feesCents: a.feesCents + b.feesCents,
    upcomingCents: a.upcomingCents + b.upcomingCents,
    overdueCents: a.overdueCents + b.overdueCents,
    remainingFixedCents: a.remainingFixedCents + b.remainingFixedCents,
    reimbursableCents: a.reimbursableCents + b.reimbursableCents,
  };
}

export type EarningsMetrics = {
  revenueCents: number;
  vehicleExpenseCents: number;
  fixedCents: number;
  companyCents: number;
  /** Stripe processing fees (the Fees column). */
  feesCents: number;
  /** vehicle + fixed + fees + company. */
  expensesCents: number;
  actualNetCents: number;
  upcomingCents: number;
  overdueCents: number;
  projectedRevenueCents: number;
  remainingFixedCents: number;
  /** Toll and ticket bills renters still owe us, taken off Projected Expenses. */
  reimbursableCents: number;
  projectedExpensesCents: number;
  projectedNetCents: number;
};

/** THE formulas. Every Earnings figure on the page is one of these fields. */
export function earningsMetrics(parts: MetricParts): EarningsMetrics {
  const revenueCents = parts.collectedCents - parts.refundsCents;
  const expensesCents = parts.vehicleExpenseCents + parts.fixedCents + parts.feesCents + parts.companyCents;
  const projectedRevenueCents = revenueCents + parts.upcomingCents + parts.overdueCents;
  const projectedExpensesCents = expensesCents + parts.remainingFixedCents - parts.reimbursableCents;
  return {
    revenueCents,
    vehicleExpenseCents: parts.vehicleExpenseCents,
    fixedCents: parts.fixedCents,
    companyCents: parts.companyCents,
    feesCents: parts.feesCents,
    expensesCents,
    actualNetCents: revenueCents - expensesCents,
    upcomingCents: parts.upcomingCents,
    overdueCents: parts.overdueCents,
    projectedRevenueCents,
    remainingFixedCents: parts.remainingFixedCents,
    reimbursableCents: parts.reimbursableCents,
    projectedExpensesCents,
    projectedNetCents: projectedRevenueCents - projectedExpensesCents,
  };
}

/** What the page is showing: the period, and the filters that narrow it. */
export type MetricsScope = {
  /** Eastern Time today, YYYY-MM-DD. */
  today: string;
  /** First month of the period, YYYY-MM. Null for All Years. */
  fromMonth: string | null;
  /** Last month of the period, YYYY-MM: the month itself, December of the year, or December of this year for All Years. */
  endMonth: string;
  vehicleId: string;
  driverId: string;
  source: string;
  category: string;
  /** Week mode: the week's Sunday and Saturday. Month fields then hold the months those two days are in. */
  week?: { from: string; end: string } | null;
};

/** The scope for the page's filter bar: a month, a year (month null) or All Years (year null). */
export function metricsScope(input: { year: number | null; month: number | null; today: string; vehicleId?: string | null; driverId?: string | null; source?: string | null; category?: string | null; /** The week's Sunday: Week mode. */ week?: string | null }): MetricsScope {
  const pad = (n: number) => String(n).padStart(2, "0");
  const thisYear = Number(input.today.slice(0, 4));
  const base = { today: input.today, vehicleId: input.vehicleId || "", driverId: input.driverId || "", source: input.source || "", category: input.category || "" };
  if (input.week) {
    const from = input.week;
    const end = weekEndOf(from);
    return { ...base, fromMonth: from.slice(0, 7), endMonth: end.slice(0, 7), week: { from, end } };
  }
  if (input.year === null) return { ...base, fromMonth: null, endMonth: `${thisYear}-12` };
  if (input.month === null) return { ...base, fromMonth: `${input.year}-01`, endMonth: `${input.year}-12` };
  return { ...base, fromMonth: `${input.year}-${pad(input.month)}`, endMonth: `${input.year}-${pad(input.month)}` };
}

/** Stripe fees, tolls and tickets and fleet overhead count only when nothing narrows the page to a car, a renter, a source or a category. */
export function companyCostsOn(scope: Pick<MetricsScope, "vehicleId" | "driverId" | "source" | "category">): boolean {
  return !scope.vehicleId && !scope.driverId && !scope.source && !scope.category;
}

/**
 * Upcoming and Overdue are rent that is owed, so they follow the Vehicle and Renter filters. Money
 * not paid yet has no payment source and no expense category, so with a Source or Category filter
 * on they are $0 rather than the whole fleet's figure.
 */
export function receivablesOn(scope: Pick<MetricsScope, "source" | "category">): boolean {
  return !scope.source && !scope.category;
}

/** The toll and ticket cents a scope counts: the ledger's figure when company costs are on, else 0. */
export function scopeTollCents(scope: Pick<MetricsScope, "vehicleId" | "driverId" | "source" | "category">, tollsCents: number | null | undefined): number {
  return companyCostsOn(scope) ? ledgerTollCents(tollsCents) : 0;
}

const nextMonth = (month: string) => {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m >= 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
};

/** The share of one calendar month's fixed costs still ahead of today: 1 for a month that has not started, 0 otherwise (a month's fixed costs count in full from its 1st). */
export function monthAheadShare(month: string, today: string): number {
  return month > today.slice(0, 7) ? 1 : 0;
}

/** A monthly fixed cost for the part of one month still ahead of today, whole cents. */
export function remainingFixedForMonth(monthlyCents: number, month: string, today: string): number {
  return Math.round(monthlyCents * monthAheadShare(month, today));
}

/** A monthly fixed cost for every day of the scope still ahead of today: each month rounded on its own, so the months add up to the period. */
export function remainingFixedCents(monthlyCents: number, scope: Pick<MetricsScope, "fromMonth" | "endMonth" | "today"> & { week?: MetricsScope["week"] }): number {
  if (!monthlyCents) return 0;
  // A week: the monthly cost is booked on the 1st, so it is ahead only when a 1st falls after today inside the week.
  if (scope.week) {
    const first = scope.week.end.slice(0, 8) + "01";
    return first > scope.today && first >= scope.week.from && first <= scope.week.end ? monthlyCents : 0;
  }
  const current = scope.today.slice(0, 7);
  let month = scope.fromMonth && scope.fromMonth > current ? scope.fromMonth : current;
  let total = 0;
  for (let guard = 0; guard < 240 && month <= scope.endMonth; guard++, month = nextMonth(month)) total += remainingFixedForMonth(monthlyCents, month, scope.today);
  return total;
}

/** A fleet car's configured monthly fixed costs (GPS + commercial insurance + renter insurance), cents. 0 for a car out of the fleet or still onboarding. */
export function carMonthlyFixedCents(car: Pick<PnlCarRow, "fixedMonthly" | "inFleet" | "vehicleStatus">): number {
  if (car.inFleet === false || !car.fixedMonthly || isOnboardingVehicle(car.vehicleStatus)) return 0;
  return car.fixedMonthly.gpsCents + car.fixedMonthly.commercialCents + car.fixedMonthly.renterCents;
}

/** Remaining fixed costs for one car, prorated in the month the car was added. */
export function remainingFixedCentsForCar(car: Pick<PnlCarRow, "fixedMonthly" | "inFleet" | "vehicleStatus" | "createdAt">, scope: Pick<MetricsScope, "fromMonth" | "endMonth" | "today"> & { week?: MetricsScope["week"] }): number {
  const monthly = carMonthlyFixedCents(car);
  if (!monthly) return 0;
  if (scope.week) {
    const first = scope.week.end.slice(0, 8) + "01";
    if (!(first > scope.today && first >= scope.week.from && first <= scope.week.end)) return 0;
    return Math.round(monthly * overviewMonthShare({ month: first.slice(0, 7), createdAt: car.createdAt, status: car.vehicleStatus }));
  }
  const current = scope.today.slice(0, 7);
  let month = scope.fromMonth && scope.fromMonth > current ? scope.fromMonth : current;
  let total = 0;
  for (let guard = 0; guard < 240 && month <= scope.endMonth; guard++, month = nextMonth(month)) {
    total += Math.round(remainingFixedForMonth(monthly, month, scope.today) * overviewMonthShare({ month, createdAt: car.createdAt, status: car.vehicleStatus }));
  }
  return total;
}

export type ScopedOutlook = {
  upcomingCents: number;
  overdueCents: number;
  /** Toll and ticket bills renters still owe us, by the month their expense sits in. Company costs only (companyCostsOn). */
  reimbursableCents: number;
  /** By the month the bill's expense counts in, YYYY-MM. */
  reimbursableByMonth: Map<string, number>;
  /** By vehicle id; "" holds amounts tied to no car. */
  byCar: Map<string, { upcomingCents: number; overdueCents: number }>;
  /** By the month each amount counts in, YYYY-MM. */
  byMonth: Map<string, { upcomingCents: number; overdueCents: number }>;
};

/**
 * The month an overdue amount counts in. Overdue is money owed now, so anything that fell due
 * before the current month is carried forward to the current month (earlier years included):
 * a finished month keeps no Overdue of its own and nothing owed is dropped from the year.
 */
export function overdueMonth(dueMonth: string, today: string): string {
  const current = today.slice(0, 7);
  return dueMonth < current ? current : dueMonth;
}

/**
 * Upcoming and Overdue for a scope, from the shared rental ledger (lib/earnings-outlook.ts). Null
 * while that read has not arrived. The period, the Vehicle filter and the Renter filter narrow
 * both; a Source or Category filter turns both off (receivablesOn). Upcoming counts in the month
 * it is due; Overdue counts in overdueMonth(). Overdue counts only active rentals: entries the
 * outlook marks `closed` (balances left on closed rentals) are skipped.
 */
export function scopedOutlook(outlook: Pick<EarningsOutlook, "entries"> | null | undefined, scope: MetricsScope): ScopedOutlook | null {
  if (!outlook) return null;
  const out: ScopedOutlook = { upcomingCents: 0, overdueCents: 0, reimbursableCents: 0, reimbursableByMonth: new Map(), byCar: new Map(), byMonth: new Map() };
  if (!receivablesOn(scope)) return out;
  const week = scope.week ?? null;
  const inScope = (month: string) => month <= scope.endMonth && !(scope.fromMonth && month < scope.fromMonth);
  // A week reads by the day: an amount counts when its day is in the week; overdue (owed now) counts in the week now running.
  const inWeek = (day: string | undefined, month: string) => { const d = day ?? `${month}-01`; return !!week && d >= week.from && d <= week.end; };
  const currentWeek = !!week && scope.today >= week.from && scope.today <= week.end;
  const add = (month: string, carKey: string, upcomingCents: number, overdueCents: number) => {
    if ((!upcomingCents && !overdueCents) || !inScope(month)) return;
    out.upcomingCents += upcomingCents;
    out.overdueCents += overdueCents;
    const car = out.byCar.get(carKey) ?? { upcomingCents: 0, overdueCents: 0 };
    out.byCar.set(carKey, { upcomingCents: car.upcomingCents + upcomingCents, overdueCents: car.overdueCents + overdueCents });
    const slot = out.byMonth.get(month) ?? { upcomingCents: 0, overdueCents: 0 };
    out.byMonth.set(month, { upcomingCents: slot.upcomingCents + upcomingCents, overdueCents: slot.overdueCents + overdueCents });
  };
  for (const entry of outlook.entries) {
    if (scope.vehicleId && entry.vehicleId !== scope.vehicleId) continue;
    if (scope.driverId && (entry.driverId ?? null) !== scope.driverId) continue;
    const carKey = entry.vehicleId ?? "";
    // The toll and ticket expense is a company cost, so its reimbursable part counts only when company costs do.
    if (entry.reimbursableCents && !entry.closed && companyCostsOn(scope) && (week ? inWeek(entry.day, entry.month) : inScope(entry.month))) {
      out.reimbursableCents += entry.reimbursableCents;
      out.reimbursableByMonth.set(entry.month, (out.reimbursableByMonth.get(entry.month) ?? 0) + entry.reimbursableCents);
    }
    if (week) {
      // Upcoming by its due day; Overdue only in the week now running.
      if (entry.upcomingCents && inWeek(entry.day, entry.month)) add(entry.month, carKey, entry.upcomingCents, 0);
      if (!entry.closed && entry.overdueCents && currentWeek) add(entry.month, carKey, 0, entry.overdueCents);
      continue;
    }
    add(entry.month, carKey, entry.upcomingCents, 0);
    // Only the car's current (active) rentals count toward Overdue in the projections. A closed
    // rental's unpaid balance is an earlier renter's debt: it stays in Collections and Payments >
    // Overdue Now, never in this car's Projected Net (Dolmar t1058u, Dec 10 2026).
    if (entry.closed) continue;
    add(overdueMonth(entry.month, scope.today), carKey, 0, entry.overdueCents);
  }
  return out;
}

/**
 * Past-due balances left on closed or returned rentals (a repo, for example), for the same scope as
 * scopedOutlook. Earnings projections leave them out (Dolmar t1058u, Dec 10 2026), but Overview
 * Collections and Payments > Overdue Now count them, so the Earnings card shows them as their own
 * "Repo Balance" line: active overdue + this = the past-due total everywhere else.
 */
export function scopedClosedOverdueCents(outlook: Pick<EarningsOutlook, "entries"> | null | undefined, scope: MetricsScope): number {
  if (!outlook || !receivablesOn(scope)) return 0;
  const inScope = (month: string) => month <= scope.endMonth && !(scope.fromMonth && month < scope.fromMonth);
  let cents = 0;
  for (const entry of outlook.entries) {
    if (!entry.closed || !entry.overdueCents) continue;
    if (scope.vehicleId && entry.vehicleId !== scope.vehicleId) continue;
    if (scope.driverId && (entry.driverId ?? null) !== scope.driverId) continue;
    if (scope.week) {
      // Owed now: it belongs to the week now running only.
      if (!(scope.today >= scope.week.from && scope.today <= scope.week.end)) continue;
      cents += entry.overdueCents;
      continue;
    }
    if (!inScope(overdueMonth(entry.month, scope.today))) continue;
    cents += entry.overdueCents;
  }
  return cents;
}

/** Upcoming and Overdue per chart month (YYYY-MM keys, in chart order). Anything overdue from before the first month sits on the first one. */
export function outlookByChartMonth(scoped: ScopedOutlook | null, months: readonly string[]): { upcomingByMonth: number[]; overdueByMonth: number[]; reimbursableByMonth: number[]; upcomingCents: number; overdueCents: number } | null {
  if (!scoped) return null;
  const upcomingByMonth = months.map(() => 0);
  const overdueByMonth = months.map(() => 0);
  const reimbursableByMonth = months.map(() => 0);
  const first = months[0];
  for (const [month, cents] of scoped.reimbursableByMonth) {
    const at = months.indexOf(month);
    if (at >= 0) reimbursableByMonth[at] = (reimbursableByMonth[at] ?? 0) + cents;
  }
  for (const [month, amounts] of scoped.byMonth) {
    const at = months.indexOf(month);
    const index = at >= 0 ? at : first !== undefined && month < first ? 0 : -1;
    if (index < 0) continue;
    upcomingByMonth[index] = (upcomingByMonth[index] ?? 0) + amounts.upcomingCents;
    overdueByMonth[index] = (overdueByMonth[index] ?? 0) + amounts.overdueCents;
  }
  return { upcomingByMonth, overdueByMonth, reimbursableByMonth, upcomingCents: scoped.upcomingCents, overdueCents: scoped.overdueCents };
}

type StatementView = Pick<OwnerPnlView, "current" | "fixed" | "cars" | "reserveBalance">;

export type CompanyLine = { id: "fees" | "tolls" | "spare" | "no_car"; label: string; cents: number };
export const COMPANY_LINE_LABELS: Record<CompanyLine["id"], string> = {
  fees: "Stripe Fees",
  tolls: "Tolls And Tickets",
  spare: SPARE_GPS_TRACKERS,
  no_car: "Expenses Not Tied To A Car",
};

/**
 * Company costs so far, by type: the Company Costs row's Expenses cell. The lines add up to it. Zero lines
 * are left out. Stripe fees have their own Fees column (periodParts / buildEarningsStatement feesCents).
 */
export function companyLines(view: Pick<OwnerPnlView, "current" | "fixed">, tollsCents: number | null | undefined, scope: MetricsScope): CompanyLine[] {
  const noCar = view.current.vehicles.find((row) => row.id === "none")?.expenseCents ?? 0;
  const lines: CompanyLine[] = [
    { id: "tolls", label: COMPANY_LINE_LABELS.tolls, cents: scopeTollCents(scope, tollsCents) },
    { id: "no_car", label: COMPANY_LINE_LABELS.no_car, cents: noCar },
  ];
  return lines.filter((line) => line.cents !== 0);
}

/** True when every part the period figures need has loaded. */
export function statementKnown(view: Pick<OwnerPnlView, "current">): boolean {
  const c = view.current;
  return c.revenueCents !== null && c.refundsCents !== null && c.expenseCents !== null && c.feesCents !== null;
}

/** The period's own parts, from the P&L's period totals (never from the car rows). */
export function periodParts(view: StatementView, tollsCents: number | null | undefined, scoped: ScopedOutlook | null, scope: MetricsScope): MetricParts | null {
  if (!statementKnown(view)) return null;
  const c = view.current;
  const company = companyLines(view, tollsCents, scope);
  const companyCents = company.reduce((sum, line) => sum + line.cents, 0);
  const noCar = company.find((line) => line.id === "no_car")?.cents ?? 0;
  const fixedLine = view.fixed?.current ?? null;
  const fixedOn = !!fixedLine;
  const spareMonthlyCents = fixedOn && companyCostsOn(scope) ? Math.round((view.fixed?.spareMonthly ?? 0) * 100) : 0;
  const carsAhead = fixedOn ? view.cars.reduce((sum, car) => sum + remainingFixedCentsForCar(car, scope), 0) : 0;
  return {
    collectedCents: c.revenueCents ?? 0,
    refundsCents: c.refundsCents ?? 0,
    vehicleExpenseCents: (c.expenseCents ?? 0) - noCar,
    // Spare Trackers are a fixed bill, so they stay in Fixed Costs.
    fixedCents: reserveSetAside(fixedLine).expenseCents,
    companyCents,
    feesCents: c.feesCents ?? 0,
    upcomingCents: scoped?.upcomingCents ?? 0,
    overdueCents: scoped?.overdueCents ?? 0,
    remainingFixedCents: carsAhead + remainingFixedCents(spareMonthlyCents, scope),
    reimbursableCents: scoped?.reimbursableCents ?? 0,
  };
}

/**
 * The cars behind the Earnings cards (Dolmar, Dec 13 2026).
 *   actual    cars out on a rental on any day of the period through today (PnlCarRow.rentedInRange), archived cars included.
 *   upcoming  cars with Upcoming or Overdue rent in the period: the outlook's own rule (active rentals only, closed balances skipped).
 *   projected actual plus upcoming, each car once.
 * Null when the figure is not known: no car rows carry rentedInRange (actual), or the outlook has not arrived (upcoming, projected).
 */
export type CarCounts = { actual: number | null; upcoming: number | null; projected: number | null };
export function carCounts(cars: readonly Pick<PnlCarRow, "id" | "rentedInRange">[], scoped: ScopedOutlook | null): CarCounts {
  const known = cars.length === 0 || cars.some((car) => car.rentedInRange !== undefined);
  const rented = new Set(cars.filter((car) => car.rentedInRange === true).map((car) => car.id));
  const owing = scoped ? new Set([...scoped.byCar].filter(([id, v]) => id !== "" && (v.upcomingCents > 0 || v.overdueCents > 0)).map(([id]) => id)) : null;
  return {
    actual: known ? rented.size : null,
    upcoming: owing ? owing.size : null,
    projected: known && owing ? new Set([...rented, ...owing]).size : null,
  };
}

export type CarMetricsRow = { kind: "car"; car: PnlCarRow; parts: MetricParts; metrics: EarningsMetrics };
export type ArchivedMetricsRow = { kind: "archived"; cars: { id: string; label: string; plate: string | null; metrics: EarningsMetrics }[]; parts: MetricParts; metrics: EarningsMetrics };
export type CompanyMetricsRow = { kind: "company"; lines: CompanyLine[]; /** Spare Trackers for the days still ahead. Part of Projected Expenses only. */ aheadCents: number; parts: MetricParts; metrics: EarningsMetrics };

export type EarningsStatement = {
  /** The period's figures from the P&L's period totals: the headline, the cards and the selected month's overlay. Null until every part has loaded. */
  period: EarningsMetrics | null;
  /** Fleet cars, one row each. */
  cars: CarMetricsRow[];
  /** Cars no longer in the fleet that have history in the period, as one row. Null when there are none. */
  archived: ArchivedMetricsRow | null;
  /** Costs not split by car, as one row. Null when there are none (or a filter keeps them out). */
  company: CompanyMetricsRow | null;
  /** The sum of every row above. */
  totals: EarningsMetrics;
  /** All-time Reserve balance: the card's figure, and the sum of the rows' balances. Null when unknown. */
  reserve: { cardCents: number; rowsCents: number } | null;
  /** The cars behind Actual Net, Upcoming and Projected Net. */
  carCounts: CarCounts;
};

function carParts(car: PnlCarRow, scoped: ScopedOutlook | null, scope: MetricsScope, fixedOn: boolean): MetricParts {
  const fixedCents = car.fixedCents ?? 0;
  // Rows built without Fixed Costs carry no refund figure; the row's net still has it taken off.
  const feesCents = car.feesCents ?? 0;
  const refundsCents = car.refundsCents ?? car.revenueCents - car.expenseCents - fixedCents - feesCents - car.netCents;
  const owed = scoped?.byCar.get(car.id);
  return {
    collectedCents: car.revenueCents,
    refundsCents,
    vehicleExpenseCents: car.expenseCents,
    fixedCents,
    companyCents: 0,
    feesCents,
    upcomingCents: owed?.upcomingCents ?? 0,
    overdueCents: owed?.overdueCents ?? 0,
    remainingFixedCents: fixedOn ? remainingFixedCentsForCar(car, scope) : 0,
    reimbursableCents: 0,
  };
}

const hasActivity = (parts: MetricParts) => Object.values(parts).some((value) => value !== 0);

/**
 * Every Earnings figure for one scope, from the one P&L read, the toll and ticket figure and the
 * outlook. `period` is built from the P&L's period totals and `totals` from the rows, on purpose:
 * the two are separate sums of the same records, and the reconciliation tests assert they agree.
 */
export function buildEarningsStatement(input: { view: StatementView; tollsCents: number | null | undefined; outlook: Pick<EarningsOutlook, "entries"> | null | undefined; scope: MetricsScope }): EarningsStatement {
  const { view, scope } = input;
  const scoped = scopedOutlook(input.outlook, scope);
  const fixedOn = !!view.fixed?.current;
  const parts = periodParts(view, input.tollsCents, scoped, scope);

  const cars: CarMetricsRow[] = [];
  const gone: { car: PnlCarRow; parts: MetricParts }[] = [];
  for (const car of view.cars) {
    const p = carParts(car, scoped, scope, fixedOn);
    if (car.inFleet === false) { if (hasActivity(p)) gone.push({ car, parts: p }); }
    else if (isOnboardingVehicle(car.vehicleStatus) && !hasActivity(p)) { /* Onboarding cars stay off Overview until they are in service. */ }
    else cars.push({ kind: "car", car, parts: p, metrics: earningsMetrics(p) });
  }
  const archivedParts = gone.reduce((sum, row) => addParts(sum, row.parts), ZERO_PARTS);
  const archived: ArchivedMetricsRow | null = gone.length
    ? { kind: "archived", cars: gone.map((row) => ({ id: row.car.id, label: row.car.label, plate: row.car.plate ?? null, metrics: earningsMetrics(row.parts) })), parts: archivedParts, metrics: earningsMetrics(archivedParts) }
    : null;

  const lines = companyLines(view, input.tollsCents, scope);
  const spareMonthlyCents = fixedOn && companyCostsOn(scope) ? Math.round((view.fixed?.spareMonthly ?? 0) * 100) : 0;
  const aheadCents = remainingFixedCents(spareMonthlyCents, scope);
  // Amounts owed that name no car have no row of their own; they sit on the company row so Totals still hold them.
  const loose = scoped?.byCar.get("");
  const carFixed = cars.reduce((sum, row) => sum + row.parts.fixedCents, 0);
  const periodFixed = fixedOn ? reserveSetAside(view.fixed?.current).expenseCents : 0;
  // Stripe fees with no car: the period's fees less what the car rows (archived ones included) carry, so Totals hold every fee once.
  const carFees = [...cars.map((row) => row.parts.feesCents), ...gone.map((row) => row.parts.feesCents)].reduce((sum, cents) => sum + cents, 0);
  const companyParts: MetricParts = {
    ...ZERO_PARTS,
    feesCents: (view.current.feesCents ?? 0) - carFees,
    // Spare Trackers and an onboarding car's fleet share stay in Fixed, not Expenses.
    fixedCents: Math.max(0, periodFixed - carFixed),
    companyCents: lines.reduce((sum, line) => sum + line.cents, 0),
    upcomingCents: loose?.upcomingCents ?? 0,
    overdueCents: loose?.overdueCents ?? 0,
    remainingFixedCents: aheadCents,
    reimbursableCents: scoped?.reimbursableCents ?? 0,
  };
  const company: CompanyMetricsRow | null = hasActivity(companyParts) ? { kind: "company", lines, aheadCents, parts: companyParts, metrics: earningsMetrics(companyParts) } : null;

  const all = [...cars.map((row) => row.parts), ...(archived ? [archived.parts] : []), ...(company ? [company.parts] : [])];
  const card = view.reserveBalance?.known ? reserveFor(view.reserveBalance, scope.vehicleId || null) : null;
  return {
    period: parts ? earningsMetrics(parts) : null,
    cars,
    archived,
    company,
    totals: earningsMetrics(all.reduce((sum, p) => addParts(sum, p), ZERO_PARTS)),
    carCounts: carCounts(view.cars, scoped),
    reserve: card ? { cardCents: card.balanceCents, rowsCents: cars.reduce((sum, row) => sum + (row.car.reserveBalanceCents ?? 0), 0) } : null,
  };
}

/**
 * One chart month, for the hover overlay: the same formulas, fed from that month of the year read.
 * Null when the month did not load. `aheadCents` is the fixed costs for the month's days after
 * today (aheadForMonth over fleetMonthlyFixedCents: each car rounded on its own, like the rows).
 */
export function monthMetrics(input: {
  row: PnlExpenseMonth | null | undefined;
  tollsCents: number | null | undefined;
  upcomingCents: number;
  overdueCents: number;
  aheadCents: number;
  /** Toll and ticket bills renters still owe us, for this month (pass-through). */
  reimbursableCents?: number;
  scope: Pick<MetricsScope, "vehicleId" | "driverId" | "source" | "category">;
}): EarningsMetrics | null {
  const row = input.row;
  if (!row) {
    // A month with nothing read (later than today): only what is owed and the fixed costs ahead.
    return earningsMetrics({ ...ZERO_PARTS, upcomingCents: input.upcomingCents, overdueCents: input.overdueCents, remainingFixedCents: input.aheadCents, reimbursableCents: input.reimbursableCents ?? 0 });
  }
  if (row.revenueCents == null || row.refundsCents == null || row.operatingCents === null || row.feesCents === null) return null;
  return earningsMetrics({
    collectedCents: row.revenueCents,
    refundsCents: row.refundsCents,
    vehicleExpenseCents: row.operatingCents,
    fixedCents: row.fixedCents,
    companyCents: scopeTollCents(input.scope, input.tollsCents),
    feesCents: row.feesCents,
    upcomingCents: input.upcomingCents,
    overdueCents: input.overdueCents,
    remainingFixedCents: input.aheadCents,
    reimbursableCents: input.reimbursableCents ?? 0,
  });
}

/** The monthly fixed cost a read's fleet cars carry, cents, plus Spare Trackers when company costs are on. 0 when Fixed Costs are off for the read. */
export function fleetMonthlyFixedCents(view: Pick<OwnerPnlView, "fixed" | "cars">, scope: Pick<MetricsScope, "vehicleId" | "driverId" | "source" | "category">): number[] {
  if (!view.fixed?.current) return [];
  const cars = view.cars.map((car) => carMonthlyFixedCents(car)).filter((cents) => cents !== 0);
  const spare = companyCostsOn(scope) ? Math.round((view.fixed.spareMonthly ?? 0) * 100) : 0;
  return spare ? [...cars, spare] : cars;
}

/** Fixed costs still ahead in one month for a list of monthly amounts, each rounded on its own (the same rounding the rows use). */
export function aheadForMonth(monthlyCents: readonly number[], month: string, today: string): number {
  return monthlyCents.reduce((sum, cents) => sum + remainingFixedForMonth(cents, month, today), 0);
}

export type CategoryRow = { key: string; label: string; cents: number };

/**
 * By Category: every expense in the period, so the rows add up to the Expenses card. The recorded
 * categories first, then the fixed-cost lines, Stripe fees and tolls and tickets.
 */
export function categoryRows(view: Pick<OwnerPnlView, "current" | "fixed">, tollsCents: number | null | undefined, scope: MetricsScope): CategoryRow[] {
  const fixedLine = view.fixed?.current ?? null;
  const rows: CategoryRow[] = view.current.expenses.map((row) => ({ key: `cat:${row.label}`, label: row.label, cents: row.cents }));
  const extra: CategoryRow[] = [
    { key: "fixed:commercial", label: `${FLEET_INSURANCE} (Fixed)`, cents: fixedLine?.commercialCents ?? 0 },
    { key: "fixed:renter", label: `${RENTERS_INSURANCE} (Fixed)`, cents: fixedLine?.renterCents ?? 0 },
    { key: "fixed:gps", label: ALL_GPS_TRACKERS + " (Fixed)", cents: fixedLine?.gpsCents ?? 0 },
    { key: "company:fees", label: COMPANY_LINE_LABELS.fees, cents: view.current.feesCents ?? 0 },
    { key: "company:tolls", label: COMPANY_LINE_LABELS.tolls, cents: scopeTollCents(scope, tollsCents) },
  ];
  return [...rows, ...extra.filter((row) => row.cents !== 0)];
}

/**
 * Rows of one pill plus a row for whatever the rows do not hold, so the pill adds up to the card.
 * The extra row appears only when the difference is not $0.
 */
export function withRemainder<T>(rows: readonly T[], cents: (row: T) => number, targetCents: number | null, make: (cents: number) => T): T[] {
  if (targetCents === null) return [...rows];
  const gap = targetCents - rows.reduce((sum, row) => sum + cents(row), 0);
  return gap === 0 ? [...rows] : [...rows, make(gap)];
}

/** The figures for a set of rows added together (the Total row). */
export function sumParts(parts: readonly MetricParts[]): EarningsMetrics {
  return earningsMetrics(parts.reduce((sum, p) => addParts(sum, p), ZERO_PARTS));
}

/**
 * A scope read back from a P&L view, for a caller that has no page scope of its own. The period is
 * the view's own months; `end` (the period's last calendar day) says how far a period still
 * running reaches, and without it the period ends where the read does.
 */
export function scopeFromView(view: Pick<OwnerPnlView, "preset" | "from" | "through">, input: { today?: string | null | undefined; end?: string | null | undefined } = {}): MetricsScope {
  const today = input.today || view.through;
  const base = { today, vehicleId: "", driverId: "", source: "", category: "" };
  if (view.preset === "all_time") return { ...base, fromMonth: null, endMonth: `${today.slice(0, 4)}-12` };
  return { ...base, fromMonth: view.from.slice(0, 7), endMonth: (input.end || view.through).slice(0, 7) };
}


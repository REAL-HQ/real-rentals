import { isReservationRow, paymentCategory, paymentCategoryLabel } from "@/lib/payment-category";
import { withoutSupersededCharges } from "@/lib/superseded-charges";
import { snapshotWithDeals } from "@/lib/deal-resolver";
import { coveredRentIds, type LedgerPayment, type LedgerRental } from "@/lib/rental-ledger";
import { countsAsOwed, feesOnlyLeft, isOverdueRow, type SummaryPayment } from "@/lib/payments-summary";
import { movedDueByPayment } from "@/lib/deal-schedule";
import { isOneDayRentFee } from "@/lib/earnings-hub";
import { splitStripeFees, stripeFeeCostCents, type OwnerFeeRead, type OwnerFeeTxn } from "@/lib/owner-pnl-fees";
import { decimalSourceCents } from "@/lib/unified-finance-live-mapping";
import { buildReserveBalance, type ReserveBalance, type ReserveCarBalance, type ReserveCost } from "@/lib/reserve-balance";
import { excludeCoveredExpenses, fixedSegments, ledgerTollCents, makeFixedCalculator, netAfterReserve, netWithLedgerTolls, reserveSetAside, type FixedForWindow, type FixedLineCents, type FixedMonth, type FixedPnlBasis } from "@/lib/owner-pnl-fixed";
import { formatDateUs, projectedCarNet, type ProjectedCarNet } from "@/lib/fixed-costs";
import { vinLast6 } from "@/lib/vehicle-label";
import { periodBookingsByCar, periodRentersByCar, type PeriodBooking, type PeriodRenter } from "@/lib/by-vehicle-renter";
import { formatRentalDurationForVehicle } from "@/lib/rental-duration";
import { waiverWeeklyFor } from "@/lib/by-vehicle-waiver";
import { HOLDING_RENTAL_STATUSES } from "@/lib/first-to-pay";
import { rentedDaysAndRates } from "@/lib/fleet-performance";
import { bookingWeeklyRate } from "@/lib/booking-weekly-rate";
import type { WeeklyRateFact, WeeklyRateSlot } from "@/lib/fleet-performance";
import { validFinanceDate } from "@/lib/unified-finance";
import { capitalCentsFromExpenseGroups } from "@/lib/vehicle-purchase-expense";
import { isOnboardingVehicle } from "@/lib/overview-car-share";
import { renterOfCharge, renterOfPayment } from "@/lib/renter-lookup";
import { renterApplicationIds, renterTenureDays } from "@/lib/renter-tenure";
import { NOT_RENTED_STATUSES, RENTED_STATUSES, firstRentedDayInRange, type MonthSwap } from "@/lib/partial-month-goal";
import { periodSwapsByCar, type PeriodSwapMark } from "@/lib/earnings-swap-row";
import { passThroughByPayment, revenueCentsOfCollected } from "@/lib/pass-through";
import {
  OWNER_INCOME_SOURCES,
  buildOwnerPnlMonth,
  type OwnerExpenseEvent,
  categoryLabel,
  chargeRevenueCents,
  currentEtMonth,
  decideCharge,
  etYmd,
  monthWindow,
  paymentSource,
  paymentVehicleId,
  previousMonth,
  rentalVehicleOnDay,
  shiftFinanceDate,
  spanWindow,
  type OwnerCharge,
  type OwnerIncomeSource,
  type OwnerPaymentLink,
  type OwnerPnlChange,
  type OwnerPnlDirectory,
  type OwnerPnlMonth,
  type OwnerPnlWindow,
  type OwnerRentalLink,
  type OwnerRevenueLine,
  type VehicleSwapLink,
} from "@/lib/owner-pnl";
import { ALL_GPS_TRACKERS, FLEET_INSURANCE, RENTERS_INSURANCE } from "@/lib/insurance-labels";

/**
 * Richer Owner P&L over an Eastern Time range.
 * Income, refunds, expenses, and fees use the same rules as the monthly
 * report. Filters narrow that report. All-time headlines stay the whole
 * company. Stripe fees stay off each car. This module does not call Stripe
 * and does not write.
 */

/**
 * Reporting periods (Dolmar t873u / t874u). Eastern Time calendar days. Weeks
 * run Sunday to Saturday, the same week the money rules use. Each period has a
 * prior period of the same kind for the comparison column.
 */
export const PNL_PRESETS = [
  "today", "yesterday", "last_7", "this_week", "last_week",
  "this_month", "last_month", "last_30",
  "this_quarter", "last_quarter", "last_90",
  "ytd", "last_year", "all_time", "custom",
] as const;
export type PnlPreset = (typeof PNL_PRESETS)[number];

export type PnlFilter = {
  vehicleId?: string | null;
  driverId?: string | null;
  source?: OwnerIncomeSource | null;
  category?: string | null;
};

/** One booking on a car in the period, for its own By Vehicle row (lib/earnings-booking-rows.ts). */
export type PnlCarBooking = {
  rentalId: string;
  renter: PeriodRenter;
  /** Income this rental paid that counts on this car in the period. */
  revenueCents: number;
  /** Days this rental had the car in the period through today: the share for expenses, fixed costs and fees. */
  daysRented: number;
  /** Days this rental holds the car in the period, days still ahead included: the share of the period's goal. */
  bookedDays: number;
  weeklyRate: number | null;
  weeklyRateSource: "rental" | "listed" | null;
  weeklyRateCount: number;
  waiverWeekly: number | null;
  firstRentedDayInRange: string | null;
  /** The swap mark when this rental swapped off (or onto) the car in the period. */
  periodSwap: PeriodSwapMark | null;
  /** The booking that holds the car now or most recently: it carries what is still owed and still ahead. */
  current: boolean;
  /**
   * This booking's own rental-scoped fixed cost (its Renter Policy) charged to this car in the period, in cents.
   * Its By Vehicle row carries it; car-level fixed costs keep the days-rented share. Set when Fixed Costs are on.
   */
  renterPolicyCents?: number;
  /**
   * One-time expenses of this car that belong to this booking, by category, in cents: an expense tied to this
   * rental (rental_id), else one dated on a day this booking had the car. Its By Vehicle row carries them;
   * recurring expenses and anything no booking can claim keep the days-rented share.
   */
  ownExpenseParts?: { category: string; cents: number }[];
};

export type PnlCarRow = {
  id: string;
  label: string;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  plate?: string | null;
  vinLast6?: string | null;
  thumbnailPath?: string | null;
  revenueCents: number;
  expenseCents: number;
  /**
   * Stripe processing fees on this car's charges in the range (splitStripeFees): the Fees column.
   * Already taken off netCents. Null when fees did not load or a renter, source or category filter is on.
   */
  feesCents: number | null;
  netCents: number;
  allTimeRevenueCents: number;
  allTimeNetCents: number;
  /** Refunds in the range. Set when Fixed Costs are on. */
  refundsCents?: number;
  /** Fixed Costs charged to this car in the range. The reserve set-aside is not included. Set when Fixed Costs are on. */
  fixedCents?: number;
  /**
   * The parts of fixedCents for the range, each month in full: GPS + Commercial Insurance +
   * Renter Insurance = fixedCents. reserveCents is the set-aside for the same range, shown beside
   * them and never part of fixedCents. Set when Fixed Costs are on.
   */
  fixedParts?: { gpsCents: number; commercialCents: number; renterCents: number; reserveCents: number };
  /**
   * This car's configured monthly Fixed Costs, as Expenses > Fixed > Vehicles shows them. Display
   * only: the popover prints them beside the period share. Never used in a total.
   */
  fixedMonthly?: { gpsCents: number; commercialCents: number; renterCents: number };
  /** expenseCents by category for the range, largest first. The lines add up to expenseCents. */
  expenseParts?: { category: string; label: string; cents: number }[];
  /**
   * The weekly price for the range: the Performance rule (fleet-performance weeklyRateOf). The
   * rental rate weighted by rented days, else the car's listed rate. Dollars. Null when neither is set.
   */
  weeklyRate?: number | null;
  weeklyRateSource?: "rental" | "listed" | null;
  weeklyRateCount?: number;
  /** Dollars of Damage Waiver inside weeklyRate, from the period renter's signed agreement (by-vehicle-waiver.ts). Null when declined or unknown. */
  waiverWeekly?: number | null;
  daysRented: number;
  /** True when this car was out on a rental on at least one day of the range (never a reservation, a draft or a cancelled one). With a Renter filter, only that renter's rentals count. Earnings cards: the cars behind Actual Net. */
  rentedInRange?: boolean;
  daysIdle: number;
  utilizationPct: number | null;
  paybackPct: number | null;
  /** All-time Reserve balance for this car. Ignores the period. Set when Fixed Costs are on and all-time totals are known. */
  reserveBalanceCents?: number;
  reserve?: ReserveCarBalance;
  /**
   * Projected monthly net from today's rates: the Fixed Costs page's Projected Profit for this car.
   * Ignores the period and the filters. Set when Fixed Costs are on and the car is in the fleet;
   * null when the car has no rent or rate.
   */
  projectedNetCents?: number | null;
  projected?: ProjectedCarNet;
  /** The first day this car was ever out on a rental (started, not just reserved). Null when it never was. Scales Projected Net for a year or All Time. */
  firstRentalDate?: string | null;
  /**
   * The first day of the range this car was out on a rental, clamped to the range start, across
   * every rental of the car (partial-month-goal firstRentedDayInRange). Follows completed swaps,
   * so a car that received a renter mid-month starts on the swap day. Null when it never was.
   * Month view: a day after the 1st, or a mid-month vehicles.created_at, means the car started
   * mid-month.
   */
  firstRentedDayInRange?: string | null;
  /**
   * Who has the car today: the driver of its active rental, else of the rental holding it
   * (reserved, pending reservation, on hold). Null when nobody has it. Ignores the period and
   * the filters. applicationId opens the driver profile; null when the rental names none.
   */
  currentRenter?: { name: string; applicationId: string | null } | null;
  /**
   * Who had the car in the selected period: the current (or most recent) renter,
   * their tenure, and how many other renters had it in that period. Null when nobody did.
   */
  periodRenter?: PeriodRenter | null;
  /**
   * A completed swap in this period that this car was part of. Out: the renter returned the car.
   * In: the renter arrived. Null when the car was not in a swap in the range.
   */
  periodSwap?: PeriodSwapMark | null;
  /**
   * Two or more bookings had this car in the period (a renter who swapped off it, a new renter after
   * them). By Vehicle shows each as its own row; the car row stays whole for ROI, the chart and totals.
   * Absent when one booking or none had the car.
   */
  bookings?: PnlCarBooking[];
  /** Renter Insurance cents on this car by the rental whose policy it is. Set when Fixed Costs are on. */
  renterPolicyByRental?: Record<string, number>;
  /** vehicles.status today (maintenance, available, ...). Labels the line under the plate when nobody has the car. */
  vehicleStatus?: string | null;
  /** vehicles.created_at as an Eastern day. Overview prorates a mid-month addition from this day. */
  createdAt?: string | null;
  /**
   * True while the car is still in the fleet: vehicles.archived_at is empty and vehicles.status is
   * not sold, retired, totaled or archived (fixed-costs isInFleet). By Vehicle lists every such car,
   * even with nothing in the period, and hides the others. Set when Fixed Costs are on.
   */
  inFleet?: boolean;
};

export type PnlTrendPoint = {
  month: string;
  label: string;
  revenueCents: number | null;
  expenseCents: number | null;
  /** Fixed Costs for the month. Set when Fixed Costs are on. */
  fixedCents?: number;
  /** Stripe fees charged in this point's net. 0 when a filter keeps them out; null when they did not load. */
  feesCents?: number | null;
  netCents: number | null;
  /** Vehicle purchase and onboarding expenses in this point. Earnings Overview subtracts them; the raw P&L keeps them. */
  purchaseCents?: number;
};

/**
 * One calendar month of the selected period, clipped to the period. Operating
 * expenses, Fixed Costs (reserve excluded) and Stripe fees: the same three
 * parts the Expenses card adds, so the months add up to the card.
 */
export type PnlExpenseMonth = {
  /** YYYY-MM */
  month: string;
  operatingCents: number | null;
  fixedCents: number;
  feesCents: number | null;
  /** operating + fixed + fees. Null when a part did not load. */
  expensesCents: number | null;
  /** Counted income for the month's days in the period, before refunds. Null when revenue did not load. */
  revenueCents?: number | null;
  /** Refunds for the same days. Null when they did not load. */
  refundsCents?: number | null;
  /** Vehicle purchase expenses in this month. Earnings Overview subtracts them. */
  purchaseCents?: number;
};

/** One day or one business week (Sunday through Saturday, clipped to the period) of a single-month period. Built like a trend month. */
export type PnlBreakdownPoint = PnlTrendPoint & { from: string; through: string };

export type PnlFixedBlock = {
  since: string;
  /** Fixed Costs for this range, or null when a renter, source, or category filter is on. */
  current: FixedLineCents | null;
  previous: FixedLineCents | null;
  allTime: FixedLineCents;
  /** Recorded GPS expenses left out of Expenses because Fixed Costs already charge a tracker fee to every car. */
  excludedCents: number;
  excludedCount: number;
  /** Per car, per month from `since` to today. Company wide, ignores filters. */
  months: FixedMonth[];
  /** Spare Trackers monthly, fleet overhead. */
  spareMonthly: number;
  /** The fleet-wide monthly net goal per car in force, in dollars (the Owner's saved Goal, else the default). */
  netGoal?: number;
};

export type PnlUnattributed = {
  date: string;
  amountCents: number;
  source: string;
  reference: string;
};

export type PnlRenterRow = {
  id: string;
  name: string;
  revenueCents: number;
  /** All-time days with a car across swaps and returning rentals (renter-tenure.ts). Null when no rental ran. */
  rentalLengthDays?: number | null;
  /** The application id that opens the renter profile. Null for Refunds / No Renter rows. */
  applicationId?: string | null;
};

export type PnlReceivables = {
  openCents: number;
  overdueCents: number;
  unpaidCents: number;
  openCount: number;
  overdueCount: number;
  depositsHeldCents: number;
  depositCount: number;
};

export type OwnerPnlView = {
  preset: PnlPreset;
  from: string;
  through: string;
  compareFrom: string | null;
  compareThrough: string | null;
  feesInNet: boolean;
  current: OwnerPnlMonth;
  previous: OwnerPnlMonth | null;
  change: OwnerPnlChange | null;
  allTime: {
    revenueCents: number | null;
    expenseCents: number | null;
    feesCents: number | null;
    netCents: number | null;
    fixedCents?: number;
    purchaseCents?: number;
  };
  fixed?: PnlFixedBlock | null;
  /** Per-car running Reserve balance, all-time through today. Company wide: ignores every filter. Set when Fixed Costs are on. */
  reserveBalance?: ReserveBalance | null;
  cars: PnlCarRow[];
  trend: PnlTrendPoint[];
  trendCapped: boolean;
  /** Expenses by month for the selected period. Empty when the period is longer than the trend cap. */
  expenseMonths?: PnlExpenseMonth[];
  /** The period by day and by week, when it lies inside one calendar month. Null for a longer period. */
  breakdown?: { days: PnlBreakdownPoint[]; weeks: PnlBreakdownPoint[] } | null;
  /**
   * The Earnings weekly chart (Dec 16 2026): each Sunday-through-Saturday week of a period that starts on a
   * Sunday and runs 8 to 92 days, clipped to the period, built exactly like a breakdown week. Null otherwise.
   */
  chartWeeks?: PnlBreakdownPoint[] | null;
  receivables: PnlReceivables;
  unattributed: PnlUnattributed[];
  renters: PnlRenterRow[];
  options: {
    cars: { id: string; label: string }[];
    renters: { id: string; name: string }[];
    sources: { source: OwnerIncomeSource; label: string }[];
    categories: { category: string; label: string }[];
  };
  companyFeesCents: number | null;
  priorCompanyFeesCents: number | null;
  notes: string[];
  /** Accounting > Revenue only (collectLines). Never sent by getOwnerPnlView. */
  revenueLines?: PnlRevenueRow[];
  /**
   * Calendar years that have a recorded payment, an expense, a service record, a renter
   * reimbursement or Fixed Costs activity, oldest first. Company wide: ignores the period and the
   * filters. The Year list offers only these.
   */
  activityYears?: number[];
};

/** One Accounting > Revenue row. Counted rows sum to current.revenueCents. */
export type PnlRevenueRow = {
  id: string;
  kind: "charge" | "payment";
  date: string;
  amountCents: number;
  /** Stripe processing fee on this charge, from its balance transaction. 0 for recorded income. Null when Stripe did not say. */
  feesCents: number | null;
  netCents: number | null;
  source: OwnerIncomeSource;
  sourceLabel: string;
  vehicleId: string | null;
  /** Year make model plate, for search and CSV. */
  vehicleLabel: string | null;
  driverId: string | null;
  renterName: string | null;
  category: string;
  categoryLabel: string;
  reference: string;
  status: OwnerRevenueLine["status"];
  statusLabel: string;
  refundedCents: number;
};

export const REVENUE_STATUS_LABEL: Record<OwnerRevenueLine["status"], string> = {
  counted: "Counted",
  unattributed: "No Vehicle",
  deposit: "Held Funds",
  unmatched: "Unmatched",
};

const ALL_TIME_FROM = "2019-01-01";
const TREND_CAP = 36;
const RENTED = RENTED_STATUSES;
const NOT_RENTED = NOT_RENTED_STATUSES;
const DEPOSIT_RELEASED = new Set(["refunded", "returned", "released", "forfeited"]);

/**
 * The Stripe list window for a resolved range. The selected period, plus the
 * prior period when a comparison is shown. All Time has no prior period, so
 * that preset is the only one that lists every charge since 2019.
 */
export function stripeReadWindow(range: { current: OwnerPnlWindow; previous: OwnerPnlWindow | null }): { gte: number; lt: number } {
  const gte = range.previous && range.previous.gte < range.current.gte ? range.previous.gte : range.current.gte;
  const lt = range.previous && range.previous.lt > range.current.lt ? range.previous.lt : range.current.lt;
  return { gte, lt };
}

export function resolvePnlRange(input: {
  preset: PnlPreset;
  now: Date;
  from?: string | null;
  through?: string | null;
}): { current: OwnerPnlWindow; previous: OwnerPnlWindow | null; allTime: OwnerPnlWindow; trendFrom: string; trendThrough: string } | null {
  const today = etYmd(input.now);
  if (!today) return null;
  const allTime = spanWindow(ALL_TIME_FROM, today, "all-time");
  if (!allTime) return null;
  const month = currentEtMonth(input.now);
  if (!month) return null;

  let current: OwnerPnlWindow | null = null;
  let previous: OwnerPnlWindow | null = null;
  if (input.preset === "this_month") {
    current = monthWindow(month);
    const prior = previousMonth(month);
    previous = prior ? monthWindow(prior) : null;
  } else if (input.preset === "last_month") {
    const prior = previousMonth(month);
    const before = prior ? previousMonth(prior) : null;
    current = prior ? monthWindow(prior) : null;
    previous = before ? monthWindow(before) : null;
  } else if (input.preset === "last_30") {
    const from = shiftFinanceDate(today, -29);
    current = from ? spanWindow(from, today, "last-30") : null;
    if (current && from) {
      const priorThrough = shiftFinanceDate(from, -1);
      const priorFrom = priorThrough ? shiftFinanceDate(priorThrough, -29) : null;
      previous = priorFrom && priorThrough ? spanWindow(priorFrom, priorThrough, "prior-30") : null;
    }
  } else if (input.preset === "today" || input.preset === "yesterday") {
    const day = input.preset === "today" ? today : shiftFinanceDate(today, -1);
    const prior = day ? shiftFinanceDate(day, -1) : null;
    current = day ? spanWindow(day, day, input.preset) : null;
    previous = prior ? spanWindow(prior, prior, `prior-${input.preset}`) : null;
  } else if (input.preset === "last_7" || input.preset === "last_90") {
    const days = input.preset === "last_7" ? 7 : 90;
    const from = shiftFinanceDate(today, -(days - 1));
    current = from ? spanWindow(from, today, input.preset) : null;
    if (current && from) {
      const priorThrough = shiftFinanceDate(from, -1);
      const priorFrom = priorThrough ? shiftFinanceDate(priorThrough, -(days - 1)) : null;
      previous = priorFrom && priorThrough ? spanWindow(priorFrom, priorThrough, `prior-${input.preset}`) : null;
    }
  } else if (input.preset === "this_week" || input.preset === "last_week") {
    const sunday = shiftFinanceDate(today, -weekday(today));
    const start = sunday && input.preset === "last_week" ? shiftFinanceDate(sunday, -7) : sunday;
    const end = start ? shiftFinanceDate(start, 6) : null;
    const priorStart = start ? shiftFinanceDate(start, -7) : null;
    const priorEnd = priorStart ? shiftFinanceDate(priorStart, 6) : null;
    current = start && end ? spanWindow(start, end, input.preset) : null;
    previous = priorStart && priorEnd ? spanWindow(priorStart, priorEnd, `prior-${input.preset}`) : null;
  } else if (input.preset === "this_quarter" || input.preset === "last_quarter") {
    const year = Number(today.slice(0, 4));
    const quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
    const pick = input.preset === "this_quarter" ? 0 : -1;
    current = quarterWindow(year, quarter + pick, input.preset);
    previous = quarterWindow(year, quarter + pick - 1, `prior-${input.preset}`);
  } else if (input.preset === "last_year") {
    const year = Number(today.slice(0, 4)) - 1;
    current = spanWindow(`${year}-01-01`, `${year}-12-31`, "last-year");
    previous = spanWindow(`${year - 1}-01-01`, `${year - 1}-12-31`, "prior-last-year");
  } else if (input.preset === "ytd") {
    const from = `${today.slice(0, 4)}-01-01`;
    current = spanWindow(from, today, "ytd");
    const priorFrom = sameDayLastYear(from);
    const priorThrough = sameDayLastYear(today);
    previous = priorFrom && priorThrough ? spanWindow(priorFrom, priorThrough, "prior-ytd") : null;
  } else if (input.preset === "all_time") {
    current = allTime;
    previous = null;
  } else {
    const from = input.from ?? "";
    const through = input.through ?? "";
    if (!validFinanceDate(from) || !validFinanceDate(through) || from > through || through > today) return null;
    current = spanWindow(from, through, "custom");
    if (current) {
      const length = dayCount(from, through);
      const priorThrough = shiftFinanceDate(from, -1);
      const priorFrom = priorThrough ? shiftFinanceDate(priorThrough, -(length - 1)) : null;
      previous = priorFrom && priorThrough ? spanWindow(priorFrom, priorThrough, "prior-custom") : null;
    }
  }
  if (!current) return null;
  const trend = trendSpan(input.preset, current, today);
  return { current, previous, allTime, trendFrom: trend.from, trendThrough: trend.through };
}

export function buildOwnerPnlView(input: {
  directory: OwnerPnlDirectory;
  charges: OwnerCharge[];
  feeTxns: OwnerFeeTxn[] | null;
  range: { preset: PnlPreset; current: OwnerPnlWindow; previous: OwnerPnlWindow | null; allTime: OwnerPnlWindow; trendFrom: string; trendThrough: string };
  filter: PnlFilter;
  today: string;
  revenueKnown: boolean;
  allTimeRevenueKnown: boolean;
  /** True when `charges` holds every charge since Fixed Costs began, even if all-time revenue is not known. Defaults to allTimeRevenueKnown. */
  reserveRevenueKnown?: boolean;
  chargesCover?: { gte: number; lt: number } | null;
  /** Fixed Costs to charge. Omit to leave the P&L as it was. */
  fixed?: FixedPnlBasis | null;
  /** Fill view.revenueLines for Accounting > Revenue. */
  collectLines?: boolean;
  /**
   * Fee balance transactions were listed for this window. Omit it and every
   * txn in feeTxns is treated as a complete list, which is what the monthly
   * report and the older tests pass. When it is set, a window that starts
   * outside it is unknown ({ ok: false }) instead of a partial sum.
   */
  feesCover?: { gte: number; lt: number } | null;
}): OwnerPnlView | null {
  const fixedBasis = input.fixed ?? null;
  const coveredExpenses = fixedBasis ? excludeCoveredExpenses(input.directory.expenses, fixedBasis) : null;
  const directory = coveredExpenses ? { ...input.directory, expenses: coveredExpenses.kept } : input.directory;
  const filter = {
    vehicleId: input.filter.vehicleId || null,
    driverId: input.filter.driverId || null,
    source: input.filter.source || null,
    category: input.filter.category || null,
  };
  const feesInNet = !filter.vehicleId && !filter.driverId && !filter.category && (!filter.source || filter.source === "stripe");
  // Stripe fees follow the car whose charge they came from (Dolmar t1426u), so a Vehicle filter keeps that car's own fees in its net.
  const carFeesOn = feesInNet || (!!filter.vehicleId && !filter.driverId && !filter.category && (!filter.source || filter.source === "stripe"));
  const narrowed = narrowDirectory(directory, filter);
  const charges = chargesFor(input.charges, directory, filter);
  const sources = filter.source ? [filter.source] : null;
  const categories = filter.category ? [filter.category] : null;
  const feesCovered = (window: OwnerPnlWindow) => !input.feesCover || (window.gte >= input.feesCover.gte && window.gte < input.feesCover.lt);
  // The car each Stripe charge paid for, by charge id: the same decision Revenue uses, so a car's fees follow its income.
  let chargeCars: Map<string, string> | null = null;
  const vehicleOfSource = (source: string): string | null => {
    if (!chargeCars) {
      chargeCars = new Map();
      for (const charge of input.charges) {
        if (!charge.succeeded) continue;
        const decision = decideCharge(charge, directory.payments, directory.rentals, directory.swaps ?? []);
        if (decision.kind === "vehicle") chargeCars.set(charge.id, decision.vehicleId);
      }
    }
    return chargeCars.get(source) ?? null;
  };
  const feeSplit = (window: OwnerPnlWindow) => (!input.feeTxns || !feesCovered(window) ? { ok: false as const } : splitStripeFees(input.feeTxns, window, vehicleOfSource));
  const feeFor = (window: OwnerPnlWindow): OwnerFeeRead => {
    if (!carFeesOn) return { ok: true, feesCents: 0 };
    if (!input.feeTxns || !feesCovered(window)) return { ok: false };
    if (!filter.vehicleId) return stripeFeeCostCents(input.feeTxns, window);
    const split = feeSplit(window);
    return split.ok ? { ok: true, feesCents: split.byVehicle.get(filter.vehicleId) ?? 0 } : { ok: false };
  };
  const covered = (window: OwnerPnlWindow) => !input.chargesCover || (window.gte >= input.chargesCover.gte && window.gte < input.chargesCover.lt);
  const lines: OwnerRevenueLine[] = [];
  // By Vehicle > Expenses breakdown: the same expense events the car totals are added from.
  const partsByCar = new Map<string, Map<string, number>>();
  const eventsByCar = new Map<string, OwnerExpenseEvent[]>();
  const currentRaw = buildOwnerPnlMonth({
    onExpense: (event) => {
      const slot = partsByCar.get(event.vehicleId) ?? new Map<string, number>();
      slot.set(event.category, (slot.get(event.category) ?? 0) + event.cents);
      partsByCar.set(event.vehicleId, slot);
      const list = eventsByCar.get(event.vehicleId) ?? [];
      list.push(event);
      eventsByCar.set(event.vehicleId, list);
    },
    ...narrowed,
    month: input.range.current.month,
    window: input.range.current,
    charges,
    fees: feeFor(input.range.current),
    sources,
    categories,
    revenueKnown: input.revenueKnown && covered(input.range.current),
    ...(input.collectLines ? { onLine: (line: OwnerRevenueLine) => { lines.push(line); } } : {}),
  });
  if (!currentRaw) return null;
  const previousRaw = input.range.previous
    ? buildOwnerPnlMonth({
      ...narrowed,
      month: input.range.previous.month,
      window: input.range.previous,
      charges,
      fees: feeFor(input.range.previous),
      sources,
      categories,
      revenueKnown: input.revenueKnown && covered(input.range.previous),
    })
    : null;
  const serviceCosts: ReserveCost[] = [];
  const allTimeMonth = buildOwnerPnlMonth({
    ...directory,
    month: input.range.allTime.month,
    window: input.range.allTime,
    charges: input.charges,
    fees: input.feeTxns && feesCovered(input.range.allTime) ? stripeFeeCostCents(input.feeTxns, input.range.allTime) : { ok: false },
    revenueKnown: input.allTimeRevenueKnown,
    onExpense: (event) => { serviceCosts.push(event); },
  });
  if (!allTimeMonth) return null;

  // Fixed Costs: each month in full from its 1st, only from the start date, same math as the Fixed Costs page.
  const fixedOn = !!fixedBasis && !filter.driverId && !filter.source && !filter.category;
  const fixedCalc = fixedBasis ? makeFixedCalculator({ basis: fixedBasis, directory, charges: input.charges, today: input.today }) : null;
  const fxCurrent: FixedForWindow | null = fixedCalc && fixedOn ? fixedCalc(input.range.current, input.revenueKnown && covered(input.range.current), filter.vehicleId) : null;
  const fxPrevious: FixedForWindow | null = fixedCalc && fixedOn && input.range.previous ? fixedCalc(input.range.previous, input.revenueKnown && covered(input.range.previous), filter.vehicleId) : null;
  const fxAll: FixedForWindow | null = fixedCalc ? fixedCalc(input.range.allTime, input.allTimeRevenueKnown, null) : null;
  const reserveKnown = input.reserveRevenueKnown ?? input.allTimeRevenueKnown;
  // Reserve balance: the same per-car set-aside, month by month, less each car's expenses and reimbursements in date order.
  const reserveBalance: ReserveBalance | null = fixedCalc && fixedBasis
    ? buildReserveBalance({
      since: fixedBasis.since,
      through: input.today,
      known: reserveKnown && allTimeMonth.expensesComplete,
      segments: fixedSegments(fixedBasis.since, input.today, fixedBasis.since).map((seg) => {
        const part = fixedCalc({ from: seg.from, through: seg.through }, reserveKnown, null);
        return { from: seg.from, through: seg.through, reserveByCar: Object.fromEntries(Object.entries(part.byCar).map(([id, line]) => [id, line.reserveCents])) };
      }),
      costs: serviceCosts,
    })
    : null;
  const withFixed = (month: OwnerPnlMonth, fx: FixedForWindow | null): OwnerPnlMonth => (
    fx && month.netCents !== null ? { ...month, netCents: month.netCents - reserveSetAside(fx.line).expenseCents } : month
  );
  const current = withFixed(currentRaw, fxCurrent);
  const previous = previousRaw ? withFixed(previousRaw, fxPrevious) : null;
  const companyFeeRead = (window: OwnerPnlWindow): OwnerFeeRead => filter.source && filter.source !== "stripe"
    ? { ok: true, feesCents: 0 }
    : (input.feeTxns && feesCovered(window) ? stripeFeeCostCents(input.feeTxns, window) : { ok: false });
  const companyFees = companyFeeRead(input.range.current);
  const priorCompanyFees = input.range.previous ? companyFeeRead(input.range.previous) : null;

  const lifetime = new Map(allTimeMonth.vehicles.map((row) => [row.id, row]));
  const rangeRows = new Map(current.vehicles.map((row) => [row.id, row]));
  // Every car still in the fleet is listed, even with nothing in the period (Dolmar, Dec 8 2026). The
  // Fixed Costs basis holds exactly those cars. A renter, source or category filter narrows the list
  // to cars with matching activity, as before.
  const fleetIds = fixedBasis ? new Set(fixedBasis.cars.map((car) => car.vehicleId)) : null;
  const listFleet = !!fleetIds && !filter.driverId && !filter.source && !filter.category;
  const ids = new Set<string>([...rangeRows.keys(), ...lifetime.keys(), ...(listFleet && fleetIds ? fleetIds : [])]);
  const purchases = new Map((directory.purchases ?? []).map((row) => [row.vehicleId, row.priceCents]));
  const directoryVehicles = new Map((directory.vehicles ?? []).map((vehicle) => [vehicle.id, vehicle]));
  const spanDays = dayCount(input.range.current.from, input.range.current.through);
  // Projected Net / Mo: one row per fleet car, straight from the Fixed Costs basis this read already loaded.
  const projectedByCar = new Map((fixedBasis?.cars ?? []).map((car) => [car.vehicleId, projectedCarNet(car)]));
  // The listed rate the shared Weekly Rate rule reads for a car a renter swapped off: the Fixed Costs
  // basis when loaded, else vehicles.weekly_rate. Car rows and booking rows use this one map.
  const rateRuleListed: Record<string, unknown> = {
    ...Object.fromEntries((directory.vehicles ?? []).filter((vehicle) => vehicle.weeklyRate != null).map((vehicle) => [vehicle.id, vehicle.weeklyRate])),
    ...Object.fromEntries((fixedBasis?.cars ?? []).filter((car) => car.listedWeeklyRate != null).map((car) => [car.vehicleId, car.listedWeeklyRate])),
  };
  const monthSwaps: MonthSwap[] = (directory.swaps ?? []).map((swap): MonthSwap => ({
    rentalId: swap.rentalId,
    fromVehicleId: swap.fromVehicleId,
    toVehicleId: swap.toVehicleId,
    completedAt: swap.completedAt,
  }));
  const { rates: rentalRates } = rentedDaysAndRates(
    directory.rentals.map((r) => ({ id: r.id, vehicle_id: r.vehicleId, status: r.status, start_date: r.startDate, end_date: r.endDate, weekly_rate: r.weeklyRate })),
    { from: input.range.current.from, through: input.range.current.through },
    input.today,
    directory.swaps ?? [],
    rateRuleListed,
  );
  const listedRates = new Map((fixedBasis?.cars ?? []).map((car) => [car.vehicleId, car.listedWeeklyRate]));
  const fixedCarsById = new Map((fixedBasis?.cars ?? []).map((car) => [car.vehicleId, car]));
  const currentRenters = currentRenterByCar(directory);
  const periodRenters = periodRentersByCar(directory, input.range.current.from, input.range.current.through, input.today);
  const periodSwaps = periodSwapsByCar(directory, input.range.current.from, input.range.current.through);
  const periodBookings = periodBookingsByCar(directory, input.range.current.from, input.range.current.through, input.today);
  const listedRateOf = rateRuleListed;
  // Each booking's days on each car, for placing a one-time expense on the booking that had the car that day.
  const heldSpans = new Map<string, Map<string, { from: string; through: string }[]>>();
  const bookingsFor = (id: string, incomeByRental: Record<string, number> | undefined): PnlCarBooking[] | undefined => {
    const found: PeriodBooking[] = [...(periodBookings.get(id) ?? [])];
    // Money a rental paid on this car with no day on it in the period (a reservation fee, say) is still its booking.
    for (const [rentalId, cents] of Object.entries(incomeByRental ?? {})) {
      if (!rentalId || !cents || found.some((row) => row.rentalId === rentalId)) continue;
      const rental = rentalsById.get(rentalId);
      const name = rental ? (peopleNames.get(rental.driverId ?? "") || peopleNames.get(rental.applicationId ?? "") || "") : "";
      if (!rental || !name) continue;
      const start = String(rental.startDate ?? "").slice(0, 10) || input.range.current.from;
      found.push({ rentalId, name, applicationId: rental.applicationId ?? null, from: start, through: start, bookedThrough: start, active: false, tenure: formatRentalDurationForVehicle(rental, id, directory.swaps ?? [], input.today) });
    }
    if (found.length < 2) return undefined;
    heldSpans.set(id, new Map(found.map((booking) => [booking.rentalId, [{ from: booking.from, through: booking.through }]])));
    const clipFrom = input.range.current.from;
    const clipThrough = input.range.current.through;
    const rows = found.map((booking) => {
      const rental = rentalsById.get(booking.rentalId);
      const { days, rates } = rental
        ? rentedDaysAndRates(
          [{ id: rental.id, vehicle_id: rental.vehicleId, status: rental.status, start_date: rental.startDate, end_date: rental.endDate, weekly_rate: rental.weeklyRate }],
          { from: clipFrom, through: clipThrough },
          input.today,
          directory.swaps ?? [],
          listedRateOf,
        )
        : { days: new Map<string, Set<string>>(), rates: new Map() };
      const dayList = [...(days.get(id) ?? [])].sort();
      const rate = bookingWeeklyRate(rates.get(id), rental ?? null, undefined);
      const bookedFrom = booking.from > clipFrom ? booking.from : clipFrom;
      const bookedTo = booking.bookedThrough < clipThrough ? booking.bookedThrough : clipThrough;
      const swap = periodSwaps.get(id);
      return {
        rentalId: booking.rentalId,
        renter: { name: booking.name, applicationId: booking.applicationId, rentalId: booking.rentalId, tenure: booking.tenure, previousCount: 0, previousNames: [] },
        revenueCents: incomeByRental?.[booking.rentalId] ?? 0,
        daysRented: dayList.length,
        bookedDays: bookedTo >= bookedFrom ? dayCount(bookedFrom, bookedTo) : 0,
        weeklyRate: rate.weeklyRate,
        weeklyRateSource: rate.weeklyRateSource,
        weeklyRateCount: rate.weeklyRateCount,
        waiverWeekly: rate.fromRental ? waiverWeeklyFor(directory.waivers, rental ?? null) : null,
        // The same rule as a car row, keyed to this booking alone, so a booking that starts later in the
        // period still has its start day (the Projected Net "Starts" line).
        firstRentedDayInRange: (rental
          ? firstRentedDayInRange([rental], id, clipFrom, clipThrough, monthSwaps)
          : null) ?? dayList[0] ?? (booking.from >= clipFrom && booking.from <= clipThrough ? booking.from : null),
        periodSwap: swap && swap.rentalId === booking.rentalId ? swap : null,
        current: false,
        active: booking.active,
        from: booking.from,
        bookedThrough: booking.bookedThrough,
      };
    });
    const current = rows.filter((row) => row.active).sort((a, b) => b.from.localeCompare(a.from))[0]
      ?? rows.slice().sort((a, b) => b.bookedThrough.localeCompare(a.bookedThrough) || b.from.localeCompare(a.from))[0]!;
    current.current = true;
    return rows.map(({ active: _active, from: _from, bookedThrough: _through, ...row }) => row);
  };
  /**
   * One-time car expenses on each booking of a split car (Dolmar, Dec 30 2026: a tow from a previous renter's
   * time must not land on the new renter). An expense tied to a rental goes to that rental's booking on this car.
   * Otherwise it goes to the booking that had the car on its day. Recurring expenses, and expenses no booking
   * on this car can claim, stay out and keep the days-rented share.
   */
  const ownExpensesFor = (id: string, bookings: readonly PnlCarBooking[]): Record<string, { category: string; cents: number }[]> | null => {
    const spans = heldSpans.get(id);
    if (!spans || bookings.length < 2) return null;
    const ids = new Set(bookings.map((b) => b.rentalId));
    const out: Record<string, { category: string; cents: number }[]> = {};
    for (const event of eventsByCar.get(id) ?? []) {
      if (event.recurring || !event.cents) continue;
      let owner: string | null = null;
      if (event.rentalId && ids.has(event.rentalId)) owner = event.rentalId;
      else {
        const holders = [...ids].filter((rentalId) => (spans.get(rentalId) ?? []).some((span) => span.from <= event.date && event.date <= span.through));
        if (holders.length === 1) owner = holders[0]!;
      }
      if (!owner) continue;
      const list = out[owner] ?? [];
      const part = list.find((row) => row.category === event.category);
      if (part) part.cents += event.cents;
      else list.push({ category: event.category, cents: event.cents });
      out[owner] = list;
    }
    return out;
  };
  const firstRentals = firstRentalByCar(directory.rentals, input.today);
  const currentFees = carFeesOn ? feeSplit(input.range.current) : null;
  // All-time Stripe fees per car, so All Time's Actual Net and Payback % take off the same fees (whole company, like the other all-time figures).
  const allTimeFees = input.allTimeRevenueKnown ? feeSplit(input.range.allTime) : { ok: false as const };
  const rentalsById = new Map(directory.rentals.map((rental) => [rental.id, rental]));
  const rentalOf = (rentalId: string | null | undefined) => (rentalId ? rentalsById.get(rentalId) ?? null : null);
  const peopleNames = new Map((directory.people ?? []).map((person) => [person.driverId, person.name.trim()]));
  const cars: PnlCarRow[] = [...ids].filter((id) => id && id !== "none").flatMap((id) => {
    if (filter.vehicleId && id !== filter.vehicleId) return [];
    const rangeRow = rangeRows.get(id);
    const life = lifetime.get(id);
    const vehicle = directoryVehicles.get(id);
    const rented = daysRented(directory.rentals, id, input.range.current.from, input.range.current.through, directory.swaps ?? []);
    const revenue = rangeRow?.incomeCents ?? 0;
    const expense = rangeRow?.expenseCents ?? 0;
    const refund = rangeRow?.refundsCents ?? 0;
    const fixedLine = fxCurrent?.byCar[id];
    const fixedCar = reserveSetAside(fixedLine).expenseCents;
    const fees = currentFees?.ok ? currentFees.byVehicle.get(id) ?? 0 : null;
    const net = revenue - refund - expense - fixedCar - (fees ?? 0);
    const expenseParts = [...(partsByCar.get(id) ?? new Map<string, number>()).entries()]
      .filter(([, cents]) => cents !== 0)
      .map(([category, cents]) => ({ category, label: categoryLabel(category), cents }))
      .sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));
    const allRevenue = life?.incomeCents ?? 0;
    const allNet = (life?.netCents ?? 0) - reserveSetAside(fxAll?.byCar[id]).expenseCents - (allTimeFees.ok ? allTimeFees.byVehicle.get(id) ?? 0 : 0);
    if (!rangeRow && !life && rented === 0 && !(listFleet && fleetIds?.has(id))) return [];
    const price = purchases.get(id) ?? null;
    const plate = vehicle?.licensePlate?.trim() ? vehicle.licensePlate.trim().toUpperCase() : null;
    return [{
      id,
      label: rangeRow?.label || life?.label || (vehicle ? carLabel(vehicle) : "Vehicle"),
      year: vehicle?.year ?? null,
      make: vehicle?.make ?? null,
      model: vehicle?.model ?? null,
      plate,
      vinLast6: vinLast6(vehicle?.vin) || null,
      revenueCents: revenue,
      expenseCents: expense,
      feesCents: fees,
      netCents: net,
      allTimeRevenueCents: allRevenue,
      allTimeNetCents: allNet,
      ...(fixedBasis ? {
        refundsCents: refund,
        fixedCents: fixedCar,
        fixedParts: { gpsCents: fixedLine?.gpsCents ?? 0, commercialCents: fixedLine?.commercialCents ?? 0, renterCents: fixedLine?.renterCents ?? 0, reserveCents: fixedLine?.reserveCents ?? 0 },
        ...(fxCurrent?.byCarRental?.[id] ? { renterPolicyByRental: fxCurrent.byCarRental[id] } : {}),
        ...(fixedCarsById.get(id) ? { fixedMonthly: fixedMonthlyCents(fixedCarsById.get(id)!) } : {}),
      } : {}),
      expenseParts,
      currentRenter: currentRenters.get(id) ?? null,
      periodRenter: periodRenters.get(id) ?? null,
      periodSwap: periodSwaps.get(id) ?? null,
      ...(() => {
        const bookings = bookingsFor(id, rangeRow?.incomeByRental);
        if (!bookings) return {};
        const mine = fxCurrent?.byCarRental?.[id];
        const withPolicy = mine ? bookings.map((b) => ({ ...b, renterPolicyCents: mine[b.rentalId] ?? 0 })) : bookings;
        const own = ownExpensesFor(id, withPolicy);
        return { bookings: own ? withPolicy.map((b) => ({ ...b, ownExpenseParts: own[b.rentalId] ?? [] })) : withPolicy };
      })(),
      vehicleStatus: vehicle?.status ?? null,
      createdAt: vehicle?.createdAt ?? null,
      ...(fleetIds ? { inFleet: fleetIds.has(id) } : {}),
      firstRentalDate: firstRentals.get(id) ?? null,
      firstRentedDayInRange: firstRentedDayInRange(
        directory.rentals,
        id,
        input.range.current.from,
        input.range.current.through,
        monthSwaps,
      ),
      ...(() => { const { fromRental: _fromRental, ...rate } = bookingWeeklyRate(rentalRates.get(id), rentalOf(periodRenters.get(id)?.rentalId), listedRates.get(id)); return rate; })(),
      // Only a rental rate holds a waiver; a listed rate is the car's base price.
      waiverWeekly: bookingWeeklyRate(rentalRates.get(id), rentalOf(periodRenters.get(id)?.rentalId), listedRates.get(id)).fromRental ? waiverWeeklyFor(directory.waivers, rentalOf(periodRenters.get(id)?.rentalId)) : null,
      ...(reserveBalance?.known ? { reserveBalanceCents: reserveBalance.byCar[id]?.balanceCents ?? 0, reserve: reserveBalance.byCar[id] ?? { setAsideCents: 0, spentCents: 0, paidFromRevenueCents: 0, balanceCents: 0 } } : {}),
      ...(projectedByCar.has(id) && !isOnboardingVehicle(vehicle?.status) ? { projectedNetCents: projectedByCar.get(id)!.netCents, projected: projectedByCar.get(id)! } : {}),
      daysRented: rented,
      rentedInRange: rentedInRange(directory.rentals, id, input.range.current.from, input.range.current.through, filter.driverId, directory.swaps ?? []),
      daysIdle: Math.max(0, spanDays - rented),
      utilizationPct: spanDays > 0 ? Math.round((rented / spanDays) * 1000) / 10 : null,
      paybackPct: price && price > 0 ? Math.round((allNet / price) * 1000) / 10 : null,
    }];
  }).sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));

  const trendMonths = monthsFrom(input.range.trendFrom, input.range.trendThrough).slice(-TREND_CAP);
  const trend = trendMonths.map((month) => {
    const window = monthWindow(month);
    const built = window
      ? buildOwnerPnlMonth({
        ...narrowed,
        month,
        window,
        charges,
        fees: feeFor(window),
        sources,
        categories,
        revenueKnown: input.revenueKnown && covered(window),
      })
      : null;
    const fx = fixedCalc && fixedOn && window ? fixedCalc(window, input.revenueKnown && covered(window), filter.vehicleId) : null;
    const fixedExpense = reserveSetAside(fx?.line).expenseCents;
    return {
      month,
      label: monthLabel(month),
      revenueCents: built?.revenueCents ?? null,
      expenseCents: built?.expenseCents ?? null,
      ...(fixedBasis ? { fixedCents: fixedExpense } : {}),
      feesCents: built ? built.feesCents : null,
      netCents: built?.netCents != null && fx ? built.netCents - fixedExpense : built?.netCents ?? null,
      purchaseCents: capitalCentsFromExpenseGroups(built?.expenses),
    };
  });

  // Expenses by month for the Earnings chart: each month clipped to the period, built with the period's own rules.
  const periodMonths = monthsFrom(input.range.current.from, input.range.current.through);
  const expenseMonths: PnlExpenseMonth[] = periodMonths.length > TREND_CAP ? [] : periodMonths.flatMap((month) => {
    const full = monthWindow(month);
    if (!full) return [];
    const from = full.from < input.range.current.from ? input.range.current.from : full.from;
    const through = full.through > input.range.current.through ? input.range.current.through : full.through;
    const window = spanWindow(from, through, month);
    if (!window) return [];
    const built = buildOwnerPnlMonth({
      ...narrowed,
      month,
      window,
      charges,
      fees: feeFor(window),
      sources,
      categories,
      revenueKnown: input.revenueKnown && covered(window),
    });
    const fx = fixedCalc && fixedOn ? fixedCalc(window, input.revenueKnown && covered(window), filter.vehicleId) : null;
    const fixedCents = reserveSetAside(fx?.line).expenseCents;
    const operatingCents = built?.expenseCents ?? null;
    const feesCents = built?.feesCents ?? null;
    return [{
      month,
      operatingCents,
      fixedCents,
      feesCents,
      expensesCents: operatingCents !== null && feesCents !== null ? operatingCents + fixedCents + feesCents : null,
      revenueCents: built?.revenueCents ?? null,
      refundsCents: built?.refundsCents ?? null,
      purchaseCents: capitalCentsFromExpenseGroups(built?.expenses),
    }];
  });

  // By Day and By Week for a period inside one calendar month: each day, and each business week
  // clipped to the period, built exactly like a trend month (same income, expense, fee and Fixed Costs rules).
  const breakdownPoint = (from: string, through: string): PnlBreakdownPoint | null => {
    const window = spanWindow(from, through, `${from}:${through}`);
    if (!window) return null;
    const built = buildOwnerPnlMonth({
      ...narrowed,
      month: from.slice(0, 7),
      window,
      charges,
      fees: feeFor(window),
      sources,
      categories,
      revenueKnown: input.revenueKnown && covered(window),
    });
    const fx = fixedCalc && fixedOn ? fixedCalc(window, input.revenueKnown && covered(window), filter.vehicleId) : null;
    const fixedExpense = reserveSetAside(fx?.line).expenseCents;
    return {
      month: from,
      label: from,
      from,
      through,
      revenueCents: built?.revenueCents ?? null,
      expenseCents: built?.expenseCents ?? null,
      ...(fixedBasis ? { fixedCents: fixedExpense } : {}),
      feesCents: built ? built.feesCents : null,
      netCents: built?.netCents != null && fx ? built.netCents - fixedExpense : built?.netCents ?? null,
      purchaseCents: capitalCentsFromExpenseGroups(built?.expenses),
    };
  };
  const periodFrom = input.range.current.from;
  const periodThrough = input.range.current.through;
  let breakdown: OwnerPnlView["breakdown"] = null;
  const weekSpanDays = Math.round((Date.parse(`${periodThrough}T00:00:00Z`) - Date.parse(`${periodFrom}T00:00:00Z`)) / 86400000) + 1;
  // A period inside one month, or one business week that crosses two months (Earnings > Overview, Week mode).
  if (input.range.preset !== "all_time" && (periodFrom.slice(0, 7) === periodThrough.slice(0, 7) || weekSpanDays <= 7)) {
    const days: PnlBreakdownPoint[] = [];
    const weeks: PnlBreakdownPoint[] = [];
    let weekFrom = periodFrom;
    for (let day: string | null = periodFrom, guard = 0; day && day <= periodThrough && guard < 40; day = shiftFinanceDate(day, 1), guard++) {
      const one = breakdownPoint(day, day);
      if (one) days.push(one);
      // Saturday closes the business week; so does the last day of the period.
      if (weekday(day) === 6 || day === periodThrough) {
        const week = breakdownPoint(weekFrom, day);
        if (week) weeks.push(week);
        weekFrom = shiftFinanceDate(day, 1) ?? day;
      }
    }
    breakdown = { days, weeks };
  }
  // The weekly chart: whole business weeks from a Sunday, up to 92 days.
  let chartWeeks: PnlBreakdownPoint[] | null = null;
  if (input.range.preset !== "all_time" && weekSpanDays > 7 && weekSpanDays <= 92 && weekday(periodFrom) === 0) {
    chartWeeks = [];
    for (let weekFrom: string | null = periodFrom, guard = 0; weekFrom && weekFrom <= periodThrough && guard < 14; weekFrom = shiftFinanceDate(weekFrom, 7), guard++) {
      const saturday: string = shiftFinanceDate(weekFrom, 6) ?? weekFrom;
      const week = breakdownPoint(weekFrom, saturday < periodThrough ? saturday : periodThrough);
      if (week) chartWeeks.push(week);
    }
  }

  const names = new Map((directory.people ?? []).map((person) => [person.driverId, person.name.trim() || "Renter"]));
  // By Renter: all-time tenure and the profile link come from the whole directory, never the filtered one or the period.
  const tenureDays = renterTenureDays(input.directory, input.today);
  const applicationIds = renterApplicationIds(input.directory);
  const renters = renterRevenue(narrowed, charges, input.range.current, sources, names).map((row) => (
    row.id === "none" ? row : { ...row, rentalLengthDays: tenureDays.get(row.id) ?? null, applicationId: applicationIds.get(row.id) ?? null }
  ));
  const unattributed = unattributedRows(narrowed, charges, input.range.current, sources);
  const receivables = receivablesSnapshot(directory, filter, input.today);
  const notes = [
    ...(current.notes),
    ...(previous?.notes ?? []),
    "Stripe fees on a car's charges count on that car. Fees with no car stay on Company Costs.",
    "All-time figures show only under All Time. The CSV keeps whole-company all-time columns, which ignore the filters.",
  ];
  if (fixedBasis) {
    notes.push(`Fixed Costs count from ${formatDateUs(fixedBasis.since)}, each month in full from the 1st. Commercial insurance, Active GPS Trackers, and Spare GPS Trackers are company costs split across the cars.`);
    notes.push("The reserve set-aside is not an expense and does not lower Net. It is shown below Net. Real repairs still show in Expenses.");
    if (coveredExpenses && coveredExpenses.excludedCount > 0) notes.push(`${coveredExpenses.excludedCount} recorded GPS ${coveredExpenses.excludedCount === 1 ? "expense is" : "expenses are"} left out of Expenses because Fixed Costs already charge a tracker fee to every car. Recorded Insurance expenses stay in Expenses.`);
    if (!fixedOn) notes.push("A renter, source, or category filter is on, so this net does not subtract Fixed Costs.");
  }
  if (!carFeesOn) notes.push("A renter or category filter is on, so this net does not subtract Stripe fees.");
  if (filter.source && filter.source !== "stripe") notes.push("This source is not Stripe, so Stripe fees are left out of the range.");
  // Only All Time reads every charge. On any other period the all-time list is not requested, so
  // nothing failed and there is nothing to report (the note used to show on every period).
  if (input.range.preset === "all_time" && !input.allTimeRevenueKnown) notes.push("All-time Stripe charges did not finish loading, so all-time revenue is blank.");

  return {
    preset: input.range.preset,
    from: input.range.current.from,
    through: input.range.current.through,
    compareFrom: input.range.previous?.from ?? null,
    compareThrough: input.range.previous?.through ?? null,
    feesInNet: carFeesOn,
    current,
    previous,
    change: previous
      ? {
        revenueCents: delta(current.revenueCents, previous.revenueCents),
        unattributedRevenueCents: delta(current.unattributedRevenueCents, previous.unattributedRevenueCents),
        depositsExcludedCents: delta(current.depositsExcludedCents, previous.depositsExcludedCents),
        depositRefundsExcludedCents: delta(current.depositRefundsExcludedCents, previous.depositRefundsExcludedCents),
        refundsCents: delta(current.refundsCents, previous.refundsCents),
        expenseCents: delta(current.expenseCents, previous.expenseCents),
        feesCents: delta(current.feesCents, previous.feesCents),
        netCents: delta(current.netCents, previous.netCents),
        ...(fxCurrent && fxPrevious ? { fixedCents: reserveSetAside(fxCurrent.line).expenseCents - reserveSetAside(fxPrevious.line).expenseCents } : {}),
      }
      : null,
    allTime: {
      revenueCents: allTimeMonth.revenueCents,
      expenseCents: allTimeMonth.expenseCents,
      feesCents: allTimeMonth.feesCents,
      netCents: allTimeMonth.netCents !== null && fxAll ? allTimeMonth.netCents - reserveSetAside(fxAll.line).expenseCents : allTimeMonth.netCents,
      ...(fxAll ? { fixedCents: reserveSetAside(fxAll.line).expenseCents } : {}),
      purchaseCents: capitalCentsFromExpenseGroups(allTimeMonth.expenses),
    },
    fixed: fixedBasis && fxAll
      ? { since: fixedBasis.since, current: fxCurrent?.line ?? null, previous: fxPrevious?.line ?? null, allTime: fxAll.line, excludedCents: coveredExpenses?.excludedCents ?? 0, excludedCount: coveredExpenses?.excludedCount ?? 0, months: fxAll.months, spareMonthly: fixedBasis.spareMonthly, ...(fixedBasis.netGoal != null ? { netGoal: fixedBasis.netGoal } : {}) }
      : null,
    reserveBalance,
    cars,
    trend,
    expenseMonths,
    breakdown,
    chartWeeks,
    trendCapped: monthsFrom(input.range.trendFrom, input.range.trendThrough).length > TREND_CAP,
    receivables,
    unattributed,
    renters,
    options: {
      cars: (directory.vehicles ?? []).map((vehicle) => ({ id: vehicle.id, label: carLabel(vehicle) })).sort((a, b) => a.label.localeCompare(b.label)),
      renters: [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      sources: OWNER_INCOME_SOURCES.map((row) => ({ source: row.source, label: row.label })),
      categories: categoryOptions(directory),
    },
    companyFeesCents: companyFees.ok ? companyFees.feesCents : null,
    priorCompanyFeesCents: priorCompanyFees ? (priorCompanyFees.ok ? priorCompanyFees.feesCents : null) : null,
    notes: [...new Set(notes)],
    activityYears: activityYears(input.directory, fixedBasis?.since ?? null, input.today),
    ...(input.collectLines ? { revenueLines: revenueRows(lines, directory, input.charges, input.feeTxns, names) } : {}),
  };
}

/**
 * Years with anything recorded: a paid payment, an expense, a service record, a renter
 * reimbursement, or a day Fixed Costs count. Read from the whole directory, never the filtered one.
 */
export function activityYears(directory: Pick<OwnerPnlDirectory, "payments" | "expenses" | "maintenance" | "reimbursements">, fixedSince: string | null, today: string): number[] {
  const thisYear = Number(today.slice(0, 4));
  const years = new Set<number>();
  const add = (value: unknown) => {
    const year = Number(String(value ?? "").slice(0, 4));
    if (Number.isInteger(year) && year >= 2000 && year <= thisYear) years.add(year);
  };
  for (const row of directory.payments) if (row.paidDate) add(row.paidDate);
  for (const row of directory.expenses) add(row.incurredOn);
  for (const row of directory.maintenance) add(row.performedOn ?? row.completedAt ?? row.createdAt);
  for (const row of directory.reimbursements ?? []) add((row as { paidOn?: string | null; paid_on?: string | null }).paidOn ?? (row as { paid_on?: string | null }).paid_on);
  if (fixedSince && fixedSince <= today) for (let year = Number(fixedSince.slice(0, 4)); year <= thisYear; year++) add(String(year));
  return [...years].sort((a, b) => a - b);
}

export function ownerPnlViewCsv(view: OwnerPnlView, tollsCents?: number | null): string {
  const tolls = ledgerTollCents(tollsCents);
  const fx = view.fixed ?? null;
  const fxCell = (line: FixedLineCents | null, pick: (l: FixedLineCents) => number) => (line ? centsText(pick(line)) : "");
  const fxRows = (): string[][] => {
    if (!fx) return [];
    const change = (pick: (l: FixedLineCents) => number) => (fx.current && fx.previous ? centsText(pick(fx.current) - pick(fx.previous)) : "");
    const rows: [string, (l: FixedLineCents) => number][] = [
      ["Fixed Costs", (l) => reserveSetAside(l).expenseCents],
      [FLEET_INSURANCE, (l) => l.commercialCents],
      [RENTERS_INSURANCE, (l) => l.renterCents],
      [ALL_GPS_TRACKERS, (l) => l.gpsCents],
    ];
    return rows.map(([label, pick]) => [label, fxCell(fx.current, pick), fxCell(fx.previous, pick), change(pick)]);
  };
  const allTimeKnown = view.allTime.revenueCents !== null;
  const lines: string[][] = [
    ["Range", view.from, view.through],
    ["Compared With", view.compareFrom ?? "", view.compareThrough ?? ""],
    ["All-Time Revenue", centsText(view.allTime.revenueCents)],
    ["All-Time Expenses", centsText(view.allTime.expenseCents)],
    ["All-Time Fees", centsText(view.allTime.feesCents)],
    ...(fx ? [["All-Time Fixed Costs", allTimeKnown ? centsText(reserveSetAside(fx.allTime).expenseCents) : ""]] : []),
    ["All-Time Net", centsText(view.allTime.netCents)],
    ...(fx ? [
      ["All-Time Reserve Set-Aside", allTimeKnown ? centsText(fx.allTime.reserveCents) : ""],
      ["All-Time Net After Reserve", allTimeKnown ? centsText(netAfterReserve(view.allTime.netCents, fx.allTime.reserveCents)) : ""],
    ] : []),
    [],
    ["Line", "This Range", "Prior Range", "Change"],
    ["Revenue", centsText(view.current.revenueCents), centsText(view.previous?.revenueCents ?? null), centsText(view.change?.revenueCents ?? null)],
    ["Refunds", centsText(view.current.refundsCents), centsText(view.previous?.refundsCents ?? null), centsText(view.change?.refundsCents ?? null)],
    ["Expenses", centsText(view.current.expenseCents), centsText(view.previous?.expenseCents ?? null), centsText(view.change?.expenseCents ?? null)],
    ...(tolls ? [["Tolls & Tickets", centsText(tolls), "", ""]] : []),
    ["Fees", view.companyFeesCents === null ? "Unavailable" : centsText(view.companyFeesCents), view.priorCompanyFeesCents === null ? "" : centsText(view.priorCompanyFeesCents), view.companyFeesCents === null || view.priorCompanyFeesCents === null ? "" : centsText(view.companyFeesCents - view.priorCompanyFeesCents)],
    ...fxRows(),
    ["Net", netText(view.current, tolls), view.previous ? netText(view.previous) : "", centsText(statementNetChange(view, tolls))],
    ...(fx ? [
      ["Reserve Set-Aside", fxCell(fx.current, (l) => l.reserveCents), fxCell(fx.previous, (l) => l.reserveCents), fx.current && fx.previous ? centsText(fx.current.reserveCents - fx.previous.reserveCents) : ""],
      ["Net After Reserve", centsText(netAfterReserve(netWithLedgerTolls(view.current.netCents, tolls), fx.current?.reserveCents ?? 0)), view.previous ? centsText(netAfterReserve(view.previous.netCents, fx.previous?.reserveCents ?? 0)) : "", ""],
    ] : []),
    [],
    ["Source", "This Range"],
    ...view.current.sources.map((row) => [row.label, centsText(row.cents)]),
    [],
    ["Category", "This Range"],
    ...view.current.expenses.map((row) => [row.label, centsText(row.cents)]),
    [],
    ["Vehicle", "Revenue", "Expenses", ...(fx ? ["Fixed Costs"] : []), "Fees", "Net", "All-Time Revenue", "All-Time Net", "Days Rented", "Days Idle", "Utilization", "Payback"],
    ...view.cars.map((row) => [
      row.label, centsText(row.revenueCents), centsText(row.expenseCents), ...(fx ? [centsText(row.fixedCents ?? 0)] : []), row.feesCents == null ? "" : centsText(row.feesCents), centsText(row.netCents),
      allTimeKnown ? centsText(row.allTimeRevenueCents) : "", allTimeKnown ? centsText(row.allTimeNetCents) : "",
      String(row.daysRented), String(row.daysIdle),
      row.utilizationPct === null ? "" : String(row.utilizationPct),
      allTimeKnown && row.paybackPct !== null ? String(row.paybackPct) : "",
    ]),
    [],
    ["Renter", "Revenue"],
    ...view.renters.map((row) => [row.name, centsText(row.revenueCents)]),
    [],
    ["Open", centsText(view.receivables.openCents)],
    ["Overdue", centsText(view.receivables.overdueCents)],
    ["Unpaid", centsText(view.receivables.unpaidCents)],
    ["Reservation Fees Held", centsText(view.receivables.depositsHeldCents)],
    [],
    ["Unattributed Date", "Amount", "Source", "Reference"],
    ...view.unattributed.map((row) => [row.date, centsText(row.amountCents), row.source, row.reference]),
    [],
    ["Month", "Revenue", "Expenses", ...(fx ? ["Fixed Costs"] : []), "Net"],
    ...view.trend.map((row) => [row.month, centsText(row.revenueCents), centsText(row.expenseCents), ...(fx ? [centsText(row.fixedCents ?? 0)] : []), centsText(row.netCents)]),
  ];
  return lines.map((line) => line.map((cell) => csvField(String(cell ?? ""))).join(",")).join("\n");
}

/**
 * The current renter of each car, from the whole directory (never the filtered one): the active
 * rental first, else the rental holding the car. The statuses are first-to-pay's holding list,
 * and one rental holds a car at a time.
 */
export function currentRenterByCar(directory: Pick<OwnerPnlDirectory, "rentals" | "people">): Map<string, { name: string; applicationId: string | null }> {
  const names = new Map((directory.people ?? []).map((person) => [person.driverId, person.name.trim()]));
  const rank = (status: string | null | undefined) => (status === "active" ? 0 : status && (HOLDING_RENTAL_STATUSES as readonly string[]).includes(status) ? 1 : -1);
  const best = new Map<string, { rank: number; start: string; name: string; applicationId: string | null }>();
  for (const rental of directory.rentals) {
    const order = rank(rental.status);
    if (order < 0 || !rental.vehicleId) continue;
    const name = (rental.driverId && names.get(rental.driverId)) || (rental.applicationId && names.get(rental.applicationId)) || "";
    if (!name) continue;
    const start = rental.startDate ?? "";
    const held = best.get(rental.vehicleId);
    if (held && (held.rank < order || (held.rank === order && held.start >= start))) continue;
    best.set(rental.vehicleId, { rank: order, start, name, applicationId: rental.applicationId ?? null });
  }
  return new Map([...best.entries()].map(([id, row]) => [id, { name: row.name, applicationId: row.applicationId }]));
}

function narrowDirectory(directory: OwnerPnlDirectory, filter: PnlFilter): OwnerPnlDirectory {
  if (!filter.vehicleId && !filter.driverId) return directory;
  const swaps = directory.swaps ?? [];
  const rentalOnCar = (rental: OwnerRentalLink, vehicleId: string) =>
    rental.vehicleId === vehicleId
    || swaps.some((swap) => swap.rentalId === rental.id && (swap.fromVehicleId === vehicleId || swap.toVehicleId === vehicleId));
  const rentals = directory.rentals.filter((rental) => (
    (!filter.vehicleId || rentalOnCar(rental, filter.vehicleId))
    && (!filter.driverId || rental.driverId === filter.driverId)
  ));
  const vehicleIds = new Set(rentals.map((rental) => rental.vehicleId).filter((id): id is string => !!id));
  if (filter.vehicleId) vehicleIds.add(filter.vehicleId);
  const payments = directory.payments.filter((payment) => {
    const vehicle = paymentVehicleId(payment, directory.rentals, swaps);
    const driver = driverOf(payment, directory);
    if (filter.vehicleId && vehicle !== filter.vehicleId) return false;
    if (filter.driverId && driver !== filter.driverId) return false;
    return true;
  });
  const paymentIds = new Set(payments.map((payment) => payment.id));
  return {
    ...directory,
    rentals,
    payments,
    refunds: directory.refunds.filter((refund) => refund.paymentIds.every((id) => paymentIds.has(id))),
    reimbursements: (directory.reimbursements ?? []).filter((row) => {
      const vehicle = String(row.vehicleId ?? row.vehicle_id ?? "");
      return !!vehicle && vehicleIds.has(vehicle);
    }),
    expenses: directory.expenses.filter((expense) => !!expense.vehicleId && vehicleIds.has(expense.vehicleId)),
    maintenance: directory.maintenance.filter((record) => !!record.vehicleId && vehicleIds.has(record.vehicleId)),
    vehicles: (directory.vehicles ?? []).filter((vehicle) => !filter.vehicleId || vehicle.id === filter.vehicleId),
  };
}

function chargesFor(charges: OwnerCharge[], directory: OwnerPnlDirectory, filter: PnlFilter): OwnerCharge[] {
  if (!filter.vehicleId && !filter.driverId) return charges;
  return charges.filter((charge) => {
    const decision = decideCharge(charge, directory.payments, directory.rentals, directory.swaps ?? []);
    if (decision.kind !== "vehicle") return false;
    if (filter.vehicleId && decision.vehicleId !== filter.vehicleId) return false;
    if (filter.driverId && driverOfCharge(charge, directory) !== filter.driverId) return false;
    return true;
  });
}

// Renter of a payment or charge: one key (the renter's user id) and one order
// for every Accounting view, the Renter filter and the renter totals (t902u).
// See renter-lookup.ts for why payments.driver_id cannot be read directly.
function driverOf(payment: OwnerPaymentLink, directory: OwnerPnlDirectory): string | null {
  return renterOfPayment(payment, directory);
}

function driverOfCharge(charge: OwnerCharge, directory: OwnerPnlDirectory): string | null {
  const decision = decideCharge(charge, directory.payments, directory.rentals, directory.swaps ?? []);
  return renterOfCharge(charge, directory, decision.kind === "vehicle" ? decision.vehicleId : null);
}

/**
 * Accounting > Revenue rows from the lines buildOwnerPnlMonth emitted. Adds
 * renter, category, reference and the per-charge Stripe fee. Read only.
 */
export function revenueRows(
  lines: readonly OwnerRevenueLine[],
  directory: OwnerPnlDirectory,
  charges: readonly OwnerCharge[],
  feeTxns: readonly OwnerFeeTxn[] | null,
  names: Map<string, string>,
): PnlRevenueRow[] {
  const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
  const paymentById = new Map(directory.payments.map((payment) => [payment.id, payment]));
  const feeBySource = new Map<string, number>();
  for (const txn of feeTxns ?? []) {
    if (!txn.source || (txn.type !== "charge" && txn.type !== "payment")) continue;
    feeBySource.set(txn.source, (feeBySource.get(txn.source) ?? 0) + txn.fee);
  }
  const vehicleById = new Map((directory.vehicles ?? []).map((vehicle) => [vehicle.id, vehicle]));
  const label = (source: OwnerIncomeSource) => OWNER_INCOME_SOURCES.find((row) => row.source === source)?.label ?? "Other";
  return lines.map((line) => {
    let payment: OwnerPaymentLink | null = null;
    let driverId: string | null = null;
    let reference = line.id;
    let feesCents: number | null = 0;
    if (line.kind === "charge") {
      const charge = chargeById.get(line.id);
      if (charge) {
        const named = (charge.paymentIds ?? []).map((id) => paymentById.get(id)).filter((row): row is OwnerPaymentLink => !!row);
        const linked = named.length
          ? named
          : directory.payments.filter((row) => (charge.paymentIntentId && row.paymentIntentId === charge.paymentIntentId) || (charge.invoiceId && row.invoiceId === charge.invoiceId));
        payment = linked.length === 1 ? linked[0]! : null;
        driverId = driverOfCharge(charge, directory);
        reference = charge.paymentIntentId || charge.invoiceId || charge.id;
      }
      feesCents = feeTxns ? (feeBySource.get(line.id) ?? null) : null;
    } else {
      payment = paymentById.get(line.id) ?? null;
      if (payment) {
        driverId = driverOf(payment, directory);
        reference = payment.paymentIntentId || payment.invoiceId || payment.id;
      }
    }
    const category = line.status === "deposit" ? "held" : payment ? (isOneDayRentFee(payment) ? "rent" : paymentCategory(payment)) : "rent";
    const refunded = payment ? decimalSourceCents(payment.refundedAmount ?? null) ?? 0 : 0;
    return {
      id: `${line.kind}:${line.id}`,
      kind: line.kind,
      date: line.date,
      amountCents: line.amountCents,
      feesCents,
      netCents: feesCents === null ? null : line.amountCents - feesCents,
      source: line.source,
      sourceLabel: label(line.source),
      vehicleId: line.vehicleId,
      vehicleLabel: line.vehicleId && vehicleById.get(line.vehicleId) ? carLabel(vehicleById.get(line.vehicleId)!) : null,
      driverId,
      renterName: driverId ? names.get(driverId) ?? null : null,
      category,
      categoryLabel: line.status === "deposit" ? "Held Funds" : payment ? (isOneDayRentFee(payment) ? "Rent" : paymentCategoryLabel(payment)) : "Rent",
      reference,
      status: line.status,
      statusLabel: REVENUE_STATUS_LABEL[line.status],
      refundedCents: refunded > 0 ? refunded : 0,
    };
  });
}

function renterRevenue(
  directory: OwnerPnlDirectory,
  charges: OwnerCharge[],
  window: OwnerPnlWindow,
  sources: OwnerIncomeSource[] | null,
  names: Map<string, string>,
): PnlRenterRow[] {
  const built = buildOwnerPnlMonth({ ...directory, month: window.month, window, charges, sources, fees: { ok: true, feesCents: 0 } });
  if (!built || built.revenueCents === null) return [];
  const totals = new Map<string, number>();
  const allow = sources ? new Set(sources) : null;
  // Toll and ticket money counts only our fee, the same rule the Revenue total uses.
  const passIndex = passThroughByPayment(directory.tollLinks, directory.payments);
  const add = (driverId: string | null, cents: number) => {
    const key = driverId || "none";
    const next = (totals.get(key) ?? 0) + cents;
    if (Number.isSafeInteger(next)) totals.set(key, next);
  };
  for (const charge of charges) {
    if (!charge.succeeded || charge.currency !== "usd" || charge.created < window.gte || charge.created >= window.lt) continue;
    if (allow && !allow.has("stripe")) continue;
    const decision = decideCharge(charge, directory.payments, directory.rentals, directory.swaps ?? []);
    if (decision.kind !== "vehicle") continue;
    add(driverOfCharge(charge, directory), chargeRevenueCents(charge, directory.payments, passIndex));
  }
  for (const payment of directory.payments) {
    const status = (payment.status ?? "").trim().toLowerCase();
    if (status !== "paid" && status !== "refunded") continue;
    const type = (payment.type ?? "").trim().toLowerCase();
    if (type === "deposit") continue;
    const source = paymentSource(payment);
    if (allow && !allow.has(source)) continue;
    if (source === "stripe") continue;
    const day = (payment.paidDate ?? "").slice(0, 10);
    if (!validFinanceDate(day) || day < window.from || day >= window.to) continue;
    const matched = charges.some((charge) => charge.succeeded && (
      (payment.paymentIntentId && (payment.paymentIntentId === charge.paymentIntentId || payment.paymentIntentId === charge.id))
      || (payment.invoiceId && (payment.invoiceId === charge.invoiceId || payment.invoiceId === charge.id))
      || (charge.paymentIds ?? []).includes(payment.id)
    ));
    if (matched) continue;
    const cents = decimalSourceCents(payment.amount ?? null);
    if (cents === null) continue;
    add(driverOf(payment, directory), revenueCentsOfCollected(payment, cents, cents, passIndex));
  }
  return [...totals.entries()].map(([id, revenueCents]) => ({
    id,
    name: id === "none" ? "No Renter" : (names.get(id) || "Renter"),
    revenueCents,
  })).filter((row) => row.revenueCents !== 0).sort((a, b) => b.revenueCents - a.revenueCents || a.name.localeCompare(b.name));
}

function unattributedRows(
  directory: OwnerPnlDirectory,
  charges: OwnerCharge[],
  window: OwnerPnlWindow,
  sources: OwnerIncomeSource[] | null,
): PnlUnattributed[] {
  const allow = sources ? new Set(sources) : null;
  const rows: PnlUnattributed[] = [];
  const seen = new Set<string>();
  for (const charge of charges) {
    if (!charge.succeeded || charge.currency !== "usd" || charge.created < window.gte || charge.created >= window.lt) continue;
    if (allow && !allow.has("stripe")) continue;
    const decision = decideCharge(charge, directory.payments, directory.rentals, directory.swaps ?? []);
    if (decision.kind !== "unattributed") continue;
    const date = etYmd(new Date(charge.created * 1000));
    if (!date) continue;
    const reference = charge.paymentIntentId || charge.invoiceId || charge.id;
    seen.add(reference);
    seen.add(charge.id);
    rows.push({ date, amountCents: charge.amountCents, source: "Stripe", reference });
  }
  for (const payment of directory.payments) {
    const status = (payment.status ?? "").trim().toLowerCase();
    if (status !== "paid" && status !== "refunded") continue;
    if ((payment.type ?? "").trim().toLowerCase() === "deposit") continue;
    const vehicle = paymentVehicleId(payment, directory.rentals, directory.swaps ?? []);
    // Any renter link at all (even one we cannot name) keeps the row off No Car, as before.
    const driver = payment.driverId || driverOf(payment, directory);
    if (vehicle || driver) continue;
    const source = paymentSource(payment);
    if (allow && !allow.has(source)) continue;
    const day = (payment.paidDate ?? "").slice(0, 10);
    if (!validFinanceDate(day) || day < window.from || day >= window.to) continue;
    const reference = payment.paymentIntentId || payment.invoiceId || payment.id;
    if ([reference, payment.paymentIntentId, payment.invoiceId].some((value) => value && seen.has(value))) continue;
    const cents = decimalSourceCents(payment.amount ?? null);
    if (cents === null) continue;
    const label = OWNER_INCOME_SOURCES.find((row) => row.source === source)?.label ?? "Other";
    rows.push({ date: day, amountCents: cents, source: label, reference });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.amountCents - a.amountCents || a.reference.localeCompare(b.reference));
}

export function receivablesSnapshot(directory: OwnerPnlDirectory, filter: PnlFilter, today: string): PnlReceivables {
  // Same rules as Overview and Payments: overdue is the shared rental ledger's
  // fleetOverdue (buildLedgerSnapshot), so a rent row a later payment covered,
  // a weekly row a daily plan replaced, a superseded or void row never counts,
  // and an unpaid daily day counts the same everywhere. Open is the remaining
  // Outstanding rows (countsAsOwed) that are not overdue yet.
  const plans = directory.dailyPlans ?? null;
  const rentalMatches = (rental: OwnerRentalLink) =>
    (!filter.vehicleId || rental.vehicleId === filter.vehicleId) && (!filter.driverId || rental.driverId === filter.driverId);
  const paymentMatches = (payment: OwnerPaymentLink) =>
    (!filter.vehicleId || paymentVehicleId(payment, directory.rentals, directory.swaps ?? []) === filter.vehicleId)
    && (!filter.driverId || driverOf(payment, directory) === filter.driverId);
  const live = withoutSupersededCharges(directory.payments).filter((payment) => {
    if (isReservationRow(payment)) return false;
    return (payment.type ?? "").trim().toLowerCase() !== "deposit";
  });
  const scoped = live.filter(paymentMatches);
  const snapshot = snapshotWithDeals({
    today,
    rentals: directory.rentals.filter(rentalMatches).map(ownerLedgerRental),
    payments: scoped.map(ownerLedgerPayment),
    dailyPlans: plans,
    deals: directory.deals ?? null,
  });
  const overdueCents = Math.round(snapshot.overdue.total * 100);
  const overdueCount = overdueCents > 0 ? snapshot.overdue.rows : 0;
  const covered = coveredRentIds(live.map(ownerLedgerPayment), plans);
  let openCents = 0;
  let openCount = 0;
  // A row an active deal moved is due on the deal's date (Overdue Now's rule), so it is Open until that day ends, not skipped.
  const movedDue = movedDueByPayment(directory.deals ?? null);
  for (const payment of scoped) {
    const row = ownerSummaryPayment(payment);
    if (isOverdueRow(row, covered, today, movedDue) || !countsAsOwed(row, covered)) continue;
    const onlyFees = covered.has(payment.id) && feesOnlyLeft(row);
    const cents = onlyFees ? decimalSourceCents(payment.lateFees ?? null) : owedCents(payment);
    if (cents === null || cents <= 0) continue;
    openCents += cents;
    openCount += 1;
  }
  let depositsHeldCents = 0;
  let depositCount = 0;
  for (const rental of directory.rentals) {
    if (!rental.depositHeld) continue;
    if (filter.vehicleId && rental.vehicleId !== filter.vehicleId) continue;
    if (filter.driverId && rental.driverId !== filter.driverId) continue;
    const status = (rental.depositStatus ?? "").trim().toLowerCase();
    if (DEPOSIT_RELEASED.has(status)) continue;
    const amount = decimalSourceCents(rental.depositAmount ?? null) ?? 0;
    const refunded = decimalSourceCents(rental.depositRefundAmount ?? null) ?? 0;
    const held = amount - refunded;
    if (!Number.isSafeInteger(held) || held <= 0) continue;
    depositsHeldCents += held;
    depositCount += 1;
  }
  return {
    openCents, overdueCents, unpaidCents: openCents + overdueCents, openCount, overdueCount, depositsHeldCents, depositCount,
  };
}

/** Each car's first day out on a rental: the earliest start of a rental that ran (never a reservation, a draft or a cancelled one), on or before today. */
export function firstRentalByCar(rentals: readonly Pick<OwnerRentalLink, "vehicleId" | "status" | "startDate">[], today: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const rental of rentals) {
    if (!rental.vehicleId) continue;
    const status = (rental.status ?? "").trim().toLowerCase();
    if (NOT_RENTED.has(status) || (status && !RENTED.has(status))) continue;
    const start = (rental.startDate ?? "").slice(0, 10);
    if (!validFinanceDate(start) || start > today) continue;
    const have = out.get(rental.vehicleId);
    if (!have || start < have) out.set(rental.vehicleId, start);
  }
  return out;
}

/** Was the car out on a rental on any day of the range? Same rule as daysRented; a Renter filter keeps only that renter's rentals. */
export function rentedInRange(rentals: OwnerRentalLink[], vehicleId: string, from: string, through: string, driverId?: string | null, swaps: readonly VehicleSwapLink[] = []): boolean {
  return daysRented(driverId ? rentals.filter((r) => r.driverId === driverId) : rentals, vehicleId, from, through, swaps) > 0;
}

function daysRented(rentals: OwnerRentalLink[], vehicleId: string, from: string, through: string, swaps: readonly VehicleSwapLink[] = []): number {
  const days = new Set<string>();
  for (const rental of rentals) {
    const status = (rental.status ?? "").trim().toLowerCase();
    if (NOT_RENTED.has(status) || (status && !RENTED.has(status))) continue;
    const start = (rental.startDate ?? "").slice(0, 10);
    if (!validFinanceDate(start)) continue;
    let end = (rental.endDate ?? "").slice(0, 10);
    if (!validFinanceDate(end)) {
      if (status === "active" || status === "rented") end = through;
      else continue;
    }
    const left = start > from ? start : from;
    const right = end < through ? end : through;
    if (left > right) continue;
    for (let day = left; day && day <= right;) {
      if (rentalVehicleOnDay(rental, day, swaps) === vehicleId) days.add(day);
      if (day === right) break;
      const next = shiftFinanceDate(day, 1);
      if (!next || next <= day) break;
      day = next;
    }
  }
  return days.size;
}

function ownerLedgerPayment(p: OwnerPaymentLink): LedgerPayment {
  return {
    id: p.id, rentalId: p.rentalId ?? null, driverId: p.driverId ?? null, type: p.type, reason: p.reason ?? null, notes: p.notes ?? null,
    status: p.status ?? null, amount: p.amount ?? null, balanceDue: p.balanceDue ?? null, lateFees: p.lateFees ?? null,
    netCollected: p.netCollected ?? null, refundedAmount: p.refundedAmount ?? null, dueDate: p.dueDate ?? null, paidDate: p.paidDate ?? null,
    stripeInvoiceId: p.invoiceId, stripePaymentIntentId: p.paymentIntentId, vehicleId: p.vehicleId,
  };
}

function ownerLedgerRental(r: OwnerRentalLink): LedgerRental {
  return {
    id: r.id, status: r.status ?? null, startDate: r.startDate ?? null, endDate: r.endDate ?? null,
    weeklyRate: r.weeklyRate ?? null, nextPaymentDue: r.nextPaymentDue ?? null, autopayActive: r.autopayActive ?? null,
    stripeSubscriptionId: r.subscriptionId ?? null, autopayNextChargeOn: r.autopayNextChargeOn ?? null, balanceDueCents: r.balanceDueCents ?? null,
  };
}

function ownerSummaryPayment(p: OwnerPaymentLink): SummaryPayment {
  return {
    id: p.id, driver_id: p.driverId ?? null, rental_id: p.rentalId ?? null, type: p.type, reason: p.reason ?? null, notes: p.notes ?? null,
    status: p.status ?? null, amount: p.amount ?? null, balance_due: p.balanceDue ?? null, late_fees: p.lateFees ?? null,
    net_collected: p.netCollected ?? null, refunded_amount: p.refundedAmount ?? null, due_date: p.dueDate ?? null, paid_date: p.paidDate ?? null,
    stripe_invoice_id: p.invoiceId, stripe_subscription_id: p.subscriptionId,
  };
}

function owedCents(payment: OwnerPaymentLink): number | null {
  const balance = payment.balanceDue === null || payment.balanceDue === undefined || payment.balanceDue === ""
    ? null
    : decimalSourceCents(payment.balanceDue);
  if (balance !== null) return balance;
  return decimalSourceCents(payment.amount ?? null);
}

function categoryOptions(directory: OwnerPnlDirectory): { category: string; label: string }[] {
  const keys = new Set<string>();
  for (const expense of directory.expenses) keys.add(expense.category?.trim() || "other");
  for (const record of directory.maintenance) keys.add(record.category?.trim() || "other");
  return [...keys].map((category) => ({ category, label: categoryLabel(category) })).sort((a, b) => a.label.localeCompare(b.label));
}

function carLabel(vehicle: { year: number | null; make: string | null; model: string | null; licensePlate: string | null }): string {
  const name = [vehicle.year, vehicle.make, vehicle.model].filter((part) => part !== null && String(part).trim() !== "").join(" ");
  return [name, vehicle.licensePlate?.trim()].filter(Boolean).join(" · ") || "Vehicle";
}

/** Months the By Month table always shows, at the least. */
export const TREND_MIN_MONTHS = 12;

/**
 * The chart's month window (t913u). The right edge is the selected period's last month,
 * clipped to the current Eastern month, so the current month (or Last Month's month) is
 * always the far right bar. Earlier months fill the left so there are always at least
 * TREND_MIN_MONTHS bars; a longer period (All Time, Last Year, a long Custom range)
 * shows every month back to its start.
 */
export function trendSpan(_preset: PnlPreset, current: OwnerPnlWindow, today: string): { from: string; through: string } {
  const end = current.through < today ? current.through : today;
  const minStart = `${shiftMonths(end.slice(0, 7), -(TREND_MIN_MONTHS - 1))}-01`;
  const periodStart = current.from <= end ? current.from : end;
  return { from: periodStart < minStart ? periodStart : minStart, through: end };
}

function monthsFrom(from: string, through: string): string[] {
  const months: string[] = [];
  let cursor = from.slice(0, 7);
  const end = through.slice(0, 7);
  while (cursor <= end && months.length < 240) {
    months.push(cursor);
    const next = shiftMonths(cursor, 1);
    if (next <= cursor) break;
    cursor = next;
  }
  return months;
}

function shiftMonths(month: string, deltaMonths: number): string {
  const [year, mon] = month.split("-").map(Number);
  const index = year! * 12 + (mon! - 1) + deltaMonths;
  const nextYear = Math.floor(index / 12);
  const nextMonth = index % 12;
  return `${nextYear}-${String(nextMonth + 1).padStart(2, "0")}`;
}

/** 0 = Sunday for an Eastern Time calendar day (the day string is already ET). */
function weekday(ymd: string): number {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();
}

/** Quarter q (0-3, may run past either end of the year) of a year. */
function quarterWindow(year: number, q: number, label: string): OwnerPnlWindow | null {
  const y = year + Math.floor(q / 4);
  const qi = ((q % 4) + 4) % 4;
  const startMonth = qi * 3 + 1;
  const from = `${y}-${String(startMonth).padStart(2, "0")}-01`;
  const nextStart = qi === 3 ? `${y + 1}-01-01` : `${y}-${String(startMonth + 3).padStart(2, "0")}-01`;
  const through = shiftFinanceDate(nextStart, -1);
  return through ? spanWindow(from, through, label) : null;
}

function sameDayLastYear(ymd: string): string | null {
  const [year, month, day] = ymd.split("-").map(Number);
  const candidate = `${year! - 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (validFinanceDate(candidate)) return candidate;
  return shiftFinanceDate(`${year! - 1}-${String(month).padStart(2, "0")}-01`, 27);
}

function dayCount(from: string, through: string): number {
  const [year, month, day] = from.split("-").map(Number);
  const [year2, month2, day2] = through.split("-").map(Number);
  return Math.round((Date.UTC(year2!, month2! - 1, day2!) - Date.UTC(year!, month! - 1, day!)) / 86400000) + 1;
}

function monthLabel(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  if (!year || !mon) return month;
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "2-digit" });
}

function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  const value = current - previous;
  return Number.isSafeInteger(value) ? value : null;
}

function centsText(cents: number | null): string {
  if (cents === null || !Number.isSafeInteger(cents)) return "";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function monthIsPartial(month: OwnerPnlMonth): boolean {
  return !month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete;
}

function netText(month: OwnerPnlMonth, tollsCents?: number | null): string {
  if (monthIsPartial(month)) return "Partial";
  return centsText(netWithLedgerTolls(month.netCents, tollsCents));
}

/** This period's net, after tolls, minus the prior period. Prior tolls are not in the owner read. */
function statementNetChange(view: OwnerPnlView, tolls: number): number | null {
  const current = monthIsPartial(view.current) ? null : netWithLedgerTolls(view.current.netCents, tolls);
  const previous = view.previous && !monthIsPartial(view.previous) ? view.previous.netCents : null;
  if (typeof current === "number" && typeof previous === "number") {
    const value = current - previous;
    return Number.isSafeInteger(value) ? value : null;
  }
  return view.change?.netCents ?? null;
}

function csvField(value: string): string {
  const numeric = /^-?\d+(\.\d+)?$/.test(value);
  const safe = !numeric && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A Fixed Costs car's configured monthly lines in cents. Display only. */
function fixedMonthlyCents(car: { gps: number | null; roamly: number | null; renterPolicy: number }): { gpsCents: number; commercialCents: number; renterCents: number } {
  return { gpsCents: Math.round((car.gps ?? 0) * 100), commercialCents: Math.round((car.roamly ?? 0) * 100), renterCents: Math.round(car.renterPolicy * 100) };
}


export { bookingWeeklyRate } from "@/lib/booking-weekly-rate";

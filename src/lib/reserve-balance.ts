/**
 * Per-car running Reserve balance (Dolmar, Dec 7 2026). Pure: no reads, no writes.
 *
 * Each car has its own reserve. The set-aside is the one the Fixed Costs
 * calculator already applies per car (makeFixedCalculator byCar.reserveCents),
 * counted from the day Fixed Costs start through today. A car's expenses
 * come out of the reserve that car had built up on the day of the cost. The
 * part beyond that is Paid From Revenue and is never taken out of a set-aside
 * that accrues later. All-time: the period filter does not change it.
 *
 * Costs are the Owner P&L's own expense events (same rows, linked service
 * and expense counted once): anything recorded through the Service section,
 * every vehicle expense except a car purchase, onboarding cost or loan payment
 * (RESERVE_EXCLUDED_CATEGORIES), and renter reimbursements. A cost comes out
 * of the reserve first and Revenue covers the rest (Dolmar, Dec 9 2026).
 */

export type ReserveCost = {
  vehicleId: string;
  /** YYYY-MM-DD the cost was incurred. */
  date: string;
  cents: number;
  category: string | null;
  /** True when the cost is a service record or an expense linked to one. */
  service: boolean;
};

/** One month (or part of one) of applied set-aside, in cents per car. */
export type ReserveSegment = { from: string; through: string; reserveByCar: Record<string, number> };

export type ReserveCarBalance = {
  setAsideCents: number;
  /** Expenses covered by the reserve. */
  spentCents: number;
  /** Expenses the reserve could not cover on the day they were incurred. */
  paidFromRevenueCents: number;
  /** setAsideCents minus spentCents. Never below 0. */
  balanceCents: number;
};

export type ReserveBalance = {
  since: string;
  through: string;
  /** False when all-time revenue or expenses did not finish loading, so the set-aside is not known. */
  known: boolean;
  total: ReserveCarBalance;
  byCar: Record<string, ReserveCarBalance>;
};

export const ZERO_RESERVE: ReserveCarBalance = { setAsideCents: 0, spentCents: 0, paidFromRevenueCents: 0, balanceCents: 0 };

/** Car purchase, onboarding and loan payments never come out of the reserve (Dolmar, Dec 9 2026). */
export const RESERVE_EXCLUDED_CATEGORIES = ["finance", "purchase", "onboarding"] as const;
const EXCLUDED = new Set<string>(RESERVE_EXCLUDED_CATEGORIES);

/** Every expense counts (service, any other vehicle expense category, renter reimbursements) except finance, purchase and onboarding. */
export function countsAgainstReserve(cost: Pick<ReserveCost, "category" | "service">): boolean {
  if (cost.service) return true;
  return !EXCLUDED.has((cost.category ?? "").trim().toLowerCase());
}

const dayNumber = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / 86_400_000;

/** Set-aside a car had built up by the end of `date`, prorated by the day inside a segment. */
export function reserveAccruedThrough(segments: readonly ReserveSegment[], vehicleId: string, date: string): number {
  let cents = 0;
  for (const seg of segments) {
    const amount = seg.reserveByCar[vehicleId] ?? 0;
    if (!amount || seg.from > date) continue;
    if (seg.through <= date) { cents += amount; continue; }
    const days = dayNumber(seg.through) - dayNumber(seg.from) + 1;
    const elapsed = dayNumber(date) - dayNumber(seg.from) + 1;
    cents += (amount * elapsed) / days;
  }
  return Math.floor(cents + 1e-6);
}

export function buildReserveBalance(input: {
  since: string;
  through: string;
  segments: readonly ReserveSegment[];
  costs: readonly ReserveCost[];
  known?: boolean;
}): ReserveBalance {
  const byCar: Record<string, ReserveCarBalance> = {};
  const row = (id: string) => (byCar[id] ??= { ...ZERO_RESERVE });
  for (const seg of input.segments) {
    for (const [id, cents] of Object.entries(seg.reserveByCar)) row(id).setAsideCents += cents;
  }
  const costs = input.costs
    .filter((cost) => cost.vehicleId && cost.cents > 0 && cost.date <= input.through && countsAgainstReserve(cost))
    .map((cost, index) => ({ cost, index }))
    .sort((a, b) => a.cost.date.localeCompare(b.cost.date) || a.index - b.index);
  for (const { cost } of costs) {
    const car = row(cost.vehicleId);
    const available = Math.max(0, reserveAccruedThrough(input.segments, cost.vehicleId, cost.date) - car.spentCents);
    const covered = Math.min(cost.cents, available);
    car.spentCents += covered;
    car.paidFromRevenueCents += cost.cents - covered;
  }
  const total = { ...ZERO_RESERVE };
  for (const car of Object.values(byCar)) {
    car.balanceCents = Math.max(0, car.setAsideCents - car.spentCents);
    total.setAsideCents += car.setAsideCents;
    total.spentCents += car.spentCents;
    total.paidFromRevenueCents += car.paidFromRevenueCents;
    total.balanceCents += car.balanceCents;
  }
  return { since: input.since, through: input.through, known: input.known !== false, total, byCar };
}

/** The whole fleet, or one car when the vehicle filter is on. */
export function reserveFor(balance: ReserveBalance | null | undefined, vehicleId?: string | null): ReserveCarBalance | null {
  if (!balance || !balance.known) return null;
  if (!vehicleId) return balance.total;
  return balance.byCar[vehicleId] ?? ZERO_RESERVE;
}

type Money = (cents: number) => string;
const dollars: Money = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "Spent $X · $Y Paid From Revenue": said in the Actual Net (So Far) card (?) tooltip, never under the number. */
export function reserveCardDetail(row: ReserveCarBalance, money: Money = dollars): string {
  return `Spent ${money(row.spentCents)} · ${money(row.paidFromRevenueCents)} Paid From Revenue`;
}

/** Per-row tooltip in By Vehicle. */
export function reserveRowTip(row: ReserveCarBalance, money: Money = dollars): string {
  return `Set aside ${money(row.setAsideCents)} · Spent ${money(row.spentCents)} · Paid From Revenue ${money(row.paidFromRevenueCents)}`;
}

export function reserveHelp(sinceLabel: string): string {
  return `All-time reserve balance since ${sinceLabel}.`;
}

export const RESERVE_COLUMN_HELP = "This car's all-time reserve balance.";

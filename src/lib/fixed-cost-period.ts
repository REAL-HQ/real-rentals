/**
 * Overview fixed costs for one period. Pure.
 *
 * Fleet commercial insurance is split each day across the cars the policy
 * covers that day. A rental-scoped renter policy is a monthly bill, the way
 * Monthly Fixed counts it: every month the policy is in force (the month the
 * rental starts through the month it ends) it is charged for every day. Days the
 * renter has a car go to that car, split by swap date; days before the rental
 * starts, after it ends, or with no car go to overhead, so By Vehicle plus
 * overhead equals Monthly Fixed. An onboarding car carries no Overview fixed
 * cost; its share stays in the fleet total as overhead.
 */
import { etDay } from "@/lib/money-rules";
import { isOnboardingVehicle } from "@/lib/overview-car-share";
import { evenShares, isInFleet, monthlyAmount, type FixedCostItem, type FixedCostVehicle } from "@/lib/fixed-costs";
import { overviewMonthShare } from "@/lib/overview-car-share";

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

export type PolicyChange = { on: string; added: string[]; removed: string[] };

export type PeriodSwap = { rentalId: string; fromVehicleId: string | null; toVehicleId: string | null; completedAt: string | null };

export type PeriodRental = { id: string; vehicleId: string | null; startDate: string | null; endDate: string | null; status: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

function daysInMonth(month: string): number {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

function monthEndOf(ymd: string): string {
  const month = ymd.slice(0, 7);
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

function addDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 1)).toISOString().slice(0, 10);
}

/** "eff Dec 22, 2026" or "eff 2026-12-22", plus plates added and removed. */
export function fleetPolicyChange(notes: string | null | undefined): PolicyChange | null {
  const text = String(notes ?? "");
  const iso = /\beff(?:ective)?\s+(\d{4}-\d{2}-\d{2})/i.exec(text);
  const named = /\beff(?:ective)?\s+([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/i.exec(text);
  let on: string | null = iso?.[1] ?? null;
  if (!on && named) {
    const mon = MONTHS[named[1]!.slice(0, 3).toLowerCase()];
    if (mon) on = `${named[3]}-${mon}-${String(Number(named[2])).padStart(2, "0")}`;
  }
  if (!on) return null;
  const plates = (chunk: string) => [...chunk.matchAll(/\b([A-Z0-9]{5,8})\b/g)].map((m) => m[1]!).filter((p) => /[A-Z]/.test(p) && /\d/.test(p));
  const addedChunk = /adding\s+(.+?)(?:\s+and\s+removing|\.|$)/i.exec(text)?.[1] ?? "";
  const removedChunk = /removing\s+(.+?)(?:\s+eff|\.|$)/i.exec(text)?.[1] ?? "";
  return { on, added: plates(addedChunk.toUpperCase()), removed: plates(removedChunk.toUpperCase()) };
}

function createdDay(v: FixedCostVehicle): string | null {
  return etDay(v.created_at ?? null);
}

/** Cars the fleet policy covers on one Eastern day. */
export function policyCarsOnDay(vehicles: readonly FixedCostVehicle[], day: string, change: PolicyChange | null): FixedCostVehicle[] {
  const byPlate = new Map(vehicles.filter((v) => v.license_plate).map((v) => [String(v.license_plate).toUpperCase(), v]));
  const live = vehicles.filter((v) => {
    if (v.archived_at) return false;
    const born = createdDay(v);
    if (born && born > day) return false;
    return isInFleet(v) || (change != null && change.removed.includes(String(v.license_plate ?? "").toUpperCase()));
  });
  if (!change) return live.filter((v) => isInFleet(v));
  if (day < change.on) {
    const added = new Set(change.added);
    const removed = change.removed.map((plate) => byPlate.get(plate)).filter((v): v is FixedCostVehicle => !!v && !v.archived_at);
    const kept = live.filter((v) => isInFleet(v) && !added.has(String(v.license_plate ?? "").toUpperCase()));
    const ids = new Set(kept.map((v) => v.id));
    for (const v of removed) if (!ids.has(v.id)) kept.push(v);
    return kept;
  }
  const removed = new Set(change.removed);
  return live.filter((v) => isInFleet(v) && !removed.has(String(v.license_plate ?? "").toUpperCase()));
}

function vehicleOnRentalDay(rental: PeriodRental, day: string, swaps: readonly PeriodSwap[]): string | null {
  const mine = swaps.filter((s) => s.rentalId === rental.id && s.completedAt).slice().sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  if (!mine.length) return rental.vehicleId;
  const done = mine.filter((s) => (etDay(s.completedAt) ?? String(s.completedAt).slice(0, 10)) <= day);
  if (!done.length) return mine[0]!.fromVehicleId ?? rental.vehicleId;
  return done[done.length - 1]!.toVehicleId ?? rental.vehicleId;
}

export type PeriodFixed = {
  byCar: Record<string, { commercial: number; renter: number; gps: number }>;
  overheadCommercial: number;
  overheadGps: number;
  spare: number;
  /**
   * Each rental-scoped renter policy's share of its car's renter cost, in dollars: byCarRental[vehicleId][rentalId].
   * The rentals on a car add up to byCar[vehicleId].renter (largest remainder on the cents).
   */
  byCarRental: Record<string, Record<string, number>>;
};

/**
 * Fixed costs for [from, through] inside one month. Commercial and renter
 * insurance are day-weighted. GPS stays the car's monthly fee when the month
 * has started, prorated only for a mid-month addition, and zero while onboarding.
 */
export function periodFixedCosts(input: {
  month: string;
  from: string;
  through: string;
  vehicles: readonly FixedCostVehicle[];
  cars: readonly { vehicleId: string; gps: number | null; status?: string | null; createdAt?: string | null }[];
  fleetMonthly: number;
  fleetNotes: string | null;
  renterPolicies: readonly { rentalId: string; monthly: number }[];
  rentals: readonly PeriodRental[];
  swaps: readonly PeriodSwap[];
  spareMonthly: number;
}): PeriodFixed {
  const dim = daysInMonth(input.month);
  const change = fleetPolicyChange(input.fleetNotes);
  const byCar: PeriodFixed["byCar"] = {};
  for (const car of input.cars) byCar[car.vehicleId] = { commercial: 0, renter: 0, gps: 0 };
  let overheadCommercial = 0;
  let overheadGps = 0;
  // Every renter policy day in the period; the days not on a car (before the rental, after it, onboarding) are overhead.
  let renterRaw = 0;
  const rentalRaw: Record<string, Record<string, number>> = {};
  const dailyFleet = input.fleetMonthly / dim;
  for (let day = input.from; day <= input.through; day = addDay(day)) {
    if (day.slice(0, 7) !== input.month) continue;
    const covered = policyCarsOnDay(input.vehicles, day, change);
    if (covered.length && dailyFleet) {
      const shares = evenShares(dailyFleet, covered.length);
      covered.forEach((v, i) => {
        const share = shares[i] ?? 0;
        if (isOnboardingVehicle(v.status)) overheadCommercial += share;
        else if (byCar[v.id]) byCar[v.id]!.commercial += share;
        else overheadCommercial += share;
      });
    }
    for (const policy of input.renterPolicies) {
      const rental = input.rentals.find((r) => r.id === policy.rentalId);
      if (!rental) continue;
      // In force from the 1st of the month the rental starts through the end of the month it ends.
      const startDay = rental.startDate ? String(rental.startDate).slice(0, 10) : null;
      const endDay = rental.endDate ? String(rental.endDate).slice(0, 10) : null;
      if (startDay && day < `${startDay.slice(0, 7)}-01`) continue;
      if (endDay && day > monthEndOf(endDay)) continue;
      const onRental = (!startDay || day >= startDay) && (!endDay || day <= endDay);
      const vehicleId = onRental ? vehicleOnRentalDay(rental, day, input.swaps) : null;
      const daily = policy.monthly / dim;
      const car = vehicleId ? input.cars.find((c) => c.vehicleId === vehicleId) : undefined;
      renterRaw += daily;
      if (car && !isOnboardingVehicle(car.status) && byCar[vehicleId!]) {
        byCar[vehicleId!]!.renter += daily;
        const mine = (rentalRaw[vehicleId!] ??= {});
        mine[policy.rentalId] = (mine[policy.rentalId] ?? 0) + daily;
      }
    }
  }
  let spare = input.spareMonthly;
  for (const car of input.cars) {
    const vehicle = input.vehicles.find((v) => v.id === car.vehicleId);
    const gps = car.gps ?? 0;
    if (!gps) continue;
    if (isOnboardingVehicle(car.status ?? vehicle?.status)) {
      overheadGps += gps;
      continue;
    }
    const installed = vehicle?.gps_installed_on ? String(vehicle.gps_installed_on).slice(0, 10) : null;
    const born = car.createdAt ?? vehicle?.created_at ?? null;
    const from = installed && (!born || installed > String(born).slice(0, 10)) ? installed : born;
    const share = overviewMonthShare({ month: input.month, createdAt: from, status: car.status ?? vehicle?.status });
    const charged = round2(gps * share);
    byCar[car.vehicleId]!.gps = charged;
    // A billed tracker counts every day of the month: on the car, or as a spare
    // for the days before the car (or the install) existed.
    spare += Math.max(0, gps - charged);
  }
  for (const id of Object.keys(byCar)) {
    byCar[id] = { commercial: round2(byCar[id]!.commercial), renter: round2(byCar[id]!.renter), gps: byCar[id]!.gps };
  }
  // Cents rounding on the cars never moves the renter policies off their bill: the remainder sits in overhead.
  const renterOnCars = Object.keys(byCar).reduce((s, id) => s + byCar[id]!.renter, 0);
  const renterOverhead = round2(round2(renterRaw) - round2(renterOnCars));
  const commercialIds = Object.keys(byCar);
  const commercialSum = commercialIds.reduce((s, id) => s + byCar[id]!.commercial, 0) + overheadCommercial;
  const fleetTarget = round2(input.fleetMonthly * ((() => {
    let days = 0;
    for (let day = input.from; day <= input.through; day = addDay(day)) if (day.slice(0, 7) === input.month) days += 1;
    return days / dim;
  })()));
  const drift = round2(fleetTarget - commercialSum);
  if (drift && commercialIds.length) {
    const last = commercialIds.find((id) => byCar[id]!.commercial > 0) ?? commercialIds[0]!;
    byCar[last]!.commercial = round2(byCar[last]!.commercial + drift);
  }
  const byCarRental: PeriodFixed["byCarRental"] = {};
  for (const [vehicleId, mine] of Object.entries(rentalRaw)) {
    const ids = Object.keys(mine);
    const target = Math.round((byCar[vehicleId]?.renter ?? 0) * 100);
    const raw = ids.map((id) => Math.max(0, mine[id]!) * 100);
    const sum = raw.reduce((a, b) => a + b, 0);
    const scaled = sum > 0 ? raw.map((v) => (v / sum) * target) : raw.map(() => 0);
    const out = scaled.map(Math.floor);
    let left = target - out.reduce((a, b) => a + b, 0);
    const order = scaled.map((v, i) => ({ i, r: v - Math.floor(v) })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left -= 1) out[order[k]!.i]! += 1;
    byCarRental[vehicleId] = Object.fromEntries(ids.map((id, i) => [id, out[i]! / 100]));
  }
  return { byCar, byCarRental, overheadCommercial: round2(overheadCommercial + renterOverhead), overheadGps: round2(overheadGps), spare: round2(spare) };
}

export function fleetPolicyMonthly(items: readonly FixedCostItem[]): { monthly: number; notes: string | null } {
  const lines = items.filter((i) => i.active && i.kind === "insurance" && i.scope === "fleet");
  return { monthly: round2(lines.reduce((s, i) => s + monthlyAmount(Number(i.amount), i.frequency), 0)), notes: lines.map((i) => i.notes).filter(Boolean).join(" ") || null };
}

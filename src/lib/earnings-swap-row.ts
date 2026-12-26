/**
 * Earnings > Overview > By Vehicle: a completed swap in the period is marked on
 * both cars. The Projected Net cell shows Returned or Swapped in place of Started, and
 * the hover names the other car, the date, and the renter's combined nets.
 * Pure, so the table and the tests share one rule.
 */
import { formatDateUs } from "./fixed-costs";
import { etDay } from "./money-rules";
import type { OwnerPnlDirectory } from "./owner-pnl";

export type PeriodSwapMark = {
  /** Out: the renter returned this car. In: the renter arrived on this car. Out wins when both happened. */
  role: "out" | "in";
  /** Eastern day of the swap that set the mark. */
  on: string;
  otherVehicleId: string;
  rentalId: string;
  renterName: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "Dec 23" from a YYYY-MM-DD day. */
export function swapDayLabel(ymd: string): string {
  return formatDateUs(ymd).replace(/, \d{4}$/, "");
}

/** "Returned Dec 23" or "Swapped Dec 23": the gray line under the goal gap. */
export function swapCellText(mark: Pick<PeriodSwapMark, "role" | "on">): string {
  return `${mark.role === "out" ? "Returned" : "Swapped"} ${swapDayLabel(mark.on)}`;
}

function swapDay(completedAt: string | null | undefined): string | null {
  const day = etDay(completedAt) ?? String(completedAt ?? "").slice(0, 10);
  return DAY.test(day) ? day : null;
}

function renterNameOf(
  directory: Pick<OwnerPnlDirectory, "people" | "rentals">,
  rentalId: string,
): string | null {
  const rental = directory.rentals.find((row) => row.id === rentalId);
  if (!rental) return null;
  const names = new Map((directory.people ?? []).map((person) => [person.driverId, person.name.trim()]));
  const name = (rental.driverId && names.get(rental.driverId))
    || (rental.applicationId && names.get(rental.applicationId))
    || "";
  return name || null;
}

function plateOf(
  cars: readonly { id: string; plate?: string | null; label?: string | null }[],
  vehicleId: string,
): string {
  const car = cars.find((row) => row.id === vehicleId);
  const plate = String(car?.plate ?? "").trim();
  if (plate) return plate.toUpperCase();
  const label = String(car?.label ?? "").trim();
  return label || "the other car";
}

/**
 * Completed swaps whose Eastern day falls in [from, through], keyed by car.
 * A car swapped out keeps Returned even if a later renter took it. A car swapped
 * in and later swapped out shows Returned.
 */
export function periodSwapsByCar(
  directory: Pick<OwnerPnlDirectory, "swaps" | "rentals" | "people">,
  from: string,
  through: string,
): Map<string, PeriodSwapMark> {
  const out = new Map<string, PeriodSwapMark>();
  const swaps = (directory.swaps ?? [])
    .filter((swap) => swap.completedAt && swap.fromVehicleId && swap.toVehicleId)
    .slice()
    .sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  for (const swap of swaps) {
    const on = swapDay(swap.completedAt);
    if (!on || on < from || on > through) continue;
    const renterName = renterNameOf(directory, swap.rentalId);
    const fromId = swap.fromVehicleId!;
    const toId = swap.toVehicleId!;
    const priorFrom = out.get(fromId);
    // Out always replaces In. A later Out replaces an earlier Out.
    if (!priorFrom || priorFrom.role === "in" || on >= priorFrom.on) {
      out.set(fromId, { role: "out", on, otherVehicleId: toId, rentalId: swap.rentalId, renterName });
    }
    const priorTo = out.get(toId);
    // In never replaces Out. A later In replaces an earlier In.
    if (!priorTo || (priorTo.role === "in" && on >= priorTo.on)) {
      out.set(toId, { role: "in", on, otherVehicleId: fromId, rentalId: swap.rentalId, renterName });
    }
  }
  return out;
}

function moneyText(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/**
 * One sentence: who moved, from which car to which car, on which day, plus
 * the renter's combined Actual Net and Projected Net across both cars.
 */
export function swapProjectedTip(input: {
  mark: PeriodSwapMark;
  vehicleId: string;
  cars: readonly { id: string; plate?: string | null; label?: string | null }[];
  actualNetCents: number | null | undefined;
  projectedNetCents: number | null | undefined;
  otherActualNetCents: number | null | undefined;
  otherProjectedNetCents: number | null | undefined;
}): string {
  const here = plateOf(input.cars, input.vehicleId);
  const other = plateOf(input.cars, input.mark.otherVehicleId);
  const from = input.mark.role === "out" ? here : other;
  const to = input.mark.role === "out" ? other : here;
  const who = input.mark.renterName?.trim() || "The renter";
  const moved = `${who} moved from ${from} to ${to} on ${swapDayLabel(input.mark.on)}.`;
  if (
    input.actualNetCents == null
    || input.projectedNetCents == null
    || input.otherActualNetCents == null
    || input.otherProjectedNetCents == null
  ) {
    return moved;
  }
  const actual = input.actualNetCents + input.otherActualNetCents;
  const projected = input.projectedNetCents + input.otherProjectedNetCents;
  return `${moved} Combined Actual Net ${moneyText(actual)}. Combined Projected Net ${moneyText(projected)}.`;
}

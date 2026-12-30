/**
 * Earnings > By Vehicle: who had each car in the selected period, and the
 * compact plate / VIN line. Pure. Day counts use the Bookings calendar span.
 */
import { formatRentalDurationForVehicle } from "@/lib/rental-duration";
import { HOLDING_RENTAL_STATUSES } from "@/lib/first-to-pay";
import { etDay } from "@/lib/money-rules";
import type { OwnerPnlDirectory, OwnerRentalLink, VehicleSwapLink } from "@/lib/owner-pnl";
import { rentalRan } from "@/lib/partial-month-goal";

export type PeriodRenter = {
  name: string;
  applicationId: string | null;
  /** The rental behind this stay (Weekly Rate's Damage Waiver line reads its agreement). */
  rentalId?: string | null;
  tenure: string | null;
  previousCount: number;
  previousNames: string[];
};

type Occupancy = {
  vehicleId: string;
  from: string;
  through: string;
};

type PeriodStay = {
  key: string;
  name: string;
  applicationId: string | null;
  rentalId: string;
  startDate: string;
  endDate: string;
  lastDay: string;
  active: boolean;
};

const day = (value: string | null | undefined) => etDay(value) ?? null;

/** "PLATE · 123456". Omits a missing piece so the line never ends in a dangling separator. */
export function plateVinLine(plate: string | null | undefined, vinLast6: string | null | undefined): string | null {
  const p = String(plate ?? "").trim();
  const v = String(vinLast6 ?? "").trim();
  if (p && v) return `${p} · ${v}`;
  return p || v || null;
}

export function previousRentersLabel(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return `+${count} prev`;
}

function rentalEnd(rental: Pick<OwnerRentalLink, "status" | "endDate" | "startDate">, today: string): string | null {
  const end = day(rental.endDate);
  if (end) return end;
  const status = String(rental.status ?? "").trim().toLowerCase();
  if (status === "active" || status === "rented" || !status) {
    // An open booking that starts after today still holds the car from its first day, so it is not dropped.
    const start = day(rental.startDate);
    return start && start > today ? start : today;
  }
  return null;
}

function occupancySpans(
  rental: OwnerRentalLink,
  swaps: readonly VehicleSwapLink[],
  today: string,
): Occupancy[] {
  const start = day(rental.startDate);
  const end = rentalEnd(rental, today);
  if (!start || !end || start > end) return [];
  const mine = swaps
    .filter((swap) => swap.rentalId === rental.id && swap.completedAt)
    .slice()
    .sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
  if (!mine.length) {
    return rental.vehicleId ? [{ vehicleId: rental.vehicleId, from: start, through: end }] : [];
  }
  const spans: Occupancy[] = [];
  let vehicleId = mine[0]!.fromVehicleId ?? rental.vehicleId;
  let from = start;
  for (const swap of mine) {
    const swapDay = day(swap.completedAt);
    if (!swapDay || !vehicleId) {
      vehicleId = swap.toVehicleId ?? vehicleId;
      continue;
    }
    const through = swapDay > from ? previousDay(swapDay) : from;
    if (through >= from) spans.push({ vehicleId, from, through: through < end ? through : end });
    vehicleId = swap.toVehicleId ?? rental.vehicleId;
    from = swapDay < start ? start : swapDay;
    if (from > end) break;
  }
  if (vehicleId && from <= end) spans.push({ vehicleId, from, through: end });
  return spans;
}

function previousDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

function overlaps(from: string, through: string, rangeFrom: string, rangeThrough: string): boolean {
  return from <= rangeThrough && through >= rangeFrom;
}

function personName(directory: Pick<OwnerPnlDirectory, "people">, rental: OwnerRentalLink): string {
  const names = new Map((directory.people ?? []).map((person) => [person.driverId, person.name.trim()]));
  return (rental.driverId && names.get(rental.driverId)) || (rental.applicationId && names.get(rental.applicationId)) || "";
}

function renterKey(rental: OwnerRentalLink, name: string): string {
  return rental.applicationId || rental.driverId || name;
}

/**
 * Renters who had each car in [from, through], newest stay first.
 * A swap places the renter on the car they had that day. Holding rentals
 * (reserved, pending) count only when the period includes today.
 */
export function periodRentersByCar(
  directory: Pick<OwnerPnlDirectory, "rentals" | "people" | "swaps">,
  from: string,
  through: string,
  today: string,
): Map<string, PeriodRenter> {
  const stays = new Map<string, PeriodStay[]>();
  const swaps = directory.swaps ?? [];
  const periodHasToday = from <= today && today <= through;

  for (const rental of directory.rentals) {
    const name = personName(directory, rental);
    if (!name) continue;
    const start = day(rental.startDate);
    if (!start) continue;
    const ran = rentalRan(rental.status);
    const holding = periodHasToday && (HOLDING_RENTAL_STATUSES as readonly string[]).includes(String(rental.status ?? "").trim().toLowerCase());
    if (!ran && !holding) continue;
    const end = ran ? rentalEnd(rental, today) : (start <= today ? today : start);
    if (!end) continue;
    const spans = ran
      ? occupancySpans(rental, swaps, today)
      : (rental.vehicleId ? [{ vehicleId: rental.vehicleId, from: start, through: end < start ? start : end }] : []);
    const active = String(rental.status ?? "").trim().toLowerCase() === "active" || String(rental.status ?? "").trim().toLowerCase() === "rented";
    for (const span of spans) {
      if (!overlaps(span.from, span.through, from, through)) continue;
      const lastDay = span.through < through ? span.through : through;
      const stay: PeriodStay = {
        key: renterKey(rental, name),
        name,
        applicationId: rental.applicationId ?? null,
        rentalId: rental.id,
        startDate: span.from,
        endDate: active ? today : end,
        lastDay,
        active,
      };
      const list = stays.get(span.vehicleId) ?? [];
      const prior = list.find((row) => row.key === stay.key);
      if (!prior) list.push(stay);
      else if (stay.lastDay > prior.lastDay || (stay.lastDay === prior.lastDay && stay.startDate > prior.startDate)) {
        list[list.indexOf(prior)] = stay;
      }
      stays.set(span.vehicleId, list);
    }
  }

  const out = new Map<string, PeriodRenter>();
  for (const [vehicleId, list] of stays) {
    const ordered = list.slice().sort((a, b) => b.lastDay.localeCompare(a.lastDay) || b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name));
    const current = ordered.find((row) => row.active) ?? ordered[0]!;
    const previous = ordered.filter((row) => row.key !== current.key);
    const rental = directory.rentals.find((row) => row.id === current.rentalId) ?? null;
    out.set(vehicleId, {
      name: current.name,
      applicationId: current.applicationId,
      rentalId: current.rentalId,
      tenure: formatRentalDurationForVehicle(rental, vehicleId, swaps, today),
      previousCount: previous.length,
      previousNames: previous.map((row) => row.name),
    });
  }
  return out;
}

/** One booking on one car in the period: the By Vehicle table gives each its own row. */
export type PeriodBooking = {
  rentalId: string;
  name: string;
  applicationId: string | null;
  /** First and last day on this car (the last day is today for an open booking that started). */
  from: string;
  through: string;
  /** Last day on this car the period holds, counting the days still ahead of an open booking. */
  bookedThrough: string;
  active: boolean;
  /** Time on this car, as the shared Vehicle & Renter cell shows it. */
  tenure: string | null;
};

/**
 * Every booking that had each car in [from, through], one per rental, keyed by car. A renter who swapped
 * off a car keeps their own booking on it; a later renter on the same car is a separate booking.
 */
export function periodBookingsByCar(
  directory: Pick<OwnerPnlDirectory, "rentals" | "people" | "swaps">,
  from: string,
  through: string,
  today: string,
): Map<string, PeriodBooking[]> {
  const swaps = directory.swaps ?? [];
  const periodHasToday = from <= today && today <= through;
  const out = new Map<string, PeriodBooking[]>();
  for (const rental of directory.rentals) {
    const name = personName(directory, rental);
    if (!name) continue;
    const start = day(rental.startDate);
    if (!start) continue;
    const ran = rentalRan(rental.status);
    const holding = periodHasToday && (HOLDING_RENTAL_STATUSES as readonly string[]).includes(String(rental.status ?? "").trim().toLowerCase());
    if (!ran && !holding) continue;
    const end = ran ? rentalEnd(rental, today) : (start <= today ? today : start);
    if (!end) continue;
    const spans = ran
      ? occupancySpans(rental, swaps, today)
      : (rental.vehicleId ? [{ vehicleId: rental.vehicleId, from: start, through: end < start ? start : end }] : []);
    const status = String(rental.status ?? "").trim().toLowerCase();
    const active = status === "active" || status === "rented";
    const open = !day(rental.endDate) && (active || holding);
    spans.forEach((span, index) => {
      const lastSpan = index === spans.length - 1;
      const bookedThrough = open && lastSpan ? (through > span.through ? through : span.through) : span.through;
      if (!overlaps(span.from, bookedThrough, from, through)) return;
      const list = out.get(span.vehicleId) ?? [];
      const prior = list.find((row) => row.rentalId === rental.id);
      if (prior) {
        if (span.from < prior.from) prior.from = span.from;
        if (span.through > prior.through) prior.through = span.through;
        if (bookedThrough > prior.bookedThrough) prior.bookedThrough = bookedThrough;
        return;
      }
      list.push({
        rentalId: rental.id,
        name,
        applicationId: rental.applicationId ?? null,
        from: span.from,
        through: span.through,
        bookedThrough,
        active: active && lastSpan,
        tenure: formatRentalDurationForVehicle(rental, span.vehicleId, swaps, today),
      });
      out.set(span.vehicleId, list);
    });
  }
  for (const list of out.values()) list.sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
  return out;
}

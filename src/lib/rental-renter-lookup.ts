/**
 * Which rental a Vehicle & Renter cell should describe.
 * Payments and expenses keep rental_id when they have one. Rows without it
 * fall back to the matching historical rental for that driver + vehicle.
 */
import {
  formatRentalDurationForRental,
  isActiveRentalStatus,
  rentalActualEndDate,
  rentalDurationThrough,
  rentalShowsDuration,
  rentalStatusOf,
  type RentalDurationSource,
} from "@/lib/rental-duration";

export type DurationRental = RentalDurationSource & {
  id: string;
  application_id?: string | null;
  applicationId?: string | null;
  driver_id?: string | null;
  driverId?: string | null;
  vehicle_id?: string | null;
  vehicleId?: string | null;
};

export type RentalLookupQuery = {
  rentalId?: string | null;
  driverId?: string | null;
  vehicleId?: string | null;
  rowDate?: string | null;
  today?: string | null;
};

function dateOnly(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1]! : null;
}

function rentalAppId(rental: DurationRental): string | null {
  return rental.application_id ?? rental.applicationId ?? null;
}

function rentalDriverId(rental: DurationRental): string | null {
  return rental.driver_id ?? rental.driverId ?? null;
}

function rentalVehicleId(rental: DurationRental): string | null {
  return rental.vehicle_id ?? rental.vehicleId ?? null;
}

function rentalStart(rental: DurationRental): string | null {
  return dateOnly(rental.start_date ?? rental.startDate);
}

function matchesDriver(rental: DurationRental, driverId: string | null | undefined): boolean {
  if (!driverId) return true;
  return rentalAppId(rental) === driverId || rentalDriverId(rental) === driverId;
}

function coversDate(rental: DurationRental, rowDate: string, today: string | null | undefined): boolean {
  const start = rentalStart(rental);
  if (!start || start > rowDate) return false;
  const through = rentalDurationThrough(rental, today) ?? (isActiveRentalStatus(rental.status) ? dateOnly(today) : rentalActualEndDate(rental));
  if (!through) return isActiveRentalStatus(rental.status);
  return rowDate <= through;
}

function recency(rental: DurationRental): string {
  return `${rentalStart(rental) ?? ""}|${rentalActualEndDate(rental) ?? "9999-99-99"}|${rental.id}`;
}

function newest(rentals: DurationRental[]): DurationRental | null {
  if (!rentals.length) return null;
  return rentals.slice().sort((a, b) => recency(b).localeCompare(recency(a)))[0] ?? null;
}

function usable(rentals: readonly DurationRental[]): DurationRental[] {
  return rentals.filter((rental) => rental.id && rentalShowsDuration(rental.status));
}

/**
 * Linked rental first. Otherwise the most recent rental for that driver +
 * vehicle that covers the row date, then the most recent rental for that pair.
 * Vehicle-only rows use the same covering-date, then most-recent, fallback.
 */
export function findRentalForRow(
  rentals: readonly DurationRental[],
  query: RentalLookupQuery,
): DurationRental | null {
  const pool = usable(rentals);
  if (query.rentalId) {
    const linked = pool.find((rental) => rental.id === query.rentalId) ?? rentals.find((rental) => rental.id === query.rentalId) ?? null;
    if (linked && rentalShowsDuration(linked.status)) return linked;
  }
  const vehicleId = query.vehicleId ?? null;
  const driverId = query.driverId ?? null;
  const rowDate = dateOnly(query.rowDate);
  const matched = pool.filter((rental) => {
    if (vehicleId && rentalVehicleId(rental) !== vehicleId) return false;
    if (driverId && !matchesDriver(rental, driverId)) return false;
    if (!vehicleId && !driverId) return false;
    return true;
  });
  if (!matched.length) return null;
  if (rowDate) {
    const covering = matched.filter((rental) => coversDate(rental, rowDate, query.today));
    const hit = newest(covering);
    if (hit) return hit;
  }
  return newest(matched);
}

export function durationForRow(
  rentals: readonly DurationRental[],
  query: RentalLookupQuery,
): string | null {
  return formatRentalDurationForRental(findRentalForRow(rentals, query), query.today);
}

/** Current renter if the car is out; otherwise the most recent past renter. */
export function renterRentalForVehicle(
  rentals: readonly DurationRental[],
  vehicleId: string | null | undefined,
  today?: string | null,
): DurationRental | null {
  if (!vehicleId) return null;
  const pool = usable(rentals).filter((rental) => rentalVehicleId(rental) === vehicleId);
  const active = newest(pool.filter((rental) => isActiveRentalStatus(rental.status) || !rentalStatusOf(rental.status)));
  if (active) return active;
  return newest(pool.filter((rental) => !isActiveRentalStatus(rental.status)));
}

export function durationRentalsFromRows(rows: readonly Record<string, unknown>[]): DurationRental[] {
  return rows.map((row) => ({
    id: String(row.id ?? ""),
    application_id: (row.application_id as string | null) ?? (row.applicationId as string | null) ?? null,
    driver_id: (row.driver_id as string | null) ?? (row.driverId as string | null) ?? null,
    vehicle_id: (row.vehicle_id as string | null) ?? (row.vehicleId as string | null) ?? null,
    status: (row.status as string | null) ?? null,
    start_date: (row.start_date as string | null) ?? (row.startDate as string | null) ?? null,
    end_date: (row.end_date as string | null) ?? (row.endDate as string | null) ?? null,
    repossessed_on: (row.repossessed_on as string | null) ?? (row.repossessedOn as string | null) ?? null,
  })).filter((row) => row.id);
}

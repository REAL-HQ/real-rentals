/**
 * Earnings > Overview > By Renter: each renter's all-time Rental Length (Dolmar, Dec 27 2026).
 *
 * The length is the renter's total days with a car, all time, whatever period the page shows:
 *  - an active rental counts from its start through today (Eastern Time);
 *  - an ended rental stops on its return / end date;
 *  - a vehicle swap keeps the same rental row, so it is one continuous span;
 *  - a returning renter's separate rentals add together;
 *  - overlapping days count once;
 *  - a renter with no rental that ran (reservation only, cancelled) has no length (null, shown "-").
 * Pure.
 */
import type { OwnerPnlDirectory, OwnerRentalLink } from "@/lib/owner-pnl";
import { isActiveRentalStatus, isEndedRentalStatus, formatRentalDurationDays } from "@/lib/rental-duration";
import { renterKey } from "@/lib/renter-lookup";

const DAY_MS = 86_400_000;

function day(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return match ? match[1]! : null;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

type Dir = Pick<OwnerPnlDirectory, "rentals" | "people"> & { applications?: { id: string; userId: string | null }[] };

function rentalRenterKey(rental: OwnerRentalLink, directory: Dir): string | null {
  return renterKey(rental.driverId, directory) ?? renterKey(rental.applicationId, directory);
}

/** The span [from, through) in days a rental ran, or null when it never ran. */
function rentalSpan(rental: OwnerRentalLink, today: string): { from: string; through: string } | null {
  const start = day(rental.startDate);
  if (!start || start > today) return null;
  if (isActiveRentalStatus(rental.status)) return { from: start, through: today };
  if (isEndedRentalStatus(rental.status)) {
    const end = day(rental.endDate);
    if (!end) return null;
    const through = end < today ? end : today;
    return through >= start ? { from: start, through } : null;
  }
  return null;
}

/**
 * All-time rental days for every renter key in the directory. Renters with no rental that ran are
 * absent (callers show "-"). Reads the whole directory, so a vehicle or period filter never shortens it.
 */
export function renterTenureDays(directory: Dir, today: string): Map<string, number> {
  const spans = new Map<string, { from: string; through: string }[]>();
  for (const rental of directory.rentals) {
    const span = rentalSpan(rental, today);
    if (!span) continue;
    const key = rentalRenterKey(rental, directory);
    if (!key) continue;
    const list = spans.get(key) ?? [];
    list.push(span);
    spans.set(key, list);
  }
  const out = new Map<string, number>();
  for (const [key, list] of spans) {
    list.sort((a, b) => a.from.localeCompare(b.from) || a.through.localeCompare(b.through));
    let total = 0;
    let curFrom: string | null = null;
    let curThrough: string | null = null;
    for (const span of list) {
      if (curFrom === null || curThrough === null) {
        curFrom = span.from;
        curThrough = span.through;
      } else if (span.from <= curThrough) {
        if (span.through > curThrough) curThrough = span.through;
      } else {
        total += daysBetween(curFrom, curThrough);
        curFrom = span.from;
        curThrough = span.through;
      }
    }
    if (curFrom !== null && curThrough !== null) total += daysBetween(curFrom, curThrough);
    out.set(key, total);
  }
  return out;
}

/**
 * The application id that opens the renter's profile (/admin?tab=drivers&id=<applicationId>).
 * The renter key is the user id when the renter has an account, so it is mapped back to an
 * application: the application on the renter's latest rental first, else the renter's application.
 */
export function renterApplicationIds(directory: Dir): Map<string, string> {
  const out = new Map<string, string>();
  const apps = directory.applications ?? [];
  const appIds = new Set(apps.map((app) => app.id));
  const best = new Map<string, { start: string; app: string }>();
  for (const rental of directory.rentals) {
    if (!rental.applicationId) continue;
    const key = rentalRenterKey(rental, directory);
    if (!key) continue;
    const start = day(rental.startDate) ?? "";
    const held = best.get(key);
    if (!held || start >= held.start) best.set(key, { start, app: rental.applicationId });
  }
  for (const [key, row] of best) out.set(key, row.app);
  for (const app of apps) {
    const key = app.userId ?? app.id;
    if (!out.has(key)) out.set(key, app.id);
  }
  for (const key of appIds) if (!out.has(key)) out.set(key, key);
  return out;
}

/** The Rental Length cell: the shared duration format, or "-" when the renter has no rental. */
export function renterLengthLabel(days: number | null | undefined): string {
  if (days == null) return "-";
  return formatRentalDurationDays(days) ?? "-";
}

/**
 * One "Available" choice for the Vehicles status menu (Dolmar, Jan 2 2027).
 *
 * The menu no longer has a separate "Available From" item. Picking Available
 * opens a small date box that starts on today (Eastern time), or on the
 * car's future date when one is set.
 *   - Today: the car is Available right away and available_from is cleared.
 *     A Reserved or Pending Reservation car keeps its status (the auto-flip
 *     never makes a held car Available either) and only loses its date.
 *   - A later day: the car keeps its current status and available_from is
 *     set, so the pill reads "Available: Tue, Jan 5" and the midnight ET
 *     auto-flip makes a Maintenance or Unavailable car Available that day.
 *   - An earlier day is refused.
 */
import { dateOnly } from "@/lib/date-format";

export type AvailableChoicePlan =
  | { ok: true; values: { status?: "available"; available_from: string | null }; intended: string[]; outcome: "now" | "later" | "clear" }
  | { ok: false; error: string };

const HELD = new Set(["reserved", "pending_reservation"]);

const key = (s: unknown) => String(s ?? "").trim().toLowerCase();

export function planAvailableChoice(
  car: { status?: unknown; available_from?: unknown },
  day: string | null,
  today: string,
): AvailableChoicePlan {
  const status = key(car.status);
  if (day === null) return { ok: true, values: { available_from: null }, intended: ["available_from"], outcome: "clear" };
  const picked = typeof day === "string" ? dateOnly(day.trim().slice(0, 10)) : null;
  if (!picked) return { ok: false, error: "Choose A Date." };
  if (picked < today) return { ok: false, error: "Choose Today Or A Later Date." };
  if (picked > today) return { ok: true, values: { available_from: picked }, intended: ["available_from"], outcome: "later" };
  if (HELD.has(status) || status === "available") {
    return { ok: true, values: { available_from: null }, intended: ["available_from"], outcome: "now" };
  }
  return { ok: true, values: { status: "available", available_from: null }, intended: ["status", "available_from"], outcome: "now" };
}

/** The day the date box starts on: the car's future date, otherwise today. */
export function availableChoiceStartDay(availableFrom: unknown, today: string): string {
  const from = typeof availableFrom === "string" ? dateOnly(availableFrom.trim().slice(0, 10)) : null;
  return from && from > today ? from : today;
}

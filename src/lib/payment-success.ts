/**
 * Pickup payment confirmation page (/payment-success?session_id=cs_...).
 * Where a renter lands after paying the balance due at pickup
 * (metadata.reason "pickup_balance", week 1 rent less the Reservation Fee).
 * Client-safe types and pure helpers. The server half is
 * payment-success.server.ts.
 *
 * The Checkout Session id works like a bearer token, so the lookup returns
 * ONLY what the page shows: paid or not, the amount paid, the payment date,
 * and the car (year, make, model). No name, email, phone, address or ids.
 */
import { CHECKOUT_SESSION_ID_TEMPLATE } from "@/lib/reservation-fee";

export const PAYMENT_SUCCESS_PATH = "/payment-success";

/**
 * Next Payment step content.
 *   dated   "Your next payment of $350.00 is due Dec 22, 2026."
 *   weekly  "Your weekly payment is due every Tuesday."
 *   unknown "We'll text you a reminder before each payment is due."
 */
export type NextPayment =
  | { kind: "dated"; amount: number; dueDate: string }
  | { kind: "weekly"; weekday: string }
  | { kind: "unknown" };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Weekday name of a YYYY-MM-DD day, or null. */
export function weekdayOf(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? null;
}

/** Unix seconds to the Eastern calendar day, YYYY-MM-DD. */
export function easternDayOf(sec: unknown): string | null {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(n * 1000));
  return /^\d{4}-\d{2}-\d{2}$/.test(parts) ? parts : null;
}

/** "Dec 22, 2026" from YYYY-MM-DD. */
export function fmtDueDay(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** The sentence under "Next Payment". Never mentions autopay or a card. */
export function nextPaymentText(n: NextPayment | null | undefined): string {
  if (n?.kind === "dated") {
    const day = fmtDueDay(n.dueDate);
    if (day && n.amount > 0) {
      const amt = `$${n.amount.toFixed(2)}`;
      return `Your next payment of ${amt} is due ${day}.`;
    }
  }
  if (n?.kind === "weekly" && n.weekday) return `Your weekly payment is due every ${n.weekday}.`;
  return "We'll text you a reminder before each payment is due.";
}

export type PaymentSuccessView =
  | {
      ok: true;
      /** Amount actually paid, in dollars. */
      amount: number;
      /** ISO time the payment completed, when known. */
      paidAt: string | null;
      /** "2013 Ford Fusion", when the car can be determined. */
      vehicle: string | null;
      /** What comes next, for the Next Payment step. */
      nextPayment: NextPayment;
    }
  | { ok: false; reason: "not_paid" | "not_found" | "unavailable" };

/**
 * success_url / cancel_url for a pickup balance Checkout. Stripe swaps in the
 * real session id on return.
 */
export function paymentSuccessReturnUrls(site: string): { success: string; cancel: string } {
  const base = `${site.replace(/\/+$/, "")}${PAYMENT_SUCCESS_PATH}`;
  return {
    success: `${base}?session_id=${CHECKOUT_SESSION_ID_TEMPLATE}`,
    cancel: `${site.replace(/\/+$/, "")}/login`,
  };
}

/** Stripe reasons that mean "the balance paid to pick up the car". */
export const PICKUP_BALANCE_REASONS = ["pickup_balance", "initial_payment"] as const;

export function isPickupBalanceReason(reason: unknown): boolean {
  const key = String(reason ?? "")
    .trim()
    .toLowerCase();
  return (PICKUP_BALANCE_REASONS as readonly string[]).includes(key);
}

/**
 * Car name from a Checkout line item description such as
 * "Weekly Rent - SIVZ89 (2013 Ford Fusion)". Returns null when the
 * description carries no "(year make model)" part. Never returns the plate.
 */
export function vehicleFromLineDescription(description: unknown): string | null {
  const m = /\((\d{4}\s[^()]{2,60})\)\s*$/.exec(String(description ?? "").trim());
  if (!m) return null;
  const name = m[1].replace(/\s+/g, " ").trim();
  return name || null;
}

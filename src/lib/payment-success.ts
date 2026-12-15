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

export type PaymentSuccessView =
  | {
      ok: true;
      /** Amount actually paid, in dollars. */
      amount: number;
      /** ISO time the payment completed, when known. */
      paidAt: string | null;
      /** "2013 Ford Fusion", when the car can be determined. */
      vehicle: string | null;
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

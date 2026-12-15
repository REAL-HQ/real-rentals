import { describe, expect, test } from "bun:test";
import {
  paymentSuccessReturnUrls,
  vehicleFromLineDescription,
  isPickupBalanceReason,
  nextPaymentText,
} from "../src/lib/payment-success";
import { lookupPaymentSuccess } from "../src/lib/payment-success.server";

const SID = "cs_live_aggjgIlXOeGkbQNfyPNkYUwFBHI6LFEPLFJyUpiKieZ7Tftvx0Qb7oqZwI";

function admin(
  opts: {
    rentalVehicle?: string | null;
    vehicle?: any;
    plateRows?: any[];
    customerRentals?: any[];
  } = {},
) {
  return {
    from(table: string) {
      const q: any = {
        _f: {} as Record<string, unknown>,
        select() {
          return q;
        },
        eq(k: string, v: unknown) {
          q._f[k] = v;
          return q;
        },
        ilike() {
          return q;
        },
        in() {
          return q;
        },
        order() {
          return q;
        },
        limit: async () =>
          table === "vehicles"
            ? { data: opts.plateRows ?? [] }
            : { data: opts.customerRentals ?? [] },
        maybeSingle: async () => {
          if (table === "rentals")
            return { data: opts.rentalVehicle ? { vehicle_id: opts.rentalVehicle } : null };
          return { data: opts.vehicle ?? null };
        },
      };
      return q;
    },
  };
}

function stripe(session: any, lines: any[] = []) {
  return {
    checkout: {
      sessions: {
        retrieve: async () => session,
        listLineItems: async () => ({ data: lines }),
      },
    },
  };
}

describe("payment success helpers", () => {
  test("return urls carry the session id template", () => {
    expect(paymentSuccessReturnUrls("https://drivereal.com/").success).toBe(
      "https://drivereal.com/payment-success?session_id={CHECKOUT_SESSION_ID}",
    );
  });
  test("car name from line description, never the plate", () => {
    expect(vehicleFromLineDescription("Weekly Rent - SIVZ89 (2013 Ford Fusion)")).toBe(
      "2013 Ford Fusion",
    );
    expect(vehicleFromLineDescription("Weekly Rent")).toBeNull();
  });
  test("pickup balance reasons", () => {
    expect(isPickupBalanceReason("pickup_balance")).toBe(true);
    expect(isPickupBalanceReason("rent")).toBe(false);
  });
});

describe("lookupPaymentSuccess", () => {
  test("paid subscription pickup balance shows amount and car from line item", async () => {
    const s = {
      id: SID,
      status: "complete",
      payment_status: "paid",
      mode: "subscription",
      amount_total: 30000,
      created: 1797342343,
      customer: "cus_x",
      metadata: { reason: "pickup_balance" },
      line_items: { data: [{ description: "Weekly Rent - SIVZ89 (2013 Ford Fusion)" }] },
    };
    const v = await lookupPaymentSuccess(admin(), SID, { stripe: stripe(s) });
    expect(v).toEqual({
      ok: true,
      amount: 300,
      paidAt: new Date(1797342343 * 1000).toISOString(),
      vehicle: "2013 Ford Fusion", nextPayment: { kind: "unknown" },
    });
  });
  test("car from rental metadata wins", async () => {
    const s = {
      id: SID,
      status: "complete",
      payment_status: "paid",
      mode: "payment",
      amount_total: 30000,
      created: 1797342343,
      metadata: { reason: "pickup_balance", rental_id: "cfbfc3c8-d195-4d2d-81a8-b41e768242c7" },
      line_items: { data: [] },
    };
    const v = await lookupPaymentSuccess(
      admin({ rentalVehicle: "v1", vehicle: { year: 2013, make: "Ford", model: "Fusion" } }),
      SID,
      { stripe: stripe(s) },
    );
    expect(v.ok && v.vehicle).toBe("2013 Ford Fusion");
  });
  test("unpaid session is not confirmed", async () => {
    const s = {
      id: SID,
      status: "open",
      payment_status: "unpaid",
      amount_total: 30000,
      metadata: {},
    };
    expect(await lookupPaymentSuccess(admin(), SID, { stripe: stripe(s) })).toEqual({
      ok: false,
      reason: "not_paid",
    });
  });
  test("reservation fee sessions are refused", async () => {
    const s = {
      id: SID,
      status: "complete",
      payment_status: "paid",
      amount_total: 5000,
      metadata: { reason: "reservation_fee" },
    };
    expect(await lookupPaymentSuccess(admin(), SID, { stripe: stripe(s) })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
  test("bad id refused without calling Stripe", async () => {
    expect(await lookupPaymentSuccess(admin(), "nope", { stripe: null })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("next payment", () => {
  const base = { id: SID, status: "complete", payment_status: "paid", mode: "subscription", amount_total: 30000, created: 1797343560, customer: "cus_x", metadata: { reason: "pickup_balance" }, line_items: { data: [{ description: "Weekly Rent - SIVZ89 (2013 Ford Fusion)" }] } };
  const weeklySub = (extra: any = {}) => ({ id: "sub_x", status: "active", billing_cycle_anchor: 1797343556, discounts: [], metadata: {}, items: { data: [{ quantity: 1, current_period_end: 1797948356, price: { unit_amount: 35000, recurring: { interval: "week", interval_count: 1 } } }] }, ...extra });

  test("subscription period end and price give amount and date", async () => {
    const v: any = await lookupPaymentSuccess(admin(), SID, { stripe: stripe({ ...base, subscription: weeklySub() }) });
    expect(v.nextPayment).toEqual({ kind: "dated", amount: 350, dueDate: "2026-12-22" });
    expect(nextPaymentText(v.nextPayment)).toBe("Your next payment of $350.00 is due Dec 22, 2026.");
  });
  test("a discount left on the subscription falls back to the weekday", async () => {
    const v: any = await lookupPaymentSuccess(admin(), SID, { stripe: stripe({ ...base, subscription: weeklySub({ discounts: ["di_x"] }) }) });
    expect(v.nextPayment).toEqual({ kind: "weekly", weekday: "Tuesday" });
    expect(nextPaymentText(v.nextPayment)).toBe("Your weekly payment is due every Tuesday.");
  });
  test("no subscription and no rental: reminder only", async () => {
    const v: any = await lookupPaymentSuccess(admin(), SID, { stripe: stripe({ ...base, mode: "payment", subscription: null, customer: null }) });
    expect(v.nextPayment).toEqual({ kind: "unknown" });
    expect(nextPaymentText(v.nextPayment)).toBe("We'll text you a reminder before each payment is due.");
  });
});

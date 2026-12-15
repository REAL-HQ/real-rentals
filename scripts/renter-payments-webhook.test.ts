// Webhook storage for the renter Payments section.
// Simulated Stripe events only — no live Stripe or production writes.
// Run: bun test scripts/renter-payments-webhook.test.ts
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { withNoEmail } from "./test-email-senders";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { postVerifiedPaymentWebhook as realPostVerifiedPaymentWebhook } from "../src/routes/api/public/payments/webhook.ts";
// Every webhook call in this file carries no-op email senders (renter emails, team alert, staff emails).
const postVerifiedPaymentWebhook = withNoEmail(realPostVerifiedPaymentWebhook);

const RENTAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const APP = "aaaaaaaa-aaaa-4aaa-8aaaa-aaaaaaaaaaaa";
const VEHICLE = "vvvvvvvv-vvvv-4vvv-8vvv-vvvvvvvvvvvv";

type Row = Record<string, any>;

function fakeDb(seed: Record<string, Row[]> = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;

  const orPredicate = (expr: string) => {
    const parts = expr.split(",").map((p) => p.trim());
    return (row: Row) =>
      parts.some((p) => {
        const [col, op, ...rest] = p.split(".");
        const val = rest.join(".");
        if (op === "is" && val === "null") return row[col] == null;
        if (op === "neq") return String(row[col] ?? "") !== val;
        if (op === "lt") return String(row[col] ?? "") < val;
        if (op === "eq") return String(row[col] ?? "") === val;
        throw new Error(`fakeDb: unsupported or() clause ${p}`);
      });
  };

  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let inserted: Row | null = null;
    let single = false;
    let limitN: number | null = null;
    const filters: ((r: Row) => boolean)[] = [];

    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      ilike(c: string, p: string) {
        const re = new RegExp("^" + String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i");
        filters.push((r) => typeof r[c] === "string" && re.test(r[c]));
        return b;
      },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return b; },
      or(expr: string) { filters.push(orPredicate(expr)); return b; },
      maybeSingle() { single = true; return b; },
      limit(n: number) { limitN = n; return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };

    function uniqueError(row: Row) {
      const rows = state[table];
      if (table !== "payments") return null;
      if (row.stripe_invoice_id && rows.some((r) => r.stripe_invoice_id === row.stripe_invoice_id)) {
        return { code: "23505", message: "duplicate stripe_invoice_id" };
      }
      if (row.stripe_charge_id && rows.some((r) => r.stripe_charge_id === row.stripe_charge_id)) {
        return { code: "23505", message: "duplicate stripe_charge_id" };
      }
      return null;
    }

    function run() {
      const match = () => {
        const hit = state[table].filter((r) => filters.every((f) => f(r)));
        return limitN == null ? hit : hit.slice(0, limitN);
      };
      if (op === "insert") {
        const error = uniqueError(inserted!);
        if (error) return { data: null, error };
        const row = { id: inserted?.id ?? `gen-${nextId++}`, ...inserted };
        state[table].push(row);
        return { data: [row], error: null };
      }
      if (op === "update") {
        const hit = match();
        for (const r of hit) Object.assign(r, patch);
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      const hit = match();
      return single ? { data: hit[0] ?? null, error: null } : { data: hit, error: null };
    }
    return b;
  }

  return { from, _state: state };
}

const paidInvoice = (over: Row = {}) => ({
  id: "in_1Paid",
  number: "ABC-0001",
  customer: "cus_1",
  customer_email: "renter@example.com",
  subscription: "sub_1",
  amount_paid: 35000,
  amount_due: 35000,
  created: 1794496666,
  status: "paid",
  hosted_invoice_url: "https://invoice.stripe.com/i/test",
  invoice_pdf: "https://pay.stripe.com/invoice/test/pdf",
  payment_intent: "pi_1",
  status_transitions: { paid_at: 1794497023 },
  charge: { id: "ch_1", receipt_url: "https://pay.stripe.com/receipts/test" },
  period_end: 1794496666,
  ...over,
});

const rentalSeed = {
  rentals: [{
    id: RENTAL,
    application_id: APP,
    vehicle_id: VEHICLE,
    status: "active",
    stripe_subscription_id: "sub_1",
    stripe_customer_id: "cus_1",
  }],
  applications: [{ id: APP, email: "renter@example.com", full_name: "Test Renter", stripe_customer_id: "cus_1" }],
  payments: [] as Row[],
};

describe("payments webhook receipts", () => {
  it("stores receipt and invoice links on a matched paid invoice", async () => {
    const db = fakeDb(rentalSeed);
    const res = await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: paidInvoice() } }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments.length, 1);
    const row = db._state.payments[0];
    assert.equal(row.rental_id, RENTAL);
    assert.equal(row.driver_id, APP);
    assert.equal(row.status, "paid");
    assert.equal(row.stripe_invoice_number, "ABC-0001");
    assert.equal(row.stripe_receipt_url, "https://pay.stripe.com/receipts/test");
    assert.equal(row.stripe_hosted_invoice_url, "https://invoice.stripe.com/i/test");
    assert.equal(row.stripe_invoice_pdf_url, "https://pay.stripe.com/invoice/test/pdf");
    assert.equal(row.stripe_charge_id, "ch_1");
    assert.equal(row.payment_method, "card");
    assert.equal(row.stripe_paid_at, new Date(1794497023 * 1000).toISOString());
  });

  it("stores the invoice charge method and keeps card when the charge is only an id", async () => {
    const linkDb = fakeDb(rentalSeed);
    const link = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({
        id: "in_link",
        charge: { id: "ch_link", receipt_url: "https://pay.stripe.com/receipts/link", payment_method_details: { type: "cashapp" } },
      }) },
    }, linkDb);
    assert.equal(link.status, 200);
    assert.equal(linkDb._state.payments[0].payment_method, "cash_app");

    const idOnly = fakeDb(rentalSeed);
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({ id: "in_id_only", charge: "ch_only" }) },
    }, idOnly);
    assert.equal(res.status, 200);
    assert.equal(idOnly._state.payments[0].payment_method, "card");
  });

  it("fills a blank PaymentIntent method from the charge and does not replace one already set", async () => {
    const blank = "11111111-1111-4111-8111-111111111111";
    const kept = "22222222-2222-4222-8222-222222222222";
    const db = fakeDb({
      payments: [
        { id: blank, status: "paid", notified_status: "paid", amount: 50, payment_method: null, stripe_payment_intent_id: "pi_fee", stripe_receipt_url: null },
        { id: kept, status: "paid", notified_status: "paid", amount: 50, payment_method: "zelle", stripe_receipt_url: null },
      ],
    });
    const intent = {
      id: "pi_fee",
      amount: 5000,
      metadata: { paymentIds: `${blank},${kept}`, reason: "other" },
      latest_charge: { id: "ch_fee", receipt_url: null, payment_method_details: { type: "us_bank_account" } },
    };
    assert.equal((await postVerifiedPaymentWebhook({ type: "payment_intent.succeeded", data: { object: intent } }, db)).status, 200);
    const rows = Object.fromEntries(db._state.payments.map((row: Row) => [row.id, row]));
    assert.equal(rows[blank].payment_method, "ach");
    assert.equal(rows[blank].stripe_receipt_url, null);
    assert.equal(rows[blank].amount, 50);
    assert.equal(rows[blank].status, "paid");
    assert.equal(rows[kept].payment_method, "zelle");

    const replay = {
      ...intent,
      latest_charge: { id: "ch_fee", receipt_url: "https://pay.stripe.com/receipts/fee", payment_method_details: { type: "card" } },
    };
    assert.equal((await postVerifiedPaymentWebhook({ type: "payment_intent.succeeded", data: { object: replay } }, db)).status, 200);
    assert.equal(rows[blank].payment_method, "ach");
    assert.equal(rows[blank].stripe_receipt_url, "https://pay.stripe.com/receipts/fee");
    assert.equal(rows[kept].payment_method, "zelle");
    assert.equal(rows[kept].stripe_receipt_url, "https://pay.stripe.com/receipts/fee");
  });

  it("does not stamp stripe_paid_at or paid_date on a failed invoice", async () => {
    const db = fakeDb(rentalSeed);
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.payment_failed",
      data: { object: paidInvoice({
        id: "in_1UcS37GsNNO50lXbmWqL9CBh",
        number: "BUKZ1ZXD-0006",
        status: "open",
        amount_paid: 0,
        amount_due: 35000,
        created: 1763302948,
        status_transitions: { paid_at: null },
        charge: { id: "ch_failed", created: 1763302948, status: "failed", paid: false, receipt_url: null },
      }) },
    }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments.length, 1);
    const row = db._state.payments[0];
    assert.equal(row.status, "failed");
    assert.equal(row.stripe_invoice_id, "in_1UcS37GsNNO50lXbmWqL9CBh");
    assert.equal(row.stripe_paid_at, null);
    assert.equal(row.paid_date, null);
  });

  it("is idempotent on a second invoice.paid and a payment_succeeded replay", async () => {
    const db = fakeDb(rentalSeed);
    const ev = { type: "invoice.paid" as const, data: { object: paidInvoice() } };
    assert.equal((await postVerifiedPaymentWebhook(ev, db)).status, 200);
    assert.equal((await postVerifiedPaymentWebhook(ev, db)).status, 200);
    assert.equal((await postVerifiedPaymentWebhook({ type: "invoice.payment_succeeded", data: ev.data }, db)).status, 200);
    assert.equal(db._state.payments.length, 1);
    assert.equal(db._state.payments[0].stripe_invoice_id, "in_1Paid");
  });

  it("matches a renter by customer when the rental subscription has changed", async () => {
    const db = fakeDb({
      ...rentalSeed,
      rentals: [{ ...rentalSeed.rentals[0], stripe_subscription_id: "sub_current" }],
    });
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({ subscription: "sub_old" }) },
    }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments[0].rental_id, RENTAL);
    assert.equal(db._state.payments[0].stripe_subscription_id, "sub_old");
  });

  // Dec 15 2026: a paid invoice is never stored application-only (rental_id null); with no open
  // rental it goes to Unmatched Payments for staff (the collections trigger also failed on those rows).
  it("queues an application-only payment for staff without sending rental notices", async () => {
    const db = fakeDb({
      rentals: [],
      applications: [{ id: APP, stripe_customer_id: "cus_heather", email: "heather@example.com", full_name: "Heather Bell" }],
      payments: [],
      notifications: [],
    });
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({
        id: "in_heather",
        customer: "cus_heather",
        subscription: "sub_heather",
        number: "B2GPF4RB-0001",
        charge: { id: "py_heather", receipt_url: "https://pay.stripe.com/receipts/heather" },
      }) },
    }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments.length, 0);
    assert.deepEqual((db._state.unmatched_stripe_payments ?? []).map((r: Row) => r.stripe_invoice_id), ["in_heather"]);
    assert.equal((db._state.notifications ?? []).length, 0);
  });

  it("does not store a paid invoice that no rental or application can be tied to", async () => {
    // With Stripe auto-link (PR 360), an unknown invoice is warned about (and
    // reported by the daily Stripe Link Check) but never written as a row.
    const db = fakeDb({ rentals: [], applications: [], payments: [], notifications: [] });
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({ id: "in_unmatched", customer: "cus_unknown", subscription: "sub_unknown" }) },
    }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments.length, 0);
    assert.equal((db._state.notifications ?? []).length, 0);
  });

  it("queues a one-time invoice that names only an application (no open rental)", async () => {
    const db = fakeDb({
      rentals: [],
      applications: [{ id: "baa6dacd-fcfe-47b7-84a1-04952903f514", email: "js@example.com" }],
      payments: [],
      notifications: [],
    });
    const res = await postVerifiedPaymentWebhook({
      type: "invoice.paid",
      data: { object: paidInvoice({
        id: "in_1Uazl0",
        customer: "cus_james",
        subscription: null,
        parent: null,
        metadata: { application_id: "baa6dacd-fcfe-47b7-84a1-04952903f514" },
        number: "M5F0G0N6-0001",
      }) },
    }, db);
    assert.equal(res.status, 200);
    assert.equal(db._state.payments.length, 0);
    assert.deepEqual((db._state.unmatched_stripe_payments ?? []).map((r: Row) => r.stripe_invoice_id), ["in_1Uazl0"]);
    assert.equal((db._state.notifications ?? []).length, 0);
  });
});


// ---------------------------------------------------------------- outside checkouts (Dec 15 2026)
// A pickup checkout built by hand in Stripe (no rental metadata, subscription mode, $350 less a
// $50 Reservation Fee coupon) paid while the rental is still reserved. Shape copied from the real
// invoice with renter details replaced.
const RES_APP = "11111111-1111-4111-8111-111111111111";
const RES_RENTAL = "22222222-2222-4222-8222-222222222222";
const RES_RENTAL2 = "33333333-3333-4333-8333-333333333333";
const pickupInvoice = (over: Row = {}): Row => ({
  id: "in_pickup1", object: "invoice", number: "PICK-0001", status: "paid", billing_reason: "subscription_create",
  customer: "cus_pickup", customer_email: "renter@example.com", amount_paid: 30000, amount_due: 30000, subtotal: 35000, total: 30000,
  total_discount_amounts: [{ amount: 5000, discount: "di_1" }], created: 1797343556, currency: "usd",
  status_transitions: { paid_at: 1797343557 }, hosted_invoice_url: "https://invoice.stripe.com/i/test", invoice_pdf: "https://pay.stripe.com/invoice/test/pdf",
  parent: { type: "subscription_details", subscription_details: { metadata: { reason: "weekly_rent" }, subscription: "sub_pickup" } },
  lines: { data: [{ amount: 35000, metadata: {}, period: { start: 1797343556, end: 1797948356 }, price: { recurring: { interval: "week", interval_count: 1 } } }] },
  metadata: {},
  ...over,
});
const pickupStripe = {
  invoicePayments: { list: async () => ({ data: [{ status: "paid", payment: { type: "payment_intent", payment_intent: "pi_pickup" } }] }) },
  subscriptions: { retrieve: async () => ({ id: "sub_pickup", status: "active", metadata: {}, items: { data: [] } }) },
};
const reservedSeed = (rentals: Row[] = [{ id: RES_RENTAL, application_id: RES_APP, vehicle_id: VEHICLE, status: "reserved", start_date: "2026-12-15", stripe_customer_id: null, stripe_subscription_id: null }]) => ({
  rentals,
  applications: [{ id: RES_APP, email: "renter@example.com", full_name: "Test Renter", stripe_customer_id: "cus_pickup" }],
  payments: [{ id: "resfee", rental_id: RES_RENTAL, driver_id: RES_APP, type: "reservation", reason: "reservation_fee", amount: 50, status: "paid", stripe_payment_intent_id: "pi_resfee" }] as Row[],
  notifications: [] as Row[],
  unmatched_stripe_payments: [] as Row[],
});
const hush = async <T>(fn: () => Promise<T>): Promise<T> => {
  const w = console.warn, e = console.error, i = console.info;
  console.warn = () => {}; console.error = () => {}; console.info = () => {};
  try { return await fn(); } finally { console.warn = w; console.error = e; console.info = i; }
};
const deliver = (db: any, type: string, invoice: Row) => hush(() => postVerifiedPaymentWebhook({ type, data: { object: invoice } } as any, db as any, "live", { stripe: pickupStripe } as any));

describe("payments webhook: checkouts built outside the site", () => {
  it("a reserved rental with no metadata gets the Week 1 pickup balance, not an application-only row", async () => {
    const db = fakeDb(reservedSeed());
    const res = await deliver(db, "invoice.paid", pickupInvoice());
    assert.equal(res.status, 200);
    const row = db._state.payments.find((p: Row) => p.stripe_invoice_id === "in_pickup1");
    assert.ok(row, "payment row written");
    assert.equal(row.rental_id, RES_RENTAL);
    assert.equal(row.driver_id, RES_APP);
    assert.equal(row.vehicle_id, VEHICLE);
    assert.equal(row.type, "rent");
    assert.equal(row.reason, "Week 1 rent balance due at pickup (applied $50 reservation fee)");
    assert.equal(row.amount, 300);
    assert.equal(row.status, "paid");
    assert.equal(row.notified_status, "paid");
    assert.equal(row.paid_date, "2026-12-15");
    assert.equal(row.due_date, "2026-12-15");
    // Activation stays manual.
    assert.equal(db._state.rentals[0].status, "reserved");
    assert.equal(db._state.unmatched_stripe_payments.length, 0);
  });

  it("metadata rental_id picks the named rental when the renter has two open rentals", async () => {
    const db = fakeDb(reservedSeed([
      { id: RES_RENTAL, application_id: RES_APP, vehicle_id: VEHICLE, status: "reserved", start_date: "2026-12-15" },
      { id: RES_RENTAL2, application_id: RES_APP, vehicle_id: "veh-2", status: "reserved", start_date: "2026-12-20" },
    ]));
    const inv = pickupInvoice({ parent: { type: "subscription_details", subscription_details: { metadata: { rental_id: RES_RENTAL2 }, subscription: "sub_pickup" } } });
    assert.equal((await deliver(db, "invoice.paid", inv)).status, 200);
    const row = db._state.payments.find((p: Row) => p.stripe_invoice_id === "in_pickup1");
    assert.equal(row.rental_id, RES_RENTAL2);
    assert.equal(row.vehicle_id, "veh-2");
  });

  it("invoice.paid and invoice.payment_succeeded replays write one row", async () => {
    const db = fakeDb(reservedSeed());
    for (const type of ["invoice.paid", "invoice.payment_succeeded", "invoice.paid"]) {
      assert.equal((await deliver(db, type, pickupInvoice())).status, 200);
    }
    assert.equal(db._state.payments.filter((p: Row) => p.stripe_invoice_id === "in_pickup1").length, 1);
  });

  it("a replay against a row staff already recorded keeps its Stripe ids", async () => {
    const seed = reservedSeed();
    seed.payments.push({
      id: "staff", rental_id: RES_RENTAL, driver_id: RES_APP, type: "rent", amount: 300, status: "paid", notified_status: "paid",
      stripe_invoice_id: "in_pickup1", stripe_payment_intent_id: "pi_pickup", stripe_charge_id: "ch_pickup",
      stripe_receipt_url: "https://pay.stripe.com/receipts/x", stripe_invoice_number: null,
    });
    const db = fakeDb(seed);
    assert.equal((await deliver(db, "invoice.paid", pickupInvoice())).status, 200);
    const rows = db._state.payments.filter((p: Row) => p.stripe_invoice_id === "in_pickup1");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stripe_payment_intent_id, "pi_pickup");
    assert.equal(rows[0].stripe_charge_id, "ch_pickup");
    assert.equal(rows[0].stripe_receipt_url, "https://pay.stripe.com/receipts/x");
    // Empty columns are filled.
    assert.equal(rows[0].stripe_invoice_number, "PICK-0001");
    assert.equal(rows[0].status, "paid");
  });

  it("an existing row found by payment intent is filled, never duplicated", async () => {
    const seed = reservedSeed();
    seed.payments.push({ id: "byPi", rental_id: RES_RENTAL, driver_id: RES_APP, type: "rent", amount: 300, status: "paid", stripe_payment_intent_id: "pi_pickup", stripe_invoice_id: null });
    const db = fakeDb(seed);
    const inv = pickupInvoice({ payment_intent: "pi_pickup" });
    assert.equal((await deliver(db, "invoice.paid", inv)).status, 200);
    const rows = db._state.payments.filter((p: Row) => p.type === "rent");
    assert.equal(rows.length, 1);
  });

  it("normal site renewals on an active rental are unchanged", async () => {
    const db = fakeDb(rentalSeed);
    const res = await hush(() => postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: paidInvoice({ billing_reason: "subscription_cycle" }) } } as any, db as any, "live", { stripe: pickupStripe } as any));
    assert.equal(res.status, 200);
    const row = db._state.payments.find((p: Row) => p.stripe_invoice_id === "in_1Paid");
    assert.equal(row.rental_id, RENTAL);
    assert.equal(row.reason, "rent");
    assert.equal(row.status, "paid");
  });

  it("the first invoice on an active rental keeps the normal rent reason", async () => {
    const db = fakeDb(rentalSeed);
    await hush(() => postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: paidInvoice({ billing_reason: "subscription_create" }) } } as any, db as any, "live", { stripe: pickupStripe } as any));
    const row = db._state.payments.find((p: Row) => p.stripe_invoice_id === "in_1Paid");
    assert.equal(row.reason, "rent");
  });
});


describe("checkout built outside the site saves the renter's card", () => {
  it("stores the subscription card on the application and the reserved rental", async () => {
    const db = fakeDb({
      rentals: [{ id: RES_RENTAL, application_id: RES_APP, vehicle_id: VEHICLE, status: "reserved", start_date: "2026-12-15", stripe_customer_id: null, stripe_subscription_id: null, card_last4: null, stripe_payment_method_id: null }],
      applications: [{ id: RES_APP, email: "renter@example.com", full_name: "Test Renter", stripe_customer_id: "cus_pickup", card_last4: null, stripe_payment_method_id: "pm_old_fee" }],
      payments: [], notifications: [], unmatched_stripe_payments: [],
    });
    const stripe = {
      subscriptions: { retrieve: async () => ({ id: "sub_pickup", default_payment_method: { id: "pm_sub", card: { brand: "visa", last4: "9851", exp_month: 4, exp_year: 2029 } } }) },
    };
    const session = { id: "cs_pickup", object: "checkout.session", mode: "subscription", status: "complete", payment_status: "paid", customer: "cus_pickup", subscription: "sub_pickup", metadata: { reason: "pickup_balance" }, client_reference_id: null };
    const res = await hush(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: session } } as any, db as any, "live", { stripe } as any));
    assert.equal(res.status, 200);
    const app = db._state.applications[0];
    assert.equal(app.card_last4, "9851");
    assert.equal(app.card_brand, "visa");
    assert.equal(app.stripe_payment_method_id, "pm_sub");
    const rental = db._state.rentals[0];
    assert.equal(rental.card_last4, "9851");
    assert.equal(rental.stripe_subscription_id, "sub_pickup");
    assert.equal(rental.status, "reserved");
  });
});

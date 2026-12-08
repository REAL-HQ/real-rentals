// An invoice marked paid out of band for a week already paid another way is closed
// against that paid row, never recorded a second time (Damon, Dec 2026).
// Run: bun test scripts/invoice-out-of-band.test.ts
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
// This file replaces fetch with a fake email provider and the database with an in-memory one, so the real
// templates may run against them. The guard still refuses if fetch is ever the real network.
process.env.ALLOW_TEST_EMAIL_SEND = "1";
import { describe, expect, mock, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
process.env.RESEND_API_KEY ??= "test-key";
// Every email goes through fetch to Resend: record it, never send. Anything else is refused.
const sentEmails: any[] = [];
globalThis.fetch = (async (url: any, init: any) => {
  if (String(url).includes("api.resend.com")) { sentEmails.push(JSON.parse(String(init?.body ?? "{}"))); return new Response(JSON.stringify({ id: "em_test" }), { status: 200 }); }
  throw new Error(`network refused in test: ${url}`);
}) as any;
import { invoiceDayCovered, outOfBandFromInvoicePayments, outOfBandFromPayload } from "../src/lib/invoice-out-of-band";

const APP = "11111111-1111-4111-8111-111111111111";
const RENTAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
type Row = Record<string, any>;

function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  const orPredicate = (expr: string) => {
    const parts = expr.split(",").map((p) => p.trim());
    return (row: Row) => parts.some((p) => {
      const [col, op, ...rest] = p.split(".");
      const val = rest.join(".");
      if (op === "is" && val === "null") return row[col] == null;
      if (op === "neq") return String(row[col] ?? "") !== val;
      if (op === "eq") return String(row[col] ?? "") === val;
      if (op === "lt") return String(row[col] ?? "") < val;
      throw new Error(`fakeDb: unsupported or() clause ${p}`);
    });
  };
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let inserted: Row | Row[] | null = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; inserted = r; return b; },
      upsert(r: Row) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      or(expr: string) { filters.push(orPredicate(expr)); return b; },
      gte() { return b; }, lte() { return b; }, gt() { return b; }, is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      limit() { return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const match = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const incoming = Array.isArray(inserted) ? inserted : [inserted];
        if (table === "payments" && incoming.some((r) => r?.stripe_invoice_id && state.payments.some((p) => p.stripe_invoice_id === r.stripe_invoice_id))) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const rows = incoming.map((r) => ({ id: `gen-${nextId++}`, ...r }));
        state[table].push(...rows);
        return { data: single ? rows[0] : rows, error: null };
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
  return { from, rpc: async () => ({ data: null, error: null }), _state: state };
}

// The email module reads its Automations switches through the shared admin client: point it at
// the current test database, as held-payment-notices.test.ts does.
let currentDb: any = null;
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: (t: string) => currentDb.from(t), rpc: (...a: any[]) => currentDb.rpc(...a) } }));
const { postVerifiedPaymentWebhook: post } = await import("../src/routes/api/public/payments/webhook.ts");
const postVerifiedPaymentWebhook = (ev: any, db: any, env: any, deps: any) => { currentDb = db; return post(ev, db, env, deps); };

// Real out-of-band invoice payments (GET /v1/invoice_payments?invoice=in_1UiD9R..., Dec 5 2026):
// the external payment is a paid payment_record; the cancelled card retry stays in the list.
const realOobPayments = (inv: string) => [
  { id: "inpay_1UjAqY", object: "invoice_payment", amount_paid: 5000, invoice: inv, payment: { payment_record: "pr_65VsYn", type: "payment_record" }, status: "paid" },
  { id: "inpay_1UiE5s", object: "invoice_payment", amount_paid: null, invoice: inv, payment: { payment_intent: "pi_3UiE5r", type: "payment_intent" }, status: "canceled" },
];
const cardPayments = (inv: string) => [{ id: "inpay_card", invoice: inv, payment: { payment_intent: "pi_card", type: "payment_intent" }, status: "paid" }];
const stripeWith = (byInvoice: (id: string) => any[]) => ({
  invoicePayments: { list: async (q: any) => ({ data: byInvoice(String(q?.invoice)) }) },
  subscriptions: { retrieve: async () => ({}) },
});
const et = (iso: string) => Math.floor(Date.parse(iso) / 1000);

// Regina, Dec 4 2026: daily plan $50/day. $100 Payment Link row due Dec 2 pays Dec 2 and Dec 3.
const INV_DEC2 = "in_1UiD9RGsNNO50lXbd85Pl8pV";
const INV_DEC3 = "in_1UiZdmGsNNO50lXbdMDhLPM7";
const INV_DEC4 = "in_1Uiw6JGsNNO50lXbnRjVye32";
function regina(extra: Row[] = []) {
  return {
    app_settings: [{ key: "daily_rent_plans", value: { [RENTAL]: { dailyRate: 50, startsOn: "2026-12-02" } } }],
    rentals: [{
      id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", weekly_rate: 350, stripe_subscription_id: "sub_daily",
      next_payment_due: "2026-12-05", payment_status: "past_due", autopay_active: true, start_date: "2026-11-01",
      applications: { email: "renter@example.com", phone: null, full_name: "Test Renter", card_brand: "visa", card_last4: "4242" },
      vehicles: { license_plate: "TEST01" },
    }],
    applications: [{ id: APP, email: "renter@example.com", phone: null, full_name: "Test Renter" }],
    payments: [
      { id: "5b02a3c8", rental_id: RENTAL, driver_id: APP, type: "rent", reason: "REAL RENTALS rent: $100 for Dec 2 and Dec 3 2026", status: "paid", amount: 100, balance_due: 0, late_fees: 0, due_date: "2026-12-02", paid_date: "2026-12-04", stripe_invoice_id: null, stripe_payment_intent_id: "pi_3Uj8Us", notified_status: "paid" },
      { id: "a0514f8b", rental_id: RENTAL, driver_id: APP, type: "rent", reason: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-02", paid_date: null, stripe_invoice_id: INV_DEC2, notified_status: "failed:a0001", failure_reason: "Daily rent charge failed" },
      { id: "f65fff97", rental_id: RENTAL, driver_id: APP, type: "rent", reason: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-04", paid_date: null, stripe_invoice_id: INV_DEC4, notified_status: "failed:a0001", failure_reason: "Daily rent charge failed" },
      ...extra,
    ],
    notifications: [],
  };
}
// Payloads as the events carry them: no payments list, no charge, no paid_out_of_band.
const dailyInvoice = (id: string, number: string, createdIso: string, over: Row = {}): Row => ({
  id, number, object: "invoice", status: "paid", amount_due: 5000, amount_paid: 5000, amount_remaining: 0,
  billing_reason: "subscription_cycle", customer: "cus_regina", subscription: "sub_daily", created: et(createdIso),
  period_start: et(createdIso) - 86400, period_end: et(createdIso),
  lines: { data: [{ amount: 5000, description: "1 × REAL RENTALS Daily Rent (at $50.00 / day)", price: { recurring: { interval: "day", interval_count: 1 } }, plan: { interval: "day", interval_count: 1 } }] },
  ...over,
});
const DEC2 = dailyInvoice(INV_DEC2, "BUKZ1ZXD-0009", "2026-12-02T05:00:48Z");
const DEC3 = dailyInvoice(INV_DEC3, "BUKZ1ZXD-0011", "2026-12-03T05:01:38Z", { collection_method: "send_invoice" });
const NIGHT = new Date("2026-12-05T04:47:00Z"); // 11:47 PM ET Dec 4
const event = (inv: Row) => ({ type: "invoice.paid", data: { object: inv } });
const quietErrors = async (fn: () => Promise<unknown>) => { const e = console.error; console.error = process.env.SHOW_ERR ? e : () => {}; try { await fn(); } finally { console.error = e; } };

describe("out-of-band detection matches the real Stripe shape", () => {
  test("paid payment record + cancelled card attempt is out of band", () => {
    expect(outOfBandFromInvoicePayments(realOobPayments(INV_DEC2))).toBe(true);
    expect(outOfBandFromPayload({ ...DEC2, payments: { data: realOobPayments(INV_DEC2) } })).toBe(true);
  });
  test("a paid card payment is not; nothing paid is not; the bare event payload does not say", () => {
    expect(outOfBandFromInvoicePayments(cardPayments("x"))).toBe(false);
    expect(outOfBandFromInvoicePayments([{ ...realOobPayments("x")[1] }])).toBe(false);
    expect(outOfBandFromInvoicePayments([])).toBe(false);
    expect(outOfBandFromPayload(DEC2)).toBeNull();
    expect(outOfBandFromPayload({ paid_out_of_band: true })).toBe(true);
  });
  test("a $100 daily row due Dec 2 covers Dec 2 and Dec 3, not Dec 4", () => {
    const payments = [{ type: "rent", status: "paid", amount: 100, dueDate: "2026-12-02", paidDate: "2026-12-04" } as any];
    const plan = { dailyRate: 50, startsOn: "2026-11-21" };
    for (const [d, want] of [["2026-12-02", true], ["2026-12-03", true], ["2026-12-04", false]] as const) {
      expect(invoiceDayCovered({ invoiceId: "in_x", invoiceDue: d, amount: 50, payments, dailyPlan: plan })).toBe(want);
    }
    // The invoice's own row never covers it.
    expect(invoiceDayCovered({ invoiceId: "in_x", invoiceDue: "2026-12-05", amount: 50, payments: [{ type: "rent", status: "paid", amount: 50, dueDate: "2026-12-05", stripeInvoiceId: "in_x" } as any], dailyPlan: plan })).toBe(false);
  });
  test("weekly: a paid Payment Link row for the week covers it", () => {
    expect(invoiceDayCovered({ invoiceId: "in_w", invoiceDue: "2026-12-03", amount: 350, payments: [{ type: "rent", status: "paid", amount: 350, dueDate: "2026-12-03" } as any] })).toBe(true);
    expect(invoiceDayCovered({ invoiceId: "in_w", invoiceDue: "2026-12-03", amount: 350, payments: [{ type: "rent", status: "refunded", amount: 350, dueDate: "2026-12-03" } as any] })).toBe(false);
  });
});

describe("Regina, Dec 4 2026: BUKZ1ZXD-0009 and -0011 marked paid with an external payment", () => {
  test("no receipt, no second paid row, the failed Dec 2 row is voided, Dec 4 keeps her Past Due", async () => {
    sentEmails.length = 0;
    const db = fakeDb(regina());
    const deps = { stripe: stripeWith(realOobPayments), now: NIGHT };
    await quietErrors(async () => {
      expect((await postVerifiedPaymentWebhook(event(DEC2), db, "live", deps)).status).toBe(200);
      expect((await postVerifiedPaymentWebhook(event(DEC3), db, "live", deps)).status).toBe(200);
      // invoice.payment_succeeded fires too: still nothing.
      expect((await postVerifiedPaymentWebhook({ type: "invoice.payment_succeeded", data: { object: DEC2 } }, db, "live", deps)).status).toBe(200);
    });
    const rows = db._state.payments;
    expect(sentEmails.length).toBe(0);
    expect(rows.find((r) => r.id === "a0514f8b")).toMatchObject({ status: "void", balance_due: 0 });
    const dec3 = rows.filter((r) => r.stripe_invoice_id === INV_DEC3);
    expect(dec3.length).toBe(1);
    expect(dec3[0]).toMatchObject({ status: "void", balance_due: 0, due_date: "2026-12-03" });
    expect(rows.filter((r) => r.type === "rent" && r.status === "paid").map((r) => r.id)).toEqual(["5b02a3c8"]);
    expect(rows.find((r) => r.id === "f65fff97")!.status).toBe("failed");
    expect(db._state.rentals[0].payment_status).toBe("past_due");
  });

  test("an out-of-band invoice for a day nothing else paid: paid row, still no receipt, status from the ledger", async () => {
    sentEmails.length = 0;
    const db = fakeDb(regina());
    // Dec 4 marked paid outside Stripe (e.g. cash): that is real money for Dec 4.
    const DEC4 = dailyInvoice(INV_DEC4, "BUKZ1ZXD-0012", "2026-12-04T05:01:00Z");
    await quietErrors(async () => { await postVerifiedPaymentWebhook(event(DEC4), db, "live", { stripe: stripeWith(realOobPayments), now: NIGHT }); });
    expect(db._state.payments.find((r) => r.id === "f65fff97")!.status).toBe("paid");
    expect(sentEmails.length).toBe(0);
    // Dec 2's failed row is covered by the $100 row, so the ledger owes nothing: Current.
    expect(db._state.rentals[0].payment_status).toBe("current");
  });

  test("an out-of-band invoice with another day truly unpaid keeps Past Due", async () => {
    const db = fakeDb(regina([
      { id: "dec5", rental_id: RENTAL, driver_id: APP, type: "rent", reason: "rent", status: "failed", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-05", stripe_invoice_id: "in_dec5" },
    ]));
    const DEC4 = dailyInvoice(INV_DEC4, "BUKZ1ZXD-0012", "2026-12-04T05:01:00Z");
    await quietErrors(async () => { await postVerifiedPaymentWebhook(event(DEC4), db, "live", { stripe: stripeWith(realOobPayments), now: new Date("2026-12-05T18:00:00Z") }); });
    expect(db._state.payments.find((r) => r.id === "f65fff97")!.status).toBe("paid");
    expect(db._state.rentals[0].payment_status).toBe("past_due");
  });

  test("control: the same invoice paid by card still records and sends the receipt", async () => {
    sentEmails.length = 0;
    const db = fakeDb(regina());
    const DEC4 = dailyInvoice(INV_DEC4, "BUKZ1ZXD-0012", "2026-12-04T05:01:00Z");
    await quietErrors(async () => { await postVerifiedPaymentWebhook(event(DEC4), db, "live", { stripe: stripeWith(cardPayments), now: NIGHT }); });
    expect(db._state.payments.find((r) => r.id === "f65fff97")!.status).toBe("paid");
    expect(sentEmails.length).toBeGreaterThan(0);
  });

  test("an unreadable Stripe lookup falls back to the old path (never fails the event)", async () => {
    const db = fakeDb(regina());
    const stripe = { invoicePayments: { list: async () => { throw new Error("boom"); } }, subscriptions: { retrieve: async () => ({}) } };
    let status = 0;
    await quietErrors(async () => { status = (await postVerifiedPaymentWebhook(event(DEC3), db, "live", { stripe, now: NIGHT })).status; });
    expect(status).toBe(200);
    expect(db._state.payments.some((r) => r.stripe_invoice_id === INV_DEC3)).toBe(true);
  });
});

describe("weekly: out-of-band invoice for a week paid by a Payment Link (Damon's case)", () => {
  test("closed as void, one paid row, no receipt", async () => {
    sentEmails.length = 0;
    const seed = regina();
    seed.app_settings = [];
    seed.rentals[0].stripe_subscription_id = "sub_week";
    seed.payments = [{ id: "link-week", rental_id: RENTAL, driver_id: APP, type: "rent", status: "paid", amount: 350, balance_due: 0, due_date: "2026-12-03", paid_date: "2026-12-03", stripe_invoice_id: null }];
    const db = fakeDb(seed);
    const inv = { id: "in_week", object: "invoice", status: "paid", amount_due: 35000, amount_paid: 35000, billing_reason: "subscription_cycle", customer: "cus_d", subscription: "sub_week", created: et("2026-12-03T17:00:00Z"), period_start: et("2026-11-26T17:00:00Z"), period_end: et("2026-12-03T17:00:00Z") };
    await quietErrors(async () => { await postVerifiedPaymentWebhook(event(inv), db, "live", { stripe: stripeWith(realOobPayments), now: NIGHT }); });
    expect(db._state.payments.filter((r) => r.status === "paid").length).toBe(1);
    expect(db._state.payments.find((r) => r.stripe_invoice_id === "in_week")).toMatchObject({ status: "void" });
    expect(sentEmails.length).toBe(0);
  });
});

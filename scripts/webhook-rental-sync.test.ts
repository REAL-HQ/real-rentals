// Webhook rental sync: payment_intent.succeeded before invoice.paid, duplicates,
// forward-only next_payment_due, and late-fee add-on invoices.
// Run: bun test scripts/webhook-rental-sync.test.ts
import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
// This file replaces fetch with a fake email provider and the database with an in-memory one, so the real
// templates may run against them. The guard still refuses if fetch is ever the real network.
process.env.ALLOW_TEST_EMAIL_SEND = "1";
import { beforeEach, describe, expect, mock, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
process.env.RESEND_API_KEY = "test-only";

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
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
        if (op === "eq") return String(row[col] ?? "") === val;
        if (op === "lt") return row[col] != null && String(row[col]) < val;
        throw new Error(`fakeDb: unsupported or() clause ${p}`);
      });
  };
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" | "upsert" = "select";
    let upsertOpts: any = null;
    let patch: Row | null = null;
    let inserted: Row | null = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      upsert(r: Row, o: any) { op = "upsert"; inserted = r; upsertOpts = o; return b; },
      lt(c: string, v: any) { filters.push((r) => r[c] < v); return b; },
      gt(c: string, v: any) { filters.push((r) => r[c] > v); return b; },
      gte(c: string, v: any) { filters.push((r) => r[c] >= v); return b; },
      lte(c: string, v: any) { filters.push((r) => r[c] <= v); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      or(expr: string) { filters.push(orPredicate(expr)); return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      limit() { return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const match = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "upsert") {
        const keys = String(upsertOpts?.onConflict ?? "id").split(",");
        const dup = state[table].find((r) => keys.every((k) => r[k] === (inserted as Row)[k]));
        if (dup) {
          if (table === "app_settings") Object.assign(dup, inserted);
          return { data: [], error: null };
        }
        state[table].push({ id: `gen-${nextId++}`, ...inserted });
        return { data: [], error: null };
      }
      if (op === "insert") {
        if (table === "payments" && (inserted as Row).stripe_invoice_id && state[table].some((r) => r.stripe_invoice_id === (inserted as Row).stripe_invoice_id))
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        const row = { id: `gen-${nextId++}`, ...inserted };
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
  return { from, rpc: () => Promise.resolve({ data: null, error: null }), _state: state };
}

let db: any;
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: (t: string) => db.from(t), rpc: (...a: any[]) => db.rpc(...a) } }));
const mails: { subject: string; to: string; html: string }[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  if (String(url).includes("resend")) {
    const body = JSON.parse(init.body);
    mails.push({ subject: String(body.subject ?? ""), to: [body.to].flat().join(","), html: String(body.html ?? "") + String(body.text ?? "") });
  }
  return new Response(JSON.stringify({ id: "re_" + mails.length }), { status: 200 });
};


const { postVerifiedPaymentWebhook } = await import("../src/routes/api/public/payments/webhook.ts");
const { forwardOnlyNextDue } = await import("../src/lib/webhook-rental-sync.ts");

const RENTAL = "d8fbb519-db84-4b33-8669-7c62474d6bfd";
const ROW = "11111111-1111-4111-8111-111111111111";
const DAY = 86400;
const NOV30 = Date.UTC(2026, 10, 30, 13, 5) / 1000;

const dailyLine = (start: number) => ({ amount: 5000, price: { unit_amount: 5000, recurring: { interval: "day", interval_count: 1 } }, period: { start, end: start + DAY } });
const weeklyLine = (start: number) => ({ amount: 35000, price: { unit_amount: 35000, recurring: { interval: "week", interval_count: 1 } }, period: { start, end: start + 7 * DAY } });
const dailyInvoice = (over: Row = {}): Row => ({
  id: "in_daily_1", subscription: "sub_x", customer: "cus_x", status: "paid", billing_reason: "subscription_cycle",
  amount_due: 5000, amount_paid: 5000, total: 5000, created: NOV30, period_start: NOV30 - DAY, period_end: NOV30,
  payment_intent: "pi_daily_1", lines: { data: [dailyLine(NOV30)] }, ...over,
});
const weeklyInvoice = (over: Row = {}): Row => ({
  id: "in_week_1", subscription: "sub_x", customer: "cus_x", status: "paid", billing_reason: "subscription_cycle",
  amount_due: 35000, amount_paid: 35000, total: 35000, created: NOV30, period_start: NOV30 - 7 * DAY, period_end: NOV30,
  payment_intent: "pi_week_1", lines: { data: [weeklyLine(NOV30)] }, ...over,
});

function seed(rental: Row = {}, row: Row = {}, plans: Row = {}) {
  db = fakeDb({
    payments: [{
      id: ROW, rental_id: RENTAL, driver_id: "app1", vehicle_id: "veh1", type: "rent", reason: "rent",
      status: "failed", amount: 50, late_fees: 0, balance_due: 50, due_date: "2026-11-30", paid_date: null,
      failure_reason: "Daily rent charge failed", notified_status: "failed:a0001",
      stripe_invoice_id: "in_daily_1", stripe_subscription_id: "sub_x", stripe_payment_intent_id: "pi_daily_1",
      ...row,
    }],
    notifications: [],
    rentals: [{
      id: RENTAL, application_id: "app1", vehicle_id: "veh1", status: "active", weekly_rate: 350,
      next_payment_due: "2026-11-30", payment_status: "past_due", stripe_subscription_id: "sub_x", stripe_customer_id: "cus_x", autopay_active: true,
      start_date: "2026-11-30",
      applications: { email: "renter@example.com", full_name: "Regina" },
      ...rental,
    }],
    app_settings: [{ key: "daily_rent_plans", value: plans }],
  });
}
const rental = () => db._state.rentals[0] as Row;
const payments = () => db._state.payments as Row[];

const invoices: Record<string, Row> = {};
const intentInvoice: Record<string, string> = {};
const stripe = {
  invoices: { retrieve: async (id: string) => { if (!invoices[id]) throw new Error("no invoice " + id); return invoices[id]; } },
  invoicePayments: { list: async (q: any) => { const pi = q?.payment?.payment_intent; const inv = pi ? intentInvoice[pi] : null; return { data: inv ? [{ status: "paid", invoice: inv, payment: { payment_intent: pi } }] : [] }; } },
  charges: { retrieve: async (id: string) => ({ id, receipt_url: null }) },
};
const deps = { stripe, now: new Date("2026-12-01T15:00:00Z") };
const post = (type: string, object: Row) => postVerifiedPaymentWebhook({ type, created: Math.floor(Date.parse("2026-11-30T14:00:00Z") / 1000), data: { object } }, db, "live", deps);
const piEvent = (id: string, paymentIds = ROW) => ({ id, object: "payment_intent", amount: 5000, amount_received: 5000, status: "succeeded", metadata: { rentalId: RENTAL, reason: "rent", paymentIds } });

describe("rental sync when payment_intent.succeeded beats invoice.paid", () => {
  test("daily: intent first, then invoice.paid, moves next_payment_due to the next day and refreshes status", async () => {
    seed({}, {}, { [RENTAL]: { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } });
    invoices["in_daily_1"] = dailyInvoice();
    expect((await post("payment_intent.succeeded", piEvent("pi_daily_1"))).status).toBe(200);
    expect(payments()[0].status).toBe("paid");
    expect(rental().next_payment_due).toBe("2026-12-01");
    expect(rental().payment_status).toBe("current");
    expect((await post("invoice.paid", dailyInvoice())).status).toBe(200);
    expect(rental().next_payment_due).toBe("2026-12-01");
    expect(rental().payment_status).toBe("current");
    expect(payments()).toHaveLength(1);
  });

  test("daily: invoice.paid first, then the intent, gives the same result", async () => {
    seed({}, {}, { [RENTAL]: { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } });
    invoices["in_daily_1"] = dailyInvoice();
    expect((await post("invoice.paid", dailyInvoice())).status).toBe(200);
    expect(rental().next_payment_due).toBe("2026-12-01");
    expect((await post("payment_intent.succeeded", piEvent("pi_daily_1"))).status).toBe(200);
    expect(rental().next_payment_due).toBe("2026-12-01");
    expect(rental().payment_status).toBe("current");
    expect(payments()).toHaveLength(1);
  });

  test("duplicate deliveries of both events change nothing more", async () => {
    seed({}, {}, { [RENTAL]: { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } });
    invoices["in_daily_1"] = dailyInvoice();
    for (let i = 0; i < 2; i++) {
      await post("payment_intent.succeeded", piEvent("pi_daily_1"));
      await post("invoice.paid", dailyInvoice());
      await post("invoice.payment_succeeded", dailyInvoice());
    }
    expect(rental().next_payment_due).toBe("2026-12-01");
    expect(payments()).toHaveLength(1);
    expect(payments()[0].status).toBe("paid");
  });

  test("forward only: an older day's paid invoice never moves a later next_payment_due back", async () => {
    seed({ next_payment_due: "2026-12-05" }, { status: "paid", paid_date: "2026-11-30", balance_due: 0, notified_status: "paid" }, { [RENTAL]: { dailyRate: 50, startsOn: "2026-11-30", endsOn: null } });
    invoices["in_daily_1"] = dailyInvoice();
    await post("invoice.paid", dailyInvoice());
    await post("payment_intent.succeeded", piEvent("pi_daily_1"));
    expect(rental().next_payment_due).toBe("2026-12-05");
  });

  test("weekly: intent first, then invoice.paid, moves next_payment_due to period end + 7", async () => {
    seed({ next_payment_due: "2026-11-30" }, { amount: 350, balance_due: 350, stripe_invoice_id: "in_week_1", stripe_payment_intent_id: "pi_week_1", failure_reason: "Weekly rent charge failed" });
    invoices["in_week_1"] = weeklyInvoice();
    await post("payment_intent.succeeded", { ...piEvent("pi_week_1"), amount: 35000 });
    expect(payments()[0].status).toBe("paid");
    expect(rental().next_payment_due).toBe("2026-12-07");
    await post("invoice.paid", weeklyInvoice());
    expect(rental().next_payment_due).toBe("2026-12-07");
    expect(payments()).toHaveLength(1);
  });
});

describe("late-fee add-on invoice", () => {
  const HEATHER = "36973513-480e-4423-8129-2e37324ac455";
  const TARGET = "400fe56c-8830-4eee-b57d-c689352134d9";
  const addon = (over: Row = {}): Row => ({
    id: "in_late_addon", number: "B2GPF4RB-0005", customer: "cus_h", status: "paid", billing_reason: "manual",
    amount_due: 10000, amount_paid: 10000, total: 10000, created: Date.UTC(2026, 11, 31, 1, 49) / 1000,
    payment_intent: "pi_late_addon",
    metadata: { reason: "late_fee_addon", rental_id: HEATHER, due_date: "2026-11-17", through_date: "2026-11-19" },
    lines: { data: [
      { amount: 5000, description: "Late Fee Nov 19, 2026", metadata: { reason: "late_fee_addon", payment_row: TARGET, rental_id: HEATHER, due_date: "2026-11-17" } },
      { amount: 5000, description: "Late Fee Nov 18, 2026", metadata: { reason: "late_fee_addon", payment_row: TARGET, rental_id: HEATHER, due_date: "2026-11-17" } },
    ] },
    status_transitions: { paid_at: Date.UTC(2026, 11, 31, 15, 0) / 1000 },
    ...over,
  });
  const seedHeather = () => {
    db = fakeDb({
      payments: [{ id: TARGET, rental_id: HEATHER, driver_id: "app_h", vehicle_id: "veh_h", type: "rent", reason: "rent", status: "collections", amount: 350, late_fees: 100, balance_due: 450, due_date: "2026-11-17", notes: null, stripe_invoice_id: "in_rent_h" }],
      notifications: [],
      rentals: [{ id: HEATHER, application_id: "app_h", vehicle_id: "veh_h", status: "closed", weekly_rate: 350, next_payment_due: "2026-11-17", payment_status: "past_due", stripe_customer_id: "cus_h" }],
      app_settings: [],
    });
  };
  const check = () => {
    const rows = payments();
    expect(rows.filter((p) => p.type === "rent")).toHaveLength(1);
    const fees = rows.filter((p) => p.type === "late_fee");
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ rental_id: HEATHER, status: "paid", amount: 100, stripe_invoice_id: "in_late_addon" });
    const target = rows.find((p) => p.id === TARGET)!;
    expect(Number(target.late_fees)).toBe(0);
    expect(Number(target.balance_due)).toBe(350);
    expect(target.status).toBe("collections");
    // Collected counts each paid row once: the late_fee row's $100, nothing on the unpaid rent row.
    const collected = rows.reduce((s, p) => s + (p.status === "paid" ? (p.type === "late_fee" ? Number(p.amount) : Number(p.amount) + Number(p.late_fees)) : 0), 0);
    expect(collected).toBe(100);
  };

  test("invoice.paid records one paid late_fee row and lowers the rent row's late_fees, once", async () => {
    seedHeather();
    expect((await post("invoice.paid", addon())).status).toBe(200);
    check();
    await post("invoice.paid", addon());
    await post("invoice.payment_succeeded", addon());
    check();
  });

  test("payment intent first, then invoice.paid, records it once", async () => {
    seedHeather();
    invoices["in_late_addon"] = addon();
    intentInvoice["pi_late_addon"] = "in_late_addon";
    await post("payment_intent.succeeded", { id: "pi_late_addon", object: "payment_intent", amount: 10000, status: "succeeded", metadata: {} });
    check();
    await post("invoice.paid", addon());
    check();
  });

  test("invoice.paid first, then the payment intent, records it once", async () => {
    seedHeather();
    invoices["in_late_addon"] = addon();
    intentInvoice["pi_late_addon"] = "in_late_addon";
    await post("invoice.paid", addon());
    await post("payment_intent.succeeded", { id: "pi_late_addon", object: "payment_intent", amount: 10000, status: "succeeded", metadata: {} });
    check();
  });
});

describe("pure helpers", () => {
  test("forwardOnlyNextDue never goes backward", () => {
    expect(forwardOnlyNextDue("2026-12-05", "2026-12-01")).toBeNull();
    expect(forwardOnlyNextDue("2026-12-01", "2026-12-01")).toBeNull();
    expect(forwardOnlyNextDue("2026-11-30", "2026-12-01")).toBe("2026-12-01");
    expect(forwardOnlyNextDue(null, "2026-12-01")).toBe("2026-12-01");
  });
});

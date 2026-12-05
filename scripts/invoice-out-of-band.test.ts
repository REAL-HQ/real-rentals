// An invoice marked paid out of band for a week already paid another way is closed
// against that paid row, never recorded a second time (Damon, Dec 2026).
// Run: bun test scripts/invoice-out-of-band.test.ts
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
import { outOfBandFromInvoicePayments, outOfBandFromPayload, paidRowCoveringInvoice, sameBilledPeriod } from "../src/lib/invoice-out-of-band";
import { postVerifiedPaymentWebhook } from "../src/routes/api/public/payments/webhook";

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

// 2026-12-03 12:00 PM ET
const CREATED = Math.floor(Date.parse("2026-12-03T17:00:00Z") / 1000);
const seed = (payments: Row[]) => ({
  app_settings: [],
  rentals: [{ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", stripe_subscription_id: "sub_live", next_payment_due: "2026-12-10", payment_status: "current" }],
  applications: [{ id: APP, email: "renter@example.com", phone: null, full_name: "Test Renter" }],
  payments,
  notifications: [],
});
const paidWeek: Row = { id: "paid-week-1", rental_id: RENTAL, type: "rent", status: "paid", amount: 350, balance_due: 0, due_date: "2026-12-03", paid_date: "2026-12-03", stripe_invoice_id: null };
const invoice = (over: Row = {}): Row => ({
  id: "in_oob", subscription: "sub_live", customer: "cus_1", status: "paid", amount_due: 35000, amount_paid: 35000,
  attempt_count: 0, created: CREATED, period_start: CREATED - 7 * 86400, period_end: CREATED, ...over,
});
const stripeWith = (data: any[]) => ({ invoicePayments: { list: async () => ({ data }) }, subscriptions: { retrieve: async () => ({}) } });
const recordPayment = { payment: { type: "payment_record", payment_record: "pr_1" } };
const cardPayment = { payment: { type: "payment_intent", payment_intent: "pi_1" } };
const event = (inv: Row) => ({ type: "invoice.paid", data: { object: inv } });

describe("out-of-band helpers", () => {
  test("payload and invoice payments", () => {
    expect(outOfBandFromPayload({ paid_out_of_band: true })).toBe(true);
    expect(outOfBandFromPayload({})).toBeNull();
    expect(outOfBandFromInvoicePayments([recordPayment])).toBe(true);
    expect(outOfBandFromInvoicePayments([cardPayment])).toBe(false);
    expect(outOfBandFromInvoicePayments([recordPayment, cardPayment])).toBe(false);
    expect(outOfBandFromInvoicePayments([])).toBe(false);
  });
  test("same billed period: weekly within two days, daily the same day", () => {
    expect(sameBilledPeriod("2026-12-03", "2026-12-04", "weekly")).toBe(true);
    expect(sameBilledPeriod("2026-11-26", "2026-12-03", "weekly")).toBe(false);
    expect(sameBilledPeriod("2026-12-03", "2026-12-04", "daily")).toBe(false);
  });
  test("a refunded, other-type or same-invoice row does not cover", () => {
    const args = { invoiceId: "in_x", invoiceDue: "2026-12-03", cadence: "weekly" as const };
    expect(paidRowCoveringInvoice([{ ...paidWeek, status: "refunded" }], args)).toBeNull();
    expect(paidRowCoveringInvoice([{ ...paidWeek, type: "toll" }], args)).toBeNull();
    expect(paidRowCoveringInvoice([{ ...paidWeek, stripe_invoice_id: "in_x" }], args)).toBeNull();
    expect(paidRowCoveringInvoice([paidWeek], args)?.id).toBe("paid-week-1");
  });
});

describe("webhook: out-of-band invoice for an already-paid week", () => {
  test("no second paid row, no receipt, rental untouched", async () => {
    const db = fakeDb(seed([paidWeek]));
    const res = await postVerifiedPaymentWebhook(event(invoice()), db, "live", { stripe: stripeWith([recordPayment]) });
    expect(res.status).toBe(200);
    const rows = db._state.payments;
    expect(rows.filter((r) => r.status === "paid").length).toBe(1);
    const mine = rows.find((r) => r.stripe_invoice_id === "in_oob")!;
    expect(mine).toMatchObject({ status: "void", balance_due: 0, rental_id: RENTAL });
    expect(db._state.rentals[0].next_payment_due).toBe("2026-12-10");
    expect(db._state.notifications.length).toBe(0);
  });
  test("an existing pending row for the invoice is voided, not paid; a replay changes nothing", async () => {
    const db = fakeDb(seed([paidWeek, { id: "own", rental_id: RENTAL, type: "rent", status: "pending", amount: 350, balance_due: 350, due_date: "2026-12-03", stripe_invoice_id: "in_oob" }]));
    const deps = { stripe: stripeWith([recordPayment]) };
    await postVerifiedPaymentWebhook(event(invoice()), db, "live", deps);
    expect(db._state.payments.find((r) => r.id === "own")).toMatchObject({ status: "void", balance_due: 0 });
    const after = JSON.stringify(db._state.payments);
    await postVerifiedPaymentWebhook(event(invoice()), db, "live", deps);
    expect(JSON.stringify(db._state.payments)).toBe(after);
  });
  test("a void row for the invoice is not flipped back to paid", async () => {
    const db = fakeDb(seed([paidWeek, { id: "own", rental_id: RENTAL, type: "rent", status: "void", amount: 350, balance_due: 0, due_date: "2026-12-03", stripe_invoice_id: "in_oob" }]));
    await postVerifiedPaymentWebhook(event(invoice({ paid_out_of_band: true })), db, "live", { stripe: stripeWith([]) });
    expect(db._state.payments.find((r) => r.id === "own")!.status).toBe("void");
    expect(db._state.payments.filter((r) => r.status === "paid").length).toBe(1);
  });
  test("a card-paid invoice is recorded normally even when another row covers the week", async () => {
    const db = fakeDb(seed([paidWeek]));
    await postVerifiedPaymentWebhook(event(invoice()), db, "live", { stripe: stripeWith([cardPayment]) });
    expect(db._state.payments.find((r) => r.stripe_invoice_id === "in_oob")!.status).not.toBe("void");
  });
  test("no paid row for the week: recorded as before (no Stripe lookup needed)", async () => {
    const db = fakeDb(seed([]));
    const stripe = { invoicePayments: { list: async () => { throw new Error("must not be called"); } }, subscriptions: { retrieve: async () => ({}) } };
    await postVerifiedPaymentWebhook(event(invoice()), db, "live", { stripe });
    expect(db._state.payments.find((r) => r.stripe_invoice_id === "in_oob")!.status).not.toBe("void");
  });
  test("an unreadable Stripe lookup falls back to the normal path", async () => {
    const db = fakeDb(seed([paidWeek]));
    const stripe = { invoicePayments: { list: async () => { throw new Error("boom"); } }, subscriptions: { retrieve: async () => ({}) } };
    const err = console.error; console.error = () => {};
    try { await postVerifiedPaymentWebhook(event(invoice()), db, "live", { stripe }); } finally { console.error = err; }
    expect(db._state.payments.find((r) => r.stripe_invoice_id === "in_oob")).toBeTruthy();
  });
});

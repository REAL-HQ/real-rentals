// Damon's duplicate January late fee (Jan 1 2027).
// Dec 31 $350 rent (WTQPN3BV-0016) failed. A $50 late fee item with metadata
// reason "late_fee" ("Late fee, 1 day (Jan 1) - rent due Dec 31, WTQPN3BV-0016")
// was already pending in Stripe, but invoice sync only recognized
// late_fee_sync / late_fee_addon, so it raised a second $50 add-on invoice
// (WTQPN3BV-0017). When that add-on failed, the webhook stored it as a new
// $50 rent row.
// Synthetic Stripe objects, in-memory database. No live Stripe or database.
//
// Run: bun test scripts/late-fee-dedupe.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
process.env.ALLOW_TEST_EMAIL_SEND = "1";
import { describe, expect, mock, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
process.env.RESEND_API_KEY = "test-only";

import { syncInvoiceAdjustments } from "../src/lib/invoice-sync.server";

type Row = Record<string, any>;

const RENTAL = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const CUS = "cus_damon";
const RENT_INV = "in_rent_dec31";
const RENT_ROW = "0743c0de-ec8b-4286-8685-49496c77fbe0";

function fakeStripe(opts: { pending?: Row[]; addonInvoices?: Row[] } = {}) {
  const calls: any[] = [];
  const items: Row[] = [...(opts.pending ?? [])];
  const rentInvoice = {
    id: RENT_INV, number: "WTQPN3BV-0016", status: "open", customer: CUS, metadata: {},
    lines: { data: [{ id: "il_rent", amount: 35000, description: "1 x Vehicle Rental (at $350.00 / week)", metadata: {} }] },
  };
  const invoices: Row[] = [rentInvoice, ...(opts.addonInvoices ?? [])];
  return {
    calls, items, invoices,
    invoices: {
      list: async (q: any) => { calls.push(["invoices.list", q]); return { data: invoices.filter((i) => !q.status || i.status === q.status) }; },
      create: async (p: any) => { calls.push(["invoices.create", p]); const inv = { id: "in_addon_" + invoices.length, status: "draft", ...p }; invoices.push(inv); return inv; },
      finalizeInvoice: async (id: string) => { calls.push(["invoices.finalizeInvoice", id]); const inv = invoices.find((i) => i.id === id); if (inv) inv.status = "open"; return inv; },
      retrieve: async (id: string) => invoices.find((i) => i.id === id) ?? { id, status: "open" },
    },
    invoiceItems: {
      list: async (q: any) => {
        calls.push(["invoiceItems.list", q]);
        if (q.pending) return { data: items.filter((i) => !i.invoice) };
        return { data: items.filter((i) => !q.invoice || i.invoice === q.invoice) };
      },
      create: async (p: any) => { calls.push(["invoiceItems.create", p]); const row = { id: "ii_" + items.length, ...p }; items.push(row); return row; },
    },
    creditNotes: { create: async (p: any) => { calls.push(["creditNotes.create", p]); return { id: "cn_1", ...p }; } },
  };
}

const damonPendingLateFee: Row = {
  id: "ii_pending_late_fee", amount: 5000, invoice: null,
  description: "Late fee, 1 day (Jan 1) - rent due Dec 31, WTQPN3BV-0016",
  metadata: { for_date: "2027-01-01", invoice: RENT_INV, invoice_number: "WTQPN3BV-0016", reason: "late_fee" },
};

const created = (s: ReturnType<typeof fakeStripe>) => s.calls.filter((c) => c[0] === "invoices.create" || c[0] === "invoiceItems.create");

describe("invoice sync: one late fee per missed rent week", () => {
  test("Damon: a pending late_fee item for the Dec 31 rent stops a second $50 add-on invoice", async () => {
    const stripe = fakeStripe({ pending: [damonPendingLateFee] });
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-01", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(0);
    expect(r.addonInvoiceId).toBeNull();
    expect(created(stripe)).toHaveLength(0);
  });

  test("Damon: the next day (Jan 2) still sees the Jan 1 late fee and adds nothing", async () => {
    const stripe = fakeStripe({ pending: [damonPendingLateFee] });
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-02", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(0);
    expect(created(stripe)).toHaveLength(0);
  });

  test("Damon: an existing add-on invoice for the Dec 31 rent stops another add-on on a later day", async () => {
    const stripe = fakeStripe({
      addonInvoices: [{
        id: "in_addon_0017", number: "WTQPN3BV-0017", status: "open", customer: CUS, total: 5000, amount_due: 5000,
        metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-01" },
      }],
    });
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-02", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(0);
    expect(created(stripe)).toHaveLength(0);
  });

  test("a voided add-on does not count, so the fee can still be billed once", async () => {
    const stripe = fakeStripe({
      addonInvoices: [{
        id: "in_addon_void", status: "void", customer: CUS, total: 5000,
        metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-01" },
      }],
    });
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-01", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(50);
  });

  test("a late_fee item for a different rent invoice is not counted", async () => {
    const stripe = fakeStripe({
      pending: [{ ...damonPendingLateFee, id: "ii_other_week", metadata: { ...damonPendingLateFee.metadata, invoice: "in_other", invoice_number: "WTQPN3BV-0015", for_date: "2026-12-25" } }],
    });
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-01", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(50);
    expect(stripe.calls.filter((c) => c[0] === "invoices.create")).toHaveLength(1);
  });

  test("with no existing late fee, the open rent invoice still gets one $50 add-on", async () => {
    const stripe = fakeStripe();
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-01", lateFeesOwed: 50,
    });
    expect(r.lateFeeAdded).toBe(50);
    expect(stripe.calls.filter((c) => c[0] === "invoices.create")).toHaveLength(1);
  });
});

// ---- webhook ----
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let payload: any = null;
    let single = false;
    const f: ((r: Row) => boolean)[] = [];
    const b: any = {
      select: () => b,
      insert: (r: any) => { op = "insert"; payload = r; return b; },
      update: (r: any) => { op = "update"; payload = r; return b; },
      upsert: (r: any) => { op = "insert"; payload = r; return b; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return b; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return b; },
      lt: (c: string, v: any) => { f.push((r) => r[c] < v); return b; },
      gt: (c: string, v: any) => { f.push((r) => r[c] > v); return b; },
      gte: (c: string, v: any) => { f.push((r) => r[c] >= v); return b; },
      lte: (c: string, v: any) => { f.push((r) => r[c] <= v); return b; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return b; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return b; },
      not: () => b,
      or: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: () => { single = true; return b; },
      single: () => { single = true; return b; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table]!;
      if (op === "insert") {
        if (table === "payments" && payload.stripe_invoice_id && rows.some((r) => r.stripe_invoice_id === payload.stripe_invoice_id))
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        const row = { id: `gen-${nextId++}`, ...payload };
        rows.push(row);
        return { data: [row], error: null };
      }
      const hit = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") { for (const r of hit) Object.assign(r, payload); return { data: hit.map((r) => ({ id: r.id })), error: null }; }
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    return b;
  }
  return { from, rpc: () => Promise.resolve({ data: null, error: null }), _state: state };
}

let db: any;
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: (t: string) => db.from(t), rpc: (...a: any[]) => db.rpc(...a) } }));
(globalThis as any).fetch = async () => new Response(JSON.stringify({ id: "re_test" }), { status: 200 });
const { postVerifiedPaymentWebhook } = await import("../src/routes/api/public/payments/webhook.ts");

const addonFailed = (over: Row = {}): Row => ({
  id: "in_addon_0017", number: "WTQPN3BV-0017", customer: CUS, status: "open", billing_reason: "manual",
  amount_due: 5000, amount_paid: 0, amount_remaining: 5000, total: 5000, attempt_count: 1,
  created: Date.UTC(2027, 0, 1, 5, 10, 20) / 1000,
  metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-01" },
  lines: { data: [{ id: "il_addon", amount: 5000, description: "Late Fee Through 2027-01-01", metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-01" } }] },
  ...over,
});

function seedDamon() {
  db = fakeDb({
    payments: [{
      id: RENT_ROW, rental_id: RENTAL, driver_id: "app_d", vehicle_id: "veh_d", type: "rent", reason: "rent",
      status: "overdue", amount: 350, late_fees: 50, balance_due: 400, due_date: "2026-12-31", paid_date: null,
      failure_reason: "Weekly rent charge failed", stripe_invoice_id: RENT_INV, stripe_subscription_id: "sub_d",
      late_fee_applied_through: "2027-01-01",
    }],
    notifications: [],
    rentals: [{
      id: RENTAL, application_id: "app_d", vehicle_id: "veh_d", status: "active", weekly_rate: 350,
      next_payment_due: "2026-12-31", payment_status: "past_due", stripe_subscription_id: "sub_d", stripe_customer_id: CUS,
      applications: { email: "damon@example.com", full_name: "Damon" },
    }],
    app_settings: [],
  });
}
const invoices: Record<string, Row> = {};
const stripeHook = {
  invoices: { retrieve: async (id: string) => invoices[id] ?? addonFailed({ id }) },
  invoicePayments: { list: async () => ({ data: [] }) },
  charges: { retrieve: async (id: string) => ({ id, receipt_url: null }) },
  subscriptions: { retrieve: async (id: string) => ({ id, status: "past_due", customer: CUS, metadata: {}, items: { data: [] } }) },
};
const deps = { stripe: stripeHook, now: new Date("2027-01-01T06:15:00Z") };
const post = (type: string, object: Row) => postVerifiedPaymentWebhook({ type, created: Math.floor(Date.parse("2027-01-01T06:14:56Z") / 1000), data: { object } }, db, "live", deps);

describe("webhook: a failed late-fee add-on invoice never becomes a rent row", () => {
  test("Damon: invoice.payment_failed for add-on WTQPN3BV-0017 inserts nothing; rent row stays $400", async () => {
    seedDamon();
    invoices["in_addon_0017"] = addonFailed();
    const res = await post("invoice.payment_failed", addonFailed());
    expect(res.status).toBe(200);
    const rows = db._state.payments as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: RENT_ROW, type: "rent" });
    expect(Number(rows[0]!.late_fees)).toBe(50);
    expect(Number(rows[0]!.balance_due)).toBe(400);
    await post("invoice.payment_failed", addonFailed({ attempt_count: 2 }));
    expect(db._state.payments).toHaveLength(1);
  });

  test("a failed normal rent invoice still records its failed rent row", async () => {
    seedDamon();
    db._state.payments = [];
    const rent = {
      id: RENT_INV, number: "WTQPN3BV-0016", customer: CUS, subscription: "sub_d", status: "open", billing_reason: "subscription_cycle",
      amount_due: 35000, amount_paid: 0, total: 35000, attempt_count: 1, created: Date.UTC(2026, 11, 31, 22, 42) / 1000, metadata: {},
      lines: { data: [{ amount: 35000, description: "1 x Vehicle Rental", metadata: {}, price: { recurring: { interval: "week", interval_count: 1 } } }] },
    };
    invoices[RENT_INV] = rent;
    await post("invoice.payment_failed", rent);
    const rows = db._state.payments as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "rent", stripe_invoice_id: RENT_INV });
  });
});

// ---- Jan 2 2027: paid add-on WTQPN3BV-0018 ($100) must come off the rent row ----
const addonPaid = (over: Row = {}): Row => ({
  ...addonFailed({ id: "in_addon_0018", number: "WTQPN3BV-0018", amount_due: 10000, amount_paid: 10000, amount_remaining: 0, total: 10000, status: "paid",
    metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-02" },
    lines: { data: [{ id: "il_addon18", amount: 10000, description: "Late Fee Through 2027-01-02", metadata: { due_date: "2026-12-31", reason: "late_fee_addon", rental_id: RENTAL, through_date: "2027-01-02" } }] } }),
  ...over,
});

describe("webhook: a paid late-fee add-on with no payment_row settles the rent row's fee", () => {
  test("Damon: 0018 paid takes $100 off the $450 row once; a replay changes nothing", async () => {
    seedDamon();
    Object.assign(db._state.payments[0], { late_fees: 100, balance_due: 450 });
    invoices["in_addon_0018"] = addonPaid();
    expect((await post("invoice.paid", addonPaid())).status).toBe(200);
    const rows = () => db._state.payments as Row[];
    const rent = () => rows().find((r) => r.id === RENT_ROW)!;
    expect(Number(rent().late_fees)).toBe(0);
    expect(Number(rent().balance_due)).toBe(350);
    const fees = rows().filter((r) => r.type === "late_fee");
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ status: "paid", amount: 100, stripe_invoice_id: "in_addon_0018" });
    // Counted once: rent row fee ($0) + the paid fee row ($100) = $100.
    expect(Number(rent().late_fees) + fees.reduce((s, r) => s + Number(r.amount), 0)).toBe(100);
    await post("invoice.paid", addonPaid());
    await post("payment_intent.succeeded", { id: "pi_addon18", amount: 10000, metadata: {} });
    expect(rows()).toHaveLength(2);
    expect(Number(rent().balance_due)).toBe(350);
    expect(Number(rent().late_fees)).toBe(0);
  });
});

describe("invoice sync: a failed add-on lookup holds instead of billing again", () => {
  test("invoices.list throws: no add-on invoice is created", async () => {
    const stripe = fakeStripe();
    const list = stripe.invoices.list;
    let n = 0;
    // First list (open invoice lookup) works; the add-on lookup fails.
    stripe.invoices.list = async (q: any) => { n++; if (!q.status) throw new Error("Stripe 500"); return list(q); };
    const r = await syncInvoiceAdjustments(stripe, {
      customerId: CUS, rentalId: RENTAL, dueDate: "2026-12-31", throughDate: "2027-01-03", lateFeesOwed: 150,
    });
    expect(n).toBeGreaterThan(0);
    expect(r.lateFeeAdded).toBe(0);
    expect(r.addonInvoiceId).toBeNull();
    expect(created(stripe)).toHaveLength(0);
  });
});

describe("webhook: paid rent never hides an unpaid late fee", () => {
  test("Damon: $350 rent paid first leaves the $100 fee owed on its own row; 0018 then pays that row", async () => {
    seedDamon();
    Object.assign(db._state.payments[0], { late_fees: 100, balance_due: 450 });
    const rent = {
      id: RENT_INV, number: "WTQPN3BV-0016", customer: CUS, subscription: "sub_d", status: "paid", billing_reason: "subscription_cycle",
      amount_due: 35000, amount_paid: 35000, amount_remaining: 0, total: 35000, attempt_count: 2, created: Date.UTC(2026, 11, 31, 22, 42) / 1000, metadata: {},
      lines: { data: [{ amount: 35000, description: "1 x Vehicle Rental", metadata: {}, price: { recurring: { interval: "week", interval_count: 1 } } }] },
    };
    invoices[RENT_INV] = rent;
    await post("invoice.paid", rent);
    const rows = () => db._state.payments as Row[];
    const rentRow = () => rows().find((r) => r.id === RENT_ROW)!;
    expect(rentRow().status).toBe("paid");
    const open = rows().filter((r) => r.type === "late_fee");
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: "overdue", amount: 100, balance_due: 100, due_date: "2026-12-31" });
    // Owed across the rental: $100. Counted once: rent row fee 0 + fee row 100.
    expect(Number(rentRow().late_fees ?? 0)).toBe(0);
    // Replay of the rent invoice adds no second fee row.
    await post("invoice.paid", rent);
    expect(rows().filter((r) => r.type === "late_fee")).toHaveLength(1);
    // Now the add-on is collected: the same fee row becomes paid, nothing new is inserted.
    invoices["in_addon_0018"] = addonPaid();
    await post("invoice.paid", addonPaid());
    await post("invoice.paid", addonPaid());
    const fees = rows().filter((r) => r.type === "late_fee");
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ status: "paid", balance_due: 0, stripe_invoice_id: "in_addon_0018" });
  });
});

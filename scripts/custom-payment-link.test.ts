// Custom Payment Links and webhook balance reconciliation.
// Synthetic data only. No live Stripe or database.
//
// Run: bun test scripts/custom-payment-link.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { withNoEmail } from "./test-email-senders";
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook.ts";
const postVerifiedPaymentWebhook = withNoEmail(realPost);
import {
  allocateOldestOpen,
  invoicesCoveredBy,
  packMetadataIds,
  paymentRowIdsOf,
  unpackMetadataIds,
} from "../src/lib/custom-payment-link.ts";
import { createCustomPaymentLink, reconcileCustomPayment } from "../src/lib/custom-payment-link.server.ts";
import { handleFleetCustomPaymentLink } from "../src/lib/fleet-custom-payment-link.server.ts";
import { KEY, req } from "./fleet-fake-db";
import { readFileSync } from "node:fs";

type Row = Record<string, any>;
const RENTAL = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RENT_ROW = "11111111-1111-4111-8111-111111111111";
const FEE_ROW = "22222222-2222-4222-8222-222222222222";
const TOLL_ROW = "33333333-3333-4333-8333-333333333333";
const CUS = "cus_VXg511exteJySE";
const PI = "pi_3UoOJUGsNNO50lXb0DX8U8wW";
const CH = "ch_TESTdamon01";
const CS = "cs_test_damon01";
const PLINK = "plink_TESTdamon01";
const INV = "in_WTQPN3BV0013";
const PAID_AT = 1797700000;

function likeToRegex(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") { out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); continue; }
    if (c === "%") out += ".*"; else if (c === "_") out += "."; else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let payload: any = null;
    let single = false;
    let max = Infinity;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; payload = r; return b; },
      update(p: Row) { op = "update"; payload = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      ilike(c: string, p: string) { const re = likeToRegex(p); filters.push((r) => typeof r[c] === "string" && re.test(r[c])); return b; },
      or() { return b; },
      maybeSingle() { single = true; return b; },
      limit(n: number) { max = n; return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const hit = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const rows = Array.isArray(payload) ? payload : [payload];
        const out: Row[] = [];
        for (const p of rows) {
          if (table === "payments" && p.stripe_payment_intent_id && state.payments.some((r) => r.stripe_payment_intent_id === p.stripe_payment_intent_id)) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          const row = { id: p.id ?? `gen-${nextId++}`, ...p };
          state[table].push(row);
          out.push(row);
        }
        return { data: out, error: null };
      }
      if (op === "update") { const h = hit(); for (const r of h) Object.assign(r, payload); return { data: h.map((r) => ({ id: r.id })), error: null }; }
      const h = hit().slice(0, max);
      if (table === "rentals") for (const r of h) r.applications = state.applications?.find((x) => x.id === r.application_id) ?? null;
      return single ? { data: h[0] ?? null, error: null } : { data: h, error: null };
    }
    return b;
  }
  return { from, rpc: async () => ({ data: null, error: null }), _state: state };
}

const rental = (): Row => ({ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", stripe_customer_id: CUS, stripe_subscription_id: "sub_DAMON", weekly_rate: 350, next_payment_due: "2026-12-17", payment_status: "past_due", start_date: "2026-10-01" });
const app = (): Row => ({ id: APP, email: "damon@example.com", full_name: "Damon Sykes", stripe_customer_id: CUS });
const veh = (): Row => ({ id: "veh-1", license_plate: "TEST01" });

function damonRows(): Row[] {
  return [
    { id: RENT_ROW, rental_id: RENTAL, driver_id: APP, vehicle_id: "veh-1", type: "rent", status: "overdue", amount: 350, balance_due: 450, late_fees: 100, due_date: "2026-12-17", stripe_invoice_id: INV, notes: "" },
    { id: FEE_ROW, rental_id: RENTAL, driver_id: APP, vehicle_id: "veh-1", type: "late_fee", status: "overdue", amount: 200, balance_due: 200, late_fees: 0, due_date: "2026-12-18", notes: "" },
  ];
}

function stripeForLink() {
  const calls: any[] = [];
  return {
    calls,
    prices: { create: async (p: any) => { calls.push(["prices.create", p]); return { id: "price_1" }; } },
    paymentLinks: { create: async (p: any) => { calls.push(["paymentLinks.create", p]); return { id: PLINK, url: "https://buy.stripe.com/test_damon" }; }, retrieve: async () => ({ id: PLINK, metadata: {} }) },
    invoices: {
      retrieve: async (id: string) => ({ id, status: "open" }),
      pay: async (id: string, p: any) => { calls.push(["invoices.pay", id, p]); return { id, status: "paid", paid_out_of_band: true }; },
    },
    paymentIntents: { retrieve: async () => intent() },
    charges: { retrieve: async () => charge() },
    checkout: { sessions: { list: async () => ({ data: [session()] }) } },
    invoicePayments: { list: async () => ({ data: [] }) },
  };
}

function session(over: Row = {}): Row {
  return {
    id: CS, object: "checkout.session", mode: "payment", payment_status: "paid", status: "complete",
    customer: CUS, customer_details: { email: "damon@example.com", name: "Damon Sykes" }, payment_intent: PI, payment_link: PLINK,
    subscription: null, invoice: null, amount_total: 65000, currency: "usd", created: PAID_AT - 20,
    metadata: {
      rental_id: RENTAL, rentalId: RENTAL, lead_id: APP, reason: "custom_balance",
      payment_row_ids: `${RENT_ROW},${FEE_ROW}`, stripe_invoice_id: INV,
      for_date: "2026-12-17", renter: "Damon Sykes", plate: "TEST01",
    },
    ...over,
  };
}
function intent(over: Row = {}): Row {
  return { id: PI, object: "payment_intent", status: "succeeded", amount: 65000, amount_received: 65000, currency: "usd", customer: CUS, metadata: session().metadata, latest_charge: CH, created: PAID_AT - 2, ...over };
}
function charge(over: Row = {}): Row {
  return { id: CH, object: "charge", paid: true, amount: 65000, amount_captured: 65000, currency: "usd", customer: CUS, payment_intent: PI, metadata: {}, created: PAID_AT, billing_details: { email: "damon@example.com" }, receipt_url: "https://pay.stripe.com/receipts/damon", payment_method_details: { type: "card" }, ...over };
}

const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const w = console.warn, e = console.error, i = console.info;
  console.warn = () => {}; console.error = () => {}; console.info = () => {};
  try { return await fn(); } finally { console.warn = w; console.error = e; console.info = i; }
};

describe("metadata packing", () => {
  test("chunks payment_row_ids at Stripe's 500 character limit", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
    const packed = packMetadataIds(ids, "payment_row_ids");
    expect(packed.payment_row_ids.length).toBeLessThanOrEqual(500);
    expect(packed.payment_row_ids_2?.length ?? 0).toBeGreaterThan(0);
    expect(unpackMetadataIds("payment_row_ids", { metadata: packed })).toEqual(ids);
  });
});

describe("allocation", () => {
  test("Damon $650 covers rent, late fees on the rent row, and the $200 late-fee row", () => {
    const alloc = allocateOldestOpen({ amount: 650, rows: damonRows() as any, selectedIds: [RENT_ROW, FEE_ROW] });
    expect(alloc.leftover).toBe(0);
    expect(alloc.allocations).toHaveLength(2);
    expect(alloc.allocations[0].paidInFull).toBe(true);
    expect(alloc.allocations[0].rentApplied).toBe(350);
    expect(alloc.allocations[0].lateFeeApplied).toBe(100);
    expect(alloc.allocations[1].paidInFull).toBe(true);
    expect(invoicesCoveredBy(alloc.allocations)).toEqual([INV]);
  });

  test("a negotiated $600 leaves $50 on the last selected row", () => {
    const alloc = allocateOldestOpen({ amount: 600, rows: damonRows() as any, selectedIds: [RENT_ROW, FEE_ROW] });
    expect(alloc.allocations[0].paidInFull).toBe(true);
    expect(alloc.allocations[1].applied).toBe(150);
    expect(alloc.allocations[1].paidInFull).toBe(false);
    expect(alloc.leftover).toBe(0);
  });

  test("fallback leaves tolls alone unless asked", () => {
    const rows = [...damonRows(), { id: TOLL_ROW, type: "toll", status: "overdue", amount: 40, balance_due: 40, due_date: "2026-12-16" }];
    const alloc = allocateOldestOpen({ amount: 650, rows: rows as any });
    expect(alloc.allocations.every((a) => a.rowId !== TOLL_ROW)).toBe(true);
    expect(alloc.leftover).toBe(0);
  });
});

describe("create custom Payment Link", () => {
  test("sets off_session, customer_creation always, and full metadata", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), rental_payment_links: [] });
    const stripe = stripeForLink();
    const result = await createCustomPaymentLink(db, stripe, { rentalId: RENTAL, paymentRowIds: [RENT_ROW, FEE_ROW], amount: 650 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.url).toContain("https://buy.stripe.com/");
    const created = stripe.calls.find((c) => c[0] === "paymentLinks.create")[1];
    expect(created.payment_intent_data.setup_future_usage).toBe("off_session");
    expect(created.customer_creation).toBe("always");
    expect(created.metadata).toMatchObject({ rental_id: RENTAL, lead_id: APP, payment_row_ids: `${RENT_ROW},${FEE_ROW}`, stripe_invoice_id: INV, reason: "custom_balance" });
    expect(created.payment_intent_data.metadata.payment_row_ids).toBe(`${RENT_ROW},${FEE_ROW}`);
    expect(paymentRowIdsOf({ metadata: created.metadata })).toEqual([RENT_ROW, FEE_ROW]);
  });

  test("Fleet API creates the same link and refuses a missing key", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), rental_payment_links: [] });
    const stripe = stripeForLink();
    const denied = await handleFleetCustomPaymentLink(new Request("https://x/api", { method: "POST", body: JSON.stringify({ rental_id: RENTAL, payment_row_ids: [RENT_ROW] }) }), { admin: db, env: { FLEET_API_KEY: KEY }, stripe, audit: async () => {} });
    expect(denied.status).toBe(401);
    const ok = await handleFleetCustomPaymentLink(req({ rental_id: RENTAL, payment_row_ids: [RENT_ROW, FEE_ROW], amount: 650 }), { admin: db, env: { FLEET_API_KEY: KEY }, stripe, audit: async () => {} });
    expect(ok.status).toBe(200);
    const json = await ok.json() as any;
    expect(json.ok).toBe(true);
    expect(json.sent).toBe(false);
    const created = stripe.calls.find((c) => c[0] === "paymentLinks.create")[1];
    expect(created.customer_creation).toBe("always");
    expect(created.payment_intent_data.setup_future_usage).toBe("off_session");
  });
});

describe("webhook reconciliation", () => {
  test("explicit metadata marks Damon's rows paid, no standalone fee, invoice paid out of band", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    const send = (type: string, object: Row) => quiet(() => postVerifiedPaymentWebhook({ type, data: { object } }, db, "live", { stripe }));
    expect((await send("checkout.session.completed", session())).status).toBe(200);
    expect((await send("payment_intent.succeeded", intent())).status).toBe(200);
    const rent = db._state.payments.find((r) => r.id === RENT_ROW)!;
    const fee = db._state.payments.find((r) => r.id === FEE_ROW)!;
    expect(rent.status).toBe("paid");
    expect(fee.status).toBe("paid");
    expect(rent.balance_due).toBe(0);
    expect(fee.balance_due).toBe(0);
    const standalone = db._state.payments.filter((r) => r.type === "fee" && Number(r.amount) === 650);
    expect(standalone).toHaveLength(0);
    const withPi = db._state.payments.filter((r) => r.stripe_payment_intent_id === PI);
    expect(withPi.length).toBe(1);
    expect(Number(rent.amount)).toBe(350);
    expect(Number(rent.late_fees)).toBe(100);
    expect(Number(fee.amount)).toBe(200);
    const slices = db._state.payments.filter((r) => r.type === "late_fee" && r.status === "paid" && r.id !== FEE_ROW);
    expect(slices).toHaveLength(0);
    const collected = db._state.payments
      .filter((r) => r.status === "paid")
      .reduce((s, r) => s + Number(r.amount ?? 0) + (String(r.type) === "late_fee" ? 0 : Number(r.late_fees ?? 0)), 0);
    expect(collected).toBe(650);
    expect(stripe.calls.some((c) => c[0] === "invoices.pay" && c[1] === INV && c[2]?.paid_out_of_band === true)).toBe(true);
    expect(db._state.rentals[0].payment_status).toBe("current");
  });

  test("combined payment settles the matching late-fee deal and leaves an unrelated open deal", async () => {
    const DEAL = "6fe48170-7585-5916-9798-34030d75298a";
    const OTHER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const OTHER_ROW = "44444444-4444-4444-8444-444444444444";
    const db = fakeDb({
      rentals: [rental()], applications: [app()], vehicles: [veh()],
      payments: [...damonRows(), { id: OTHER_ROW, rental_id: RENTAL, driver_id: APP, vehicle_id: "veh-1", type: "fee", status: "overdue", amount: 40, balance_due: 40, late_fees: 0, due_date: "2026-12-20", notes: "" }],
      rental_deals: [
        { id: DEAL, rental_id: RENTAL, status: "active", title: "Late Fee Deal" },
        { id: OTHER, rental_id: RENTAL, status: "active", title: "Other Fee Deal" },
      ],
      rental_deal_lines: [
        { id: "line-1", deal_id: DEAL, rental_id: RENTAL, target_payment_id: FEE_ROW, kind: "late_fee_set" },
        { id: "line-2", deal_id: OTHER, rental_id: RENTAL, target_payment_id: OTHER_ROW, kind: "custom_charge" },
      ],
      notifications: [], app_settings: [],
    });
    const stripe = stripeForLink();
    expect((await quiet(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: session() } }, db, "live", { stripe }))).status).toBe(200);
    expect(db._state.payments.find((r) => r.id === RENT_ROW)!.status).toBe("paid");
    expect(db._state.payments.find((r) => r.id === FEE_ROW)!.status).toBe("paid");
    expect(db._state.payments.find((r) => r.id === OTHER_ROW)!.status).toBe("overdue");
    expect(db._state.rental_deals.find((d) => d.id === DEAL)!.status).toBe("settled");
    expect(db._state.rental_deals.find((d) => d.id === OTHER)!.status).toBe("active");
  });

  test("capped late-fee deal amount is what the $600 link collects, without a second fee row", async () => {
    const rows = [
      { id: RENT_ROW, rental_id: RENTAL, driver_id: APP, vehicle_id: "veh-1", type: "rent", status: "overdue", amount: 350, balance_due: 400, late_fees: 50, due_date: "2026-12-17", stripe_invoice_id: INV, notes: "[late-fee-deal total=400.00 fees=50.00 date=2026-12-17]" },
      { id: FEE_ROW, rental_id: RENTAL, driver_id: APP, vehicle_id: "veh-1", type: "late_fee", status: "overdue", amount: 200, balance_due: 200, late_fees: 0, due_date: "2026-12-18", notes: "" },
    ];
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: rows, notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    const meta = { ...session().metadata, amount_cents: "60000" };
    stripe.paymentIntents.retrieve = async () => intent({ amount: 60000, amount_received: 60000, metadata: meta });
    stripe.charges.retrieve = async () => charge({ amount: 60000, amount_captured: 60000 });
    stripe.checkout.sessions.list = async () => ({ data: [session({ amount_total: 60000, metadata: meta })] });
    const s = session({ amount_total: 60000, metadata: meta });
    expect((await quiet(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: s } }, db, "live", { stripe }))).status).toBe(200);
    const rent = db._state.payments.find((r) => r.id === RENT_ROW)!;
    expect(rent.status).toBe("paid");
    expect(Number(rent.amount)).toBe(350);
    expect(Number(rent.late_fees)).toBe(50);
    expect(db._state.payments.find((r) => r.id === FEE_ROW)!.status).toBe("paid");
    const collected = db._state.payments.filter((r) => r.status === "paid").reduce((s, r) => s + Number(r.amount ?? 0) + (String(r.type) === "late_fee" ? 0 : Number(r.late_fees ?? 0)), 0);
    expect(collected).toBe(600);
  });

  test("negotiated $600 marks the rent row paid and leaves $50 on the late-fee row", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    stripe.paymentIntents.retrieve = async () => intent({ amount: 60000, amount_received: 60000 });
    stripe.charges.retrieve = async () => charge({ amount: 60000, amount_captured: 60000 });
    stripe.checkout.sessions.list = async () => ({ data: [session({ amount_total: 60000 })] });
    const s = session({ amount_total: 60000 });
    expect((await quiet(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: s } }, db, "live", { stripe }))).status).toBe(200);
    expect(db._state.payments.find((r) => r.id === RENT_ROW)!.status).toBe("paid");
    const fee = db._state.payments.find((r) => r.id === FEE_ROW)!;
    expect(fee.status).toBe("overdue");
    expect(Number(fee.balance_due)).toBe(50);
  });

  test("fallback rent link that equals rent + late fees keeps the split on the paid rows", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    const meta = { rental_id: RENTAL, lead_id: APP, reason: "rent", customer: CUS };
    const s = session({ metadata: meta });
    stripe.paymentIntents.retrieve = async () => intent({ metadata: meta });
    stripe.checkout.sessions.list = async () => ({ data: [s] });
    stripe.paymentLinks.retrieve = async () => ({ id: PLINK, metadata: meta });
    expect((await quiet(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: s } }, db, "live", { stripe }))).status).toBe(200);
    const rent = db._state.payments.find((r) => r.id === RENT_ROW)!;
    expect(rent.status).toBe("paid");
    expect(Number(rent.amount)).toBe(350);
    expect(Number(rent.late_fees)).toBe(100);
    expect(db._state.payments.find((r) => r.id === FEE_ROW)!.status).toBe("paid");
    expect(db._state.payments.filter((r) => r.status === "paid" && Number(r.amount) === 650)).toHaveLength(0);
  });

  test("fallback oldest-open-balance-first when payment_row_ids is absent, overpayment gets its own row", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    const meta = { rental_id: RENTAL, lead_id: APP, reason: "custom", customer: CUS };
    const s = session({ amount_total: 70000, metadata: meta });
    stripe.paymentIntents.retrieve = async () => intent({ amount: 70000, amount_received: 70000, metadata: meta });
    stripe.charges.retrieve = async () => charge({ amount: 70000, amount_captured: 70000 });
    stripe.checkout.sessions.list = async () => ({ data: [s] });
    stripe.paymentLinks.retrieve = async () => ({ id: PLINK, metadata: meta });
    expect((await quiet(() => postVerifiedPaymentWebhook({ type: "checkout.session.completed", data: { object: s } }, db, "live", { stripe }))).status).toBe(200);
    expect(db._state.payments.find((r) => r.id === RENT_ROW)!.status).toBe("paid");
    expect(db._state.payments.find((r) => r.id === FEE_ROW)!.status).toBe("paid");
    const extra = db._state.payments.filter((r) => r.reason === "Overpayment" || (r.type === "fee" && Number(r.amount) === 50 && r.status === "paid"));
    expect(extra.length).toBe(1);
    expect(Number(extra[0].amount)).toBe(50);
  });

  test("replayed checkout and intent for the same PaymentIntent do not double-apply", async () => {
    const db = fakeDb({ rentals: [rental()], applications: [app()], vehicles: [veh()], payments: damonRows(), notifications: [], app_settings: [] });
    const stripe = stripeForLink();
    const send = (type: string, object: Row) => quiet(() => postVerifiedPaymentWebhook({ type, data: { object } }, db, "live", { stripe }));
    await send("checkout.session.completed", session());
    await send("payment_intent.succeeded", intent());
    await send("checkout.session.completed", session());
    await send("payment_intent.succeeded", intent());
    const paid = db._state.payments.filter((r) => r.status === "paid");
    const collected = paid.reduce((s, r) => s + Number(r.amount ?? 0) + (String(r.type) === "late_fee" ? 0 : Number(r.late_fees ?? 0)), 0);
    expect(collected).toBe(650);
    expect(db._state.payments.filter((r) => r.stripe_payment_intent_id === PI)).toHaveLength(1);
    const pays = stripe.calls.filter((c) => c[0] === "invoices.pay");
    expect(pays.length).toBeGreaterThan(0);
  });
});

describe("admin UI copy", () => {
  test("Payment Link dialog uses AppSelect and short labels", () => {
    const src = readFileSync("src/components/admin/CustomPaymentLinkDialog.tsx", "utf8");
    expect(src).toContain("AppSelect");
    expect(src).toContain("Payment Link");
    expect(src).not.toContain("—");
    expect(src.toLowerCase()).not.toContain("autopay");
    expect(src.toLowerCase()).not.toContain("card on file");
    const panel = readFileSync("src/components/admin/PaymentsPanel.tsx", "utf8");
    expect(panel).toContain("Payment Link");
  });
});

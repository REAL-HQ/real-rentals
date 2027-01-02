// A declined toll invoice must never be treated as failed rent (James Smith Jr, $66.47 toll, Jan 1 2027):
// no Rent row, no Payment Failed text, no overdue rent email with the late fee warning.
// Simulated Stripe events only. Run: bun test scripts/toll-invoice-failed-notice.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { withNoEmail } from "./test-email-senders";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook.ts";
import { isTollPassthroughInvoice } from "../src/lib/toll-invoice.ts";
const postVerifiedPaymentWebhook = withNoEmail(realPost);

const RENTAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const APP = "aaaaaaaa-aaaa-4aaa-8aaaa-aaaaaaaaaaaa";

function fakeDb(seed: Record<string, any[]>) {
  const state: Record<string, any[]> = JSON.parse(JSON.stringify(seed));
  let nextId = 1;
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let patch: any = null;
    let inserted: any = null;
    let single = false;
    const filters: ((r: any) => boolean)[] = [];
    const rows = () => state[table].filter((r) => filters.every((f) => f(r)));
    const run = () => {
      if (op === "insert") {
        const row = { id: inserted.id ?? `new-${nextId++}`, ...inserted };
        if (inserted.stripe_invoice_id && state[table].some((r) => r.stripe_invoice_id === inserted.stripe_invoice_id)) return { data: null, error: { code: "23505", message: "duplicate" } };
        state[table].push(row);
        return { data: [row], error: null };
      }
      const hit = rows();
      if (op === "update") for (const r of hit) Object.assign(r, patch);
      return { data: hit, error: null };
    };
    const b: any = {
      select() { return b; },
      insert(r: any) { op = "insert"; inserted = r; return b; },
      update(p: any) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      is(c: string, v: any) { filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      lt(c: string, v: any) { filters.push((r) => String(r[c] ?? "") < String(v)); return b; },
      gt(c: string, v: any) { filters.push((r) => String(r[c] ?? "") > String(v)); return b; },
      gte(c: string, v: any) { filters.push((r) => String(r[c] ?? "") >= String(v)); return b; },
      lte() { return b; },
      not(c: string, o: string, v: any) { filters.push((r) => !(o === "is" && v === null ? r[c] == null : r[c] === v)); return b; },
      or(expr: string) {
        const parts = expr.split(",").map((p) => p.trim());
        filters.push((r) => parts.some((p) => {
          const [col, o, ...rest] = p.split(".");
          const val = rest.join(".");
          if (o === "is" && val === "null") return r[col] == null;
          if (o === "neq") return String(r[col] ?? "") !== val;
          if (o === "lt") return String(r[col] ?? "") < val;
          if (o === "eq") return String(r[col] ?? "") === val;
          return false;
        }));
        return b;
      },
      order() { return b; },
      limit() { return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      then(res: any, rej: any) {
        const out = run();
        const v = single ? { data: (out.data ?? [])[0] ?? null, error: out.error } : out;
        return Promise.resolve(v).then(res, rej);
      },
    };
    return b;
  }
  return { from, rpc: async () => ({ data: null, error: null }), _state: state };
}

const seed = () => ({
  rentals: [{ id: RENTAL, application_id: APP, vehicle_id: null, status: "closed", stripe_subscription_id: null, stripe_customer_id: "cus_1", end_date: "2026-11-25" }],
  applications: [{ id: APP, email: "renter@example.com", full_name: "James Test", phone: "5550001111", stripe_customer_id: "cus_1" }],
  payments: [{ id: "723d877c-f1f9-4a03-a6a3-5f3905aa703d", rental_id: RENTAL, type: "toll", status: "pending", amount: 91.22, balance_due: 91.22, due_date: "2026-12-30", stripe_invoice_id: null }],
});

const failedToll = (over: Record<string, any> = {}) => ({
  id: "in_toll_failed",
  number: "7GPXMQXQ-0002",
  customer: "cus_1",
  customer_email: "renter@example.com",
  subscription: null,
  billing_reason: "manual",
  collection_method: "charge_automatically",
  amount_paid: 0,
  amount_due: 6647,
  attempt_count: 1,
  created: 1798836684,
  status: "open",
  hosted_invoice_url: "https://invoice.stripe.com/i/toll",
  metadata: { reason: "toll_passthrough", payment_row: "723d877c-f1f9-4a03-a6a3-5f3905aa703d", fdot_invoice: "1759084663" },
  lines: { data: [{ description: "Tolls (FDOT #1759084663): $65.22 tolls + $1.25 FDOT fee", amount: 6647 }] },
  ...over,
});

describe("declined toll invoice", () => {
  it("recognises the app's toll_passthrough invoice", () => {
    assert.equal(isTollPassthroughInvoice(failedToll()), true);
    assert.equal(isTollPassthroughInvoice(failedToll({ metadata: {}, subscription: "sub_1" })), false);
    assert.equal(isTollPassthroughInvoice(failedToll({ metadata: { reason: "rent" } })), false);
  });

  it("records a Toll row and sends the renter no text or email", async () => {
    const db = fakeDb(seed());
    const texts: any[] = [];
    const emails: any[] = [];
    const res = await postVerifiedPaymentWebhook(
      { type: "invoice.payment_failed", data: { object: failedToll() } },
      db, "live",
      { sendSms: async (a: any) => { texts.push(a); return { ok: true }; }, sendEmail: async (a: any) => { emails.push(a); return { ok: true }; } } as any,
    );
    assert.equal(res.status, 200);
    const added = db._state.payments.filter((p: any) => p.stripe_invoice_id === "in_toll_failed");
    assert.equal(added.length, 1);
    assert.equal(added[0].type, "toll");
    assert.notEqual(added[0].reason, "rent");
    const toll = db._state.payments.find((p: any) => p.id === "723d877c-f1f9-4a03-a6a3-5f3905aa703d");
    assert.equal(toll.status, "pending");
    assert.equal(texts.length, 0);
    const renterEmails = emails.filter((e) => String(e.to).includes("renter@example.com"));
    assert.equal(renterEmails.length, 0);
  });

  it("still records a declined rent invoice as failed rent", async () => {
    const db = fakeDb(seed());
    const res = await postVerifiedPaymentWebhook(
      { type: "invoice.payment_failed", data: { object: failedToll({ id: "in_rent_failed", subscription: "sub_1", billing_reason: "subscription_cycle", metadata: {}, lines: { data: [{ description: "Weekly rent", amount: 35000 }] }, amount_due: 35000 }) } },
      db, "live",
      { sendSms: async () => ({ ok: true }), sendEmail: async () => ({ ok: true }) } as any,
    );
    assert.equal(res.status, 200);
    const added = db._state.payments.filter((p: any) => p.stripe_invoice_id === "in_rent_failed");
    assert.equal(added.length, 1);
    assert.equal(added[0].type, "rent");
  });
});

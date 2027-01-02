// FLEET card charges (POST /api/public/fleet/charge-card).
// Synthetic data only: in-memory database and a fake Stripe client. No live Stripe or database.
//
// Run: bun test scripts/fleet-charge-card.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
import { describe, expect, test } from "bun:test";
import { handleFleetChargeCard } from "../src/lib/fleet-charge-card.server.ts";
import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook.ts";
import { emailCalls, withNoEmail } from "./test-email-senders";
import { AUTOMATIONS } from "../src/lib/automation-catalog.ts";
import { fakeDb, KEY, req, type Row } from "./fleet-fake-db";
import { etToday } from "../src/lib/money-rules.ts";

const post = withNoEmail(realPost);
const RENTAL = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OPEN_TOLL = "33333333-3333-4333-8333-333333333333";
const INV_ROW = "44444444-4444-4444-8444-444444444444";
const CUS = "cus_TESTjames01";
const PM = "pm_TESTcard9813";

function seed(extra: Record<string, Row[]> = {}) {
  const base: Record<string, Row[]> = {
    rentals: [{ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", stripe_customer_id: CUS, stripe_payment_method_id: PM, start_date: "2026-11-19", payment_status: "current" }],
    applications: [{ id: APP, full_name: "Test Renter", email: "renter@example.com", phone: "8135550100", stripe_customer_id: CUS }],
    vehicles: [{ id: "veh-1", license_plate: "TEST01" }],
    payments: [
      { id: OPEN_TOLL, rental_id: RENTAL, driver_id: APP, type: "toll", status: "current", amount: 66.47, balance_due: 66.47, attempt_count: 0, due_date: "2026-12-20" },
      { id: INV_ROW, rental_id: RENTAL, driver_id: APP, type: "rent", status: "overdue", amount: 350, balance_due: 350, attempt_count: 0, stripe_invoice_id: "in_TEST", due_date: "2026-12-28" },
    ],
    audit_log: [],
    toll_charges: [],
  };
  const db: any = fakeDb({ ...base, ...extra });
  // Postgres defaults attempt_count to 0; the fake does not.
  const from = db.from;
  db.from = (t: string) => {
    const q = from(t);
    if (t === "payments") {
      const ins = q.insert;
      q.insert = (r: any) => ins(Array.isArray(r) ? r.map((x: any) => ({ attempt_count: 0, ...x })) : { attempt_count: 0, ...r });
    }
    return q;
  };
  return db;
}

function fakeStripe(mode: "ok" | "decline" = "ok") {
  const calls: any[] = [];
  return {
    calls,
    customers: { retrieve: async (id: string) => ({ id, invoice_settings: { default_payment_method: PM } }) },
    paymentIntents: {
      create: async (params: any, opts: any) => {
        calls.push({ params, opts });
        if (mode === "decline") {
          const e: any = new Error("Your card has insufficient funds.");
          e.type = "StripeCardError"; e.statusCode = 402; e.decline_code = "insufficient_funds"; e.code = "card_declined";
          e.raw = { type: "card_error", statusCode: 402, message: "Your card has insufficient funds.", decline_code: "insufficient_funds", payment_intent: { id: "pi_TESTdeclined" } };
          throw e;
        }
        return { id: `pi_TEST${calls.length}`, status: "succeeded", latest_charge: `ch_TEST${calls.length}` };
      },
    },
  };
}

function deps(db: any, stripe: any, over: Record<string, any> = {}) {
  const audits: any[] = [];
  return {
    audits,
    d: {
      admin: db, stripe, env: { FLEET_API_KEY: KEY },
      gate: async () => "send" as const,
      dncCheck: async () => false,
      audit: async (e: any) => { audits.push(e); },
      ...over,
    },
  };
}

const feeBody = (o: Record<string, any> = {}) => ({ rental_id: RENTAL, type: "cleaning", amount: 75, description: "Interior cleaning after smoke smell", idempotency_key: "fleet-test-1", ...o });

describe("auth", () => {
  test("no key, wrong key and unconfigured key are refused before anything is read or charged", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d } = deps(db, stripe);
    expect((await handleFleetChargeCard(req(feeBody(), null), d)).status).toBe(401);
    expect((await handleFleetChargeCard(req(feeBody(), "wrong-key-wrong-key-wrong-key"), d)).status).toBe(401);
    expect((await handleFleetChargeCard(req(feeBody()), { ...d, env: { FLEET_API_KEY: "short" } })).status).toBe(503);
    expect((await handleFleetChargeCard(new Request("https://drivereal.com/x", { method: "GET", headers: { Authorization: `Bearer ${KEY}` } }), d)).status).toBe(405);
    expect(stripe.calls.length).toBe(0);
    expect(db.state.payments.length).toBe(2);
    expect(db.state.audit_log.length).toBe(0);
  });

  test("the Automations switch is Off by default and Off refuses", async () => {
    const def = AUTOMATIONS.find((a: any) => a.key === "fleet_card_charges");
    expect(def?.defaultOn).toBe(false);
    const db = seed(); const stripe = fakeStripe();
    const { d } = deps(db, stripe, { gate: async () => "off" });
    const res = await handleFleetChargeCard(req(feeBody()), d);
    expect(res.status).toBe(409);
    expect((await res.json()).status).toBe("switched_off");
    expect(stripe.calls.length).toBe(0);
  });

  test("idempotency_key, type, amount and description are required; the $0.50 minimum holds", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d } = deps(db, stripe);
    for (const b of [feeBody({ idempotency_key: undefined }), feeBody({ type: "bribe" }), feeBody({ amount: 0.1 }), feeBody({ description: "" })]) {
      expect((await handleFleetChargeCard(req(b), d)).status).toBe(400);
    }
    expect((await handleFleetChargeCard(req(feeBody({ type: "toll", amount: 10 })), d)).status).toBe(400); // our_fee required on a new toll
    expect(stripe.calls.length).toBe(0);
  });
});

describe("charging", () => {
  test("a new fee is recorded, charged once off-session and the row is synced paid", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d, audits } = deps(db, stripe);
    const res = await handleFleetChargeCard(req(feeBody()), d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "paid", amount: 75, charge_id: "ch_TEST1", payment_intent_id: "pi_TEST1", receipt: "site_receipt_email", retried: false, decline_code: null });
    expect(stripe.calls.length).toBe(1);
    expect(stripe.calls[0].params).toMatchObject({ amount: 7500, currency: "usd", customer: CUS, payment_method: PM, off_session: true, confirm: true });
    expect(stripe.calls[0].params.metadata).toMatchObject({ source: "fleet_charge", rentalId: RENTAL, reason: "cleaning" });
    const row = db.state.payments.find((r: Row) => r.id === body.payment_id);
    expect(row).toMatchObject({ status: "paid", balance_due: 0, type: "fee", stripe_payment_intent_id: "pi_TEST1", stripe_charge_id: "ch_TEST1", paid_date: etToday() });
    expect(typeof row.stripe_paid_at).toBe("string");
    expect(audits.at(-1)).toMatchObject({ action: "payment.card_charge_fleet", actorLabel: { email: "fleet@drivereal.com", role: "fleet" } });
    expect(audits.at(-1).metadata).toMatchObject({ by: "FLEET", status: "paid", idempotency_key: "fleet-test-1" });
  });

  test("the same idempotency_key returns the stored result and never charges again", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d } = deps(db, stripe);
    const first = await (await handleFleetChargeCard(req(feeBody()), d)).json();
    const again = await handleFleetChargeCard(req(feeBody()), d);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ ok: true, duplicate: true, payment_id: first.payment_id, charge_id: "ch_TEST1" });
    expect(stripe.calls.length).toBe(1);
    expect(db.state.payments.filter((r: Row) => r.type === "fee").length).toBe(1);
  });

  test("a key that started but has no result is refused as in progress", async () => {
    const db = seed({ audit_log: [{ id: "claim-1", action: "fleet.charge_card.claim", entity_type: "fleet_charge_key", entity_id: "fleet-test-1", metadata: {}, created_at: "2027-01-01T00:00:00Z" }] });
    const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req(feeBody()), deps(db, stripe).d);
    expect(res.status).toBe(409);
    expect((await res.json()).status).toBe("in_progress");
    expect(stripe.calls.length).toBe(0);
  });

  test("a new key for a charge already paid this week is refused unless allow_repeat", async () => {
    const db = seed({ payments: [{ id: "paid-1", rental_id: RENTAL, type: "fee", status: "paid", amount: 75, paid_date: etToday(), attempt_count: 1 }] });
    const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req(feeBody({ idempotency_key: "fleet-test-2" })), deps(db, stripe).d);
    expect(res.status).toBe(409);
    expect((await res.json()).status).toBe("possible_duplicate");
    expect(stripe.calls.length).toBe(0);
    const ok = await handleFleetChargeCard(req(feeBody({ idempotency_key: "fleet-test-3", allow_repeat: true })), deps(db, stripe).d);
    expect(ok.status).toBe(200);
  });

  test("an existing open toll row is charged as is; a wrong amount, a paid row or a Stripe invoice row is refused", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d } = deps(db, stripe);
    const wrong = await handleFleetChargeCard(req({ payment_id: OPEN_TOLL, type: "toll", amount: 91.22, description: "FDOT tolls", idempotency_key: "k-wrong" }), d);
    expect(wrong.status).toBe(409);
    expect((await wrong.json()).status).toBe("amount_mismatch");
    const inv = await handleFleetChargeCard(req({ payment_id: INV_ROW, type: "rent", amount: 350, description: "rent", idempotency_key: "k-inv" }), d);
    expect((await inv.json()).status).toBe("stripe_invoice");
    expect(stripe.calls.length).toBe(0);
    const ok = await handleFleetChargeCard(req({ payment_id: OPEN_TOLL, type: "toll", amount: 66.47, description: "FDOT tolls #1759084663", idempotency_key: "k-ok" }), d);
    expect(ok.status).toBe(200);
    expect(stripe.calls[0].params.amount).toBe(6647);
    expect(db.state.payments.find((r: Row) => r.id === OPEN_TOLL)).toMatchObject({ status: "paid", balance_due: 0, amount: 66.47 });
    const paidAgain = await handleFleetChargeCard(req({ payment_id: OPEN_TOLL, type: "toll", amount: 66.47, description: "again", idempotency_key: "k-again" }), d);
    expect((await paidAgain.json()).status).toBe("already_paid");
    expect(stripe.calls.length).toBe(1);
  });

  test("no per-call cap: a collection over $1,000 is charged once for the full amount", async () => {
    const db = seed(); const stripe = fakeStripe();
    const { d, audits } = deps(db, stripe);
    const res = await handleFleetChargeCard(req(feeBody({ type: "damage", amount: 2450.75, description: "Collections balance", idempotency_key: "k-big" })), d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "paid", amount: 2450.75 });
    expect(stripe.calls.length).toBe(1);
    expect(stripe.calls[0].params.amount).toBe(245075);
    expect(audits.at(-1)).toMatchObject({ action: "payment.card_charge_fleet" });
    // A repeat of the same key still never charges twice.
    const again = await handleFleetChargeCard(req(feeBody({ type: "damage", amount: 2450.75, description: "Collections balance", idempotency_key: "k-big" })), d);
    expect((await again.json()).duplicate).toBe(true);
    expect(stripe.calls.length).toBe(1);
  });

  test("no per-call cap on a new toll: pass-through plus our fee over $1,000 is charged in full", async () => {
    const db = seed(); const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req({ rental_id: RENTAL, type: "toll", amount: 1200, our_fee: 35, description: "Toll balance", reference: "FDOT-BIG", idempotency_key: "k-toll-big" }), deps(db, stripe).d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.amount).toBe(1235);
    expect(stripe.calls.length).toBe(1);
    expect(stripe.calls[0].params.amount).toBe(123500);
    expect(db.state.toll_charges[0]).toMatchObject({ amount: 1200, admin_fee: 35 });
  });

  test("a new toll keeps pass-through and our fee apart: Payments bills the full amount", async () => {
    const db = seed(); const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req({ rental_id: RENTAL, type: "toll", amount: 10, our_fee: 4.95, description: "SunPass plaza 12/30", reference: "FDOT-123", idempotency_key: "k-toll" }), deps(db, stripe).d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.amount).toBe(14.95);
    expect(stripe.calls[0].params.amount).toBe(1495);
    expect(db.state.toll_charges[0]).toMatchObject({ amount: 10, admin_fee: 4.95, reference_number: "FDOT-123", payment_id: body.payment_id });
    expect(db.state.payments.find((r: Row) => r.id === body.payment_id)).toMatchObject({ type: "toll", amount: 14.95, status: "paid" });
  });

  test("no saved card: the charge stays owed and nothing is charged", async () => {
    const db = seed({
      rentals: [{ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", stripe_customer_id: null, stripe_payment_method_id: null }],
      applications: [{ id: APP, full_name: "Test Renter", stripe_customer_id: null }],
    });
    const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req(feeBody()), deps(db, stripe).d);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.status).toBe("no_card");
    expect(db.state.payments.find((r: Row) => r.id === body.payment_id)).toMatchObject({ status: "unpaid", failure_reason: "No card on file" });
    expect(stripe.calls.length).toBe(0);
  });
});

describe("declines", () => {
  test("a decline returns the decline code, leaves the charge owed and is never retried", async () => {
    const db = seed(); const stripe = fakeStripe("decline");
    const { d, audits } = deps(db, stripe);
    const res = await handleFleetChargeCard(req(feeBody()), d);
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, status: "declined", decline_code: "insufficient_funds", payment_intent_id: "pi_TESTdeclined", retried: false });
    expect(stripe.calls.length).toBe(1);
    expect(db.state.payments.find((r: Row) => r.id === body.payment_id)).toMatchObject({ status: "failed", balance_due: 75 });
    expect(audits.at(-1).metadata).toMatchObject({ status: "declined", decline_code: "insufficient_funds" });
    // Same key again: the stored decline, still no second attempt.
    const again = await (await handleFleetChargeCard(req(feeBody()), d)).json();
    expect(again).toMatchObject({ duplicate: true, status: "declined" });
    expect(stripe.calls.length).toBe(1);
  });

  test("the payments webhook sends the renter nothing for a declined FLEET charge and keeps rent status", async () => {
    const yesterday = "2026-12-20";
    const mk = () => seed({
      // The fake has no joins: carry the renter the webhook selects through applications:application_id(...).
      rentals: [{ id: RENTAL, application_id: APP, vehicle_id: "veh-1", status: "active", payment_status: "current", applications: { email: "renter@example.com", full_name: "Test Renter", phone: "8135550100", card_brand: "mastercard", card_last4: "9813", card_exp_month: 12, card_exp_year: 2030 } }],
      payments: [{ id: OPEN_TOLL, rental_id: RENTAL, driver_id: APP, type: "toll", status: "failed", amount: 66.47, balance_due: 66.47, attempt_count: 1, due_date: yesterday, stripe_payment_intent_id: "pi_TESTdeclined" }],
    });
    const event = (source?: string) => ({
      type: "payment_intent.payment_failed",
      data: { object: { id: "pi_TESTdeclined", amount: 6647, last_payment_error: { message: "Your card has insufficient funds." }, metadata: { paymentIds: OPEN_TOLL, rentalId: RENTAL, reason: "toll", attempt: "1", ...(source ? { source } : {}) } } },
    });
    emailCalls.length = 0;
    const db = mk();
    expect((await post(event("fleet_charge"), db)).status).toBe(200);
    expect(emailCalls.filter((c) => c.sender === "sendPaymentFailedEmail").length).toBe(0);
    expect(db.state.rentals[0].payment_status).toBe("current");
    // Control: the same decline from another charge path still runs the usual failure flow.
    const control = mk();
    expect((await post(event(), control)).status).toBe(200);
    expect(control.state.rentals[0].payment_status).toBe("past_due");
    expect(emailCalls.some((c) => c.sender === "sendPaymentFailedEmail")).toBe(true);
  });
});

describe("DNC", () => {
  test("a renter on the DNC List is charged but gets no receipt", async () => {
    const db = seed(); const stripe = fakeStripe();
    const res = await handleFleetChargeCard(req(feeBody()), deps(db, stripe, { dncCheck: async () => true }).d);
    expect(res.status).toBe(200);
    expect((await res.json()).receipt).toBe("suppressed_dnc");
  });
});

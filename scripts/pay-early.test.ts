// Pay Early (Driver Portal): a renter on weekly autopay pays next week now.
// Pins: switch Off by default (no button, server refuses, nothing written or charged);
// the row is written before the card is charged; autopay moves exactly one week with
// trial_end and no proration, never a customer credit; a failed move keeps the payment
// and alerts staff; a declined card leaves no debt; a paid, paused, started or daily week
// is refused; the server picks the Stripe mode; copy rules; the paid-week draft hold.
// Fake Stripe and a fake database: nothing is charged, moved or sent.
//
// Run: bun test scripts/pay-early.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import {
  PAY_EARLY_HELP, PAY_EARLY_LABEL, PAY_EARLY_SWITCH_KEY, WEEK_SECONDS, payEarlyConfirmText, payEarlyDate, shiftParams,
} from "../src/lib/pay-early";
import { payEarlyOfferFor, payEarlyStripeEnv, payRentEarlyCore } from "../src/lib/pay-early.server";
import { AUTOMATIONS, isAutomationOn } from "../src/lib/automation-catalog";
import { withNoEmail } from "./test-email-senders";
import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook";
const postWebhook = withNoEmail(realPost);

type Row = Record<string, any>;
const USER = "99999999-9999-4999-8999-999999999999";
const RENTAL = "e4eeb7ca-0000-4000-8000-000000000001";
const APP = "523b315f-0000-4000-8000-000000000001";
const PERIOD_END = 1796965200; // Fri Dec 11, 2026 12:00 AM ET

function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  const log: string[] = [];
  let nextId = 1;
  const orPred = (expr: string) => (row: Row) => expr.split(",").some((p) => {
    const [col, op, ...rest] = p.trim().split(".");
    const val = rest.join(".");
    if (op === "is" && val === "null") return row[col] == null;
    if (op === "lt") return String(row[col] ?? "") < val;
    if (op === "eq") return String(row[col] ?? "") === val;
    if (op === "neq") return String(row[col] ?? "") !== val;
    throw new Error(`unsupported or ${p}`);
  });
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let inserted: any = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const b: any = {
      select() { return b; },
      insert(r: any) { op = "insert"; inserted = r; return b; },
      upsert(r: any) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      or(e: string) { filters.push(orPred(e)); return b; },
      gte() { return b; }, lte() { return b; }, gt() { return b; }, lt() { return b; },
      order() { return b; }, limit() { return b; },
      maybeSingle() { single = true; return b; }, single() { single = true; return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const match = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const rows = (Array.isArray(inserted) ? inserted : [inserted]).map((r: Row) => ({ id: `gen-${nextId++}`, attempt_count: 0, ...r }));
        state[table].push(...rows);
        log.push(`insert:${table}`);
        return { data: single ? rows[0] : rows, error: null };
      }
      if (op === "update") {
        const hit = match();
        for (const r of hit) Object.assign(r, patch);
        log.push(`update:${table}`);
        return { data: hit, error: null };
      }
      const hit = match();
      return single ? { data: hit[0] ?? null, error: null } : { data: hit, error: null };
    }
    return b;
  }
  return { from, rpc: async () => ({ data: null, error: null }), _state: state, _log: log };
}

const sub = (over: Row = {}): Row => ({
  id: "sub_test", status: "active", pause_collection: null, cancel_at_period_end: false, cancel_at: null, trial_end: null,
  items: { data: [{ current_period_end: PERIOD_END, price: { recurring: { interval: "week", interval_count: 1 } } }] },
  metadata: { rental_id: RENTAL }, ...over,
});

function fakeStripe(opts: { sub?: Row; open?: Row[]; draft?: Row[]; updateFails?: boolean } = {}) {
  const calls: { op: string; args: any[] }[] = [];
  return {
    calls,
    client: {
      subscriptions: {
        retrieve: async (...a: any[]) => { calls.push({ op: "sub.retrieve", args: a }); return opts.sub ?? sub(); },
        update: async (...a: any[]) => {
          calls.push({ op: "sub.update", args: a });
          if (opts.updateFails) throw new Error("Stripe refused");
          return { ...(opts.sub ?? sub()), status: "trialing", trial_end: a[1].trial_end };
        },
      },
      invoices: {
        list: async (p: any) => { calls.push({ op: `inv.list.${p.status}`, args: [p] }); return { data: p.status === "open" ? opts.open ?? [] : opts.draft ?? [] }; },
        update: async (...a: any[]) => { calls.push({ op: "inv.update", args: a }); return {}; },
      },
      customers: new Proxy({}, { get: () => () => { throw new Error("customers API must not be used (no credits)"); } }),
    },
  };
}

function seed(payments: Row[] = []) {
  return {
    rentals: [{
      id: RENTAL, driver_id: USER, application_id: APP, vehicle_id: "veh-1", status: "active", weekly_rate: 350,
      next_payment_due: "2026-12-11", payment_status: "current", stripe_subscription_id: "sub_test",
      stripe_customer_id: "cus_test", stripe_payment_method_id: "pm_test",
    }],
    payments, notifications: [], audit_log: [],
  };
}

function deps(db: any, st: ReturnType<typeof fakeStripe>, opts: { gate?: "send" | "off" | "held"; charge?: "paid" | "failed" | "pending" } = {}) {
  const charged: any[] = [];
  return {
    charged,
    d: {
      admin: db,
      stripe: () => st.client,
      gate: async () => opts.gate ?? "send",
      collectRows: async (admin: any, _s: any, rows: any[], o: any) => {
        db._log.push("charge");
        charged.push({ rows, o });
        const outcome = opts.charge ?? "paid";
        if (outcome === "failed") {
          await admin.from("payments").update({ status: "failed", failure_reason: "Your card was declined." }).eq("id", rows[0].id);
          return { error: "Your card was declined.", outcome: "failed" };
        }
        await admin.from("payments").update(outcome === "paid" ? { status: "paid", balance_due: 0, stripe_payment_intent_id: "pi_test" } : { status: "pending" }).eq("id", rows[0].id);
        return { ok: true, paymentIntentId: "pi_test", status: outcome };
      },
    },
  };
}

describe("switch", () => {
  test("Pay Early (Portal) is in Automations and Off by default", () => {
    const a = AUTOMATIONS.find((x) => x.key === PAY_EARLY_SWITCH_KEY)!;
    expect(a).toBeTruthy();
    expect(a.defaultOn).toBe(false);
    expect(isAutomationOn({ off: {} } as any, PAY_EARLY_SWITCH_KEY)).toBe(false);
    const hold = AUTOMATIONS.find((x) => x.key === "paid_week_invoice_hold")!;
    expect(hold.defaultOn).toBe(false);
  });
  test("Off: no button, the server refuses, nothing written, charged or moved", async () => {
    const db = fakeDb(seed());
    const st = fakeStripe();
    const { d, charged } = deps(db, st, { gate: "off" });
    expect(await payEarlyOfferFor(USER, d as any)).toEqual({ show: false, reason: "off" });
    expect(await payRentEarlyCore({ dueDate: "2026-12-11", amountCents: 35000 }, USER, d as any)).toEqual({ error: "Pay Early is not available." });
    expect(db._state.payments).toHaveLength(0);
    expect(charged).toHaveLength(0);
    expect(st.calls).toHaveLength(0);
  });
});

describe("offer", () => {
  test("weekly autopay, next week unpaid: offers the week of Dec 11, 2026 for $350, next charge Dec 18, 2026", async () => {
    const { d } = deps(fakeDb(seed()), fakeStripe());
    expect(await payEarlyOfferFor(USER, d as any)).toEqual({ show: true, dueDate: "2026-12-11", nextChargeAfter: "2026-12-18", amountCents: 35000 });
  });
  test("refused: already paid, paused, charge started, daily, ending, no card, processing", async () => {
    const cases: [Row[], any, string, Row?][] = [
      [[{ id: "p1", rental_id: RENTAL, type: "rent", status: "paid", amount: 350, due_date: "2026-12-11" }], {}, "already_paid"],
      [[], { sub: sub({ pause_collection: { behavior: "keep_as_draft" } }) }, "paused"],
      [[], { open: [{ id: "in_open", amount_due: 35000 }] }, "invoice_open"],
      [[], { draft: [{ id: "in_draft", amount_due: 35000 }] }, "invoice_open"],
      [[], { sub: sub({ items: { data: [{ current_period_end: PERIOD_END, price: { recurring: { interval: "day", interval_count: 1 } } }] } }) }, "not_weekly"],
      [[], { sub: sub({ cancel_at_period_end: true }) }, "no_autopay"],
      [[{ id: "p2", rental_id: RENTAL, type: "rent", status: "pending", amount: 350, due_date: "2026-12-04" }], {}, "processing"],
    ];
    for (const [pays, so, reason] of cases) {
      const { d } = deps(fakeDb(seed(pays)), fakeStripe(so));
      expect(await payEarlyOfferFor(USER, d as any)).toEqual({ show: false, reason } as any);
    }
    const noCard = seed(); noCard.rentals[0].stripe_payment_method_id = null;
    expect(await payEarlyOfferFor(USER, deps(fakeDb(noCard), fakeStripe()).d as any)).toEqual({ show: false, reason: "no_card" });
  });
});

describe("pay", () => {
  test("row first, one charge, autopay moved one week (trial_end, no proration), next due moved, audit and bell", async () => {
    const db = fakeDb(seed());
    const st = fakeStripe();
    const { d, charged } = deps(db, st);
    const res = await payRentEarlyCore({ dueDate: "2026-12-11", amountCents: 35000 }, USER, d as any);
    expect(res).toMatchObject({ ok: true, dueDate: "2026-12-11", nextChargeOn: "2026-12-18", autopayMoved: true, status: "paid" });
    expect(db._log.indexOf("insert:payments")).toBeLessThan(db._log.indexOf("charge"));
    expect(charged).toHaveLength(1);
    expect(charged[0].o).toMatchObject({ customerId: "cus_test", paymentMethodId: "pm_test" });
    expect(charged[0].o.metadata).toMatchObject({ for_date: "2026-12-11", reason: "rent", rental_id: RENTAL });
    const row = db._state.payments[0];
    expect(row).toMatchObject({ type: "rent", status: "paid", amount: 350, due_date: "2026-12-11", rental_id: RENTAL, driver_id: APP });
    expect(row.reason).toBe("Rent week of Dec 11, 2026 (paid early)");
    const upd = st.calls.find((c) => c.op === "sub.update")!;
    expect(upd.args[0]).toBe("sub_test");
    expect(upd.args[1]).toMatchObject({ trial_end: PERIOD_END + WEEK_SECONDS, proration_behavior: "none" });
    expect(upd.args[1].metadata).toMatchObject({ rental_id: RENTAL, pay_early_week: "2026-12-11" });
    expect(upd.args[2]).toEqual({ idempotencyKey: `pay-early-shift:${row.id}` });
    expect(db._state.rentals[0]).toMatchObject({ next_payment_due: "2026-12-18", payment_status: "current" });
    expect(db._state.audit_log[0]).toMatchObject({ action: "payment.pay_early", entity_id: row.id });
    const bell = db._state.notifications.find((n: Row) => n.title === "Paid Early");
    expect(bell.body).toContain("Dec 18, 2026");
    for (const n of db._state.notifications) expect(n.body).not.toContain("—");
  });
  test("Stripe refuses the move: the payment stays paid, staff get a bell, autopay not moved", async () => {
    const db = fakeDb(seed());
    const { d } = deps(db, fakeStripe({ updateFails: true }));
    const res = await payRentEarlyCore({ dueDate: "2026-12-11", amountCents: 35000 }, USER, d as any);
    expect(res).toMatchObject({ ok: true, autopayMoved: false, status: "paid" });
    expect(db._state.payments[0].status).toBe("paid");
    expect(db._state.notifications.some((n: Row) => n.title === "Pay Early: Move Autopay")).toBe(true);
  });
  test("declined card: no debt left (row void), autopay untouched", async () => {
    const db = fakeDb(seed());
    const st = fakeStripe();
    const { d } = deps(db, st, { charge: "failed" });
    const res = await payRentEarlyCore({ dueDate: "2026-12-11", amountCents: 35000 }, USER, d as any);
    expect("error" in res && res.error).toContain("Nothing was charged");
    expect(db._state.payments[0]).toMatchObject({ status: "void", balance_due: 0 });
    expect(st.calls.some((c) => c.op === "sub.update")).toBe(false);
  });
  test("still processing: autopay not moved, staff told", async () => {
    const db = fakeDb(seed());
    const st = fakeStripe();
    const res = await payRentEarlyCore({ dueDate: "2026-12-11", amountCents: 35000 }, USER, deps(db, st, { charge: "pending" }).d as any);
    expect(res).toMatchObject({ ok: true, status: "pending", autopayMoved: false });
    expect(st.calls.some((c) => c.op === "sub.update")).toBe(false);
    expect(db._state.notifications.some((n: Row) => n.title === "Pay Early Processing")).toBe(true);
  });
  test("a stale week or amount from the browser is refused before anything is written", async () => {
    for (const input of [{ dueDate: "2026-12-04", amountCents: 35000 }, { dueDate: "2026-12-11", amountCents: 30000 }]) {
      const db = fakeDb(seed());
      const { d, charged } = deps(db, fakeStripe());
      expect(await payRentEarlyCore(input, USER, d as any)).toEqual({ error: "Your next week changed. Refresh and try again." });
      expect(db._state.payments).toHaveLength(0);
      expect(charged).toHaveLength(0);
    }
  });
  test("another renter's session finds no rental", async () => {
    const { d } = deps(fakeDb(seed()), fakeStripe());
    expect(await payEarlyOfferFor("other-user", d as any)).toEqual({ show: false, reason: "no_rental" });
  });
});

describe("stripe mode and copy", () => {
  test("the server picks the Stripe mode; the browser cannot", () => {
    const prev = process.env.RENT_REMINDER_STRIPE_ENV;
    delete process.env.RENT_REMINDER_STRIPE_ENV;
    expect(payEarlyStripeEnv()).toBe("live");
    process.env.RENT_REMINDER_STRIPE_ENV = "sandbox";
    expect(payEarlyStripeEnv()).toBe("sandbox");
    if (prev === undefined) delete process.env.RENT_REMINDER_STRIPE_ENV; else process.env.RENT_REMINDER_STRIPE_ENV = prev;
    const src = readFileSync(new URL("../src/lib/rental-payments.functions.ts", import.meta.url), "utf8");
    const block = src.slice(src.indexOf("export const payRentEarly"));
    expect(block).toContain("createStripeClient(payEarlyStripeEnv())");
    expect(block).not.toContain("data.environment");
    const portal = readFileSync(new URL("../src/routes/portal.tsx", import.meta.url), "utf8");
    expect(portal).toContain("payEarly({ data: o })");
  });
  test("labels and help follow the copy rules", () => {
    expect(PAY_EARLY_LABEL).toBe("Pay Early");
    expect(PAY_EARLY_HELP.split(/[.!?]\s/).length).toBe(1);
    expect(PAY_EARLY_HELP).not.toMatch(/\$|\d/);
    const text = payEarlyConfirmText({ dueDate: "2026-12-11", nextChargeAfter: "2026-12-18" });
    expect(text).toContain("Dec 11, 2026");
    expect(text).toContain("Dec 18, 2026");
    for (const s of [PAY_EARLY_HELP, text]) { expect(s).not.toContain("—"); expect(s.toLowerCase()).not.toContain("deposit"); }
    expect(payEarlyDate("2026-12-18")).toBe("Dec 18, 2026");
    const ui = readFileSync(new URL("../src/components/portal/PayEarlyButton.tsx", import.meta.url), "utf8");
    expect(ui).not.toContain("<select");
    expect(ui).not.toContain("—");
  });
  test("shiftParams never prorates and moves exactly one week from the trial end while trialing", () => {
    expect(shiftParams(sub({ status: "trialing", trial_end: PERIOD_END }) as any, "2026-12-11", "p")).toMatchObject({ trial_end: PERIOD_END + WEEK_SECONDS, proration_behavior: "none" });
  });
});

describe("Hold Paid Week Invoice (invoice.created)", () => {
  const draft = (over: Row = {}) => ({
    id: "in_draft", object: "invoice", status: "draft", billing_reason: "subscription_cycle", amount_due: 35000,
    subscription: "sub_test", customer: "cus_test", created: PERIOD_END + 60,
    lines: { data: [{ price: { recurring: { interval: "week" } }, plan: { interval: "week" } }] }, ...over,
  });
  const hookDb = (on: boolean, paid: boolean) => fakeDb({
    ...seed(paid ? [{ id: "p1", rental_id: RENTAL, type: "rent", status: "paid", amount: 350, due_date: "2026-12-11", stripe_invoice_id: null }] : []),
    app_settings: on ? [{ key: "automation_controls", value: { off: {}, on: { paid_week_invoice_hold: { at: "2026-12-10", by: "test" } } } }] : [],
  });
  test("on + week already paid: draft stops auto-finalizing, staff bell, nothing marked paid", async () => {
    const db = hookDb(true, true);
    const st = fakeStripe();
    await postWebhook({ type: "invoice.created", data: { object: draft() } }, db, "live", { stripe: st.client });
    const upd = st.calls.filter((c) => c.op === "inv.update");
    expect(upd).toHaveLength(1);
    expect(upd[0].args).toEqual(["in_draft", { auto_advance: false }]);
    expect(db._state.notifications.some((n: Row) => n.title === "Paid Week Invoice Held")).toBe(true);
  });
  test("off, or the week not paid: Stripe untouched", async () => {
    for (const [on, paid] of [[false, true], [true, false]] as const) {
      const db = hookDb(on, paid);
      const st = fakeStripe();
      await postWebhook({ type: "invoice.created", data: { object: draft() } }, db, "live", { stripe: st.client });
      expect(st.calls.filter((c) => c.op === "inv.update")).toHaveLength(0);
    }
  });
});

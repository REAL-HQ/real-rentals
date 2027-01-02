// Prepaid rent weeks: a one-time rent link that pays the next autopay week makes the
// weekly subscription skip it (trial_end, no proration, never a credit); a renewal
// Stripe already drafted for a paid week is marked paid out of band; a pause with a
// resume date keeps Autopay On with the real next charge (Lisette Ponce, Dec 31 2026).
// Fake Stripe and a fake database: nothing is charged, moved or sent.
//
// Run: bun test scripts/prepaid-cycle.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { autopayActiveFromSubscription, nextChargeOnFromSubscription } from "../src/lib/autopay-status";
import { PREPAID_SHIFT_SWITCH_KEY, pendingRenewal, prepaidCyclePlan, spreadMultiWeekRows } from "../src/lib/prepaid-cycle";
import { applyPrepaidCycle } from "../src/lib/prepaid-cycle.server";
import { WEEK_SECONDS } from "../src/lib/pay-early";
import { easternDateOf } from "../src/lib/rent-reminders";
import { AUTOMATIONS } from "../src/lib/automation-catalog";
import { withNoEmail } from "./test-email-senders";
import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook";
const postWebhook = withNoEmail(realPost);

type Row = Record<string, any>;
const RENTAL = "e4eeb7ca-0000-4000-8000-000000000001";
// Lisette's live subscription on Dec 31 2026: period Dec 25 -> Jan 1 12:00 AM ET,
// pause_collection void until Jan 1 12:00 PM ET.
const JAN1 = 1798779600; // Fri Jan 1, 2027 12:00 AM ET
const JAN1_NOON = 1798822800;
const DEC31_3PM = 1798747200;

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

const weekly = { price: { recurring: { interval: "week", interval_count: 1 } } };
const sub = (over: Row = {}): Row => ({
  id: "sub_test", status: "active", pause_collection: null, cancel_at_period_end: false, cancel_at: null, trial_end: null,
  items: { data: [{ current_period_end: JAN1 + WEEK_SECONDS, ...weekly }] }, metadata: { rental_id: RENTAL }, ...over,
});
const paidRow = (due: string, amount = 350, over: Row = {}): Row => ({ id: `p-${due}`, rental_id: RENTAL, type: "rent", status: "paid", amount, due_date: due, stripe_invoice_id: null, ...over });

function fakeStripe(opts: { sub?: Row; draft?: Row[]; open?: Row[]; updateFails?: boolean } = {}) {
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
        pay: async (...a: any[]) => { calls.push({ op: "inv.pay", args: a }); return { id: a[0], status: "paid" }; },
        retrieve: async (id: string) => ({ id, status: "draft" }),
        listLineItems: async () => ({ data: [] }),
      },
      invoiceItems: { list: async () => ({ data: [] }), create: async (...a: any[]) => { calls.push({ op: "ii.create", args: a }); return {}; } },
      customers: new Proxy({}, { get: () => () => { throw new Error("customers API must not be used (no credits)"); } }),
    },
  };
}

function seed(payments: Row[] = [], on = true) {
  return {
    rentals: [{ id: RENTAL, status: "active", weekly_rate: 350, next_payment_due: "2027-01-08", stripe_subscription_id: "sub_test", stripe_customer_id: "cus_test", autopay_active: true, autopay_next_charge_on: "2027-01-08", application_id: "app-1" }],
    payments, notifications: [], audit_log: [],
    app_settings: on ? [{ key: "automation_controls", value: { off: {}, on: { [PREPAID_SHIFT_SWITCH_KEY]: { at: "2026-12-31", by: "test" } } } }] : [],
  };
}

describe("Autopay stays On through a pause that resumes on its own", () => {
  const lisette = { status: "active", pause_collection: { behavior: "void", resumes_at: JAN1_NOON }, items: { data: [{ current_period_end: JAN1, ...weekly }] } };
  test("Lisette Dec 31: On, next charge Jan 8 (the Jan 1 renewal is voided)", () => {
    expect(autopayActiveFromSubscription(lisette)).toBe(true);
    expect(nextChargeOnFromSubscription(lisette)).toBe("2027-01-08");
  });
  test("keep_as_draft and a resume before the period end", () => {
    const s = { status: "active", pause_collection: { behavior: "keep_as_draft", resumes_at: JAN1 - 3600 }, items: { data: [{ current_period_end: JAN1, ...weekly }] } };
    expect(autopayActiveFromSubscription(s)).toBe(true);
    expect(nextChargeOnFromSubscription(s)).toBe("2027-01-01");
  });
  test("two weeks held: the first renewal after the resume", () => {
    const s = { ...lisette, pause_collection: { behavior: "void", resumes_at: JAN1 + WEEK_SECONDS + 3600 } };
    expect(nextChargeOnFromSubscription(s)).toBe("2027-01-15");
  });
  test("daily plan paused one day", () => {
    const s = { status: "active", pause_collection: { behavior: "void", resumes_at: JAN1 + 3600 }, items: { data: [{ current_period_end: JAN1, price: { recurring: { interval: "day", interval_count: 1 } } }] } };
    expect(nextChargeOnFromSubscription(s)).toBe("2027-01-02");
  });
  test("an open-ended pause is still Off with no next charge", () => {
    const s = { status: "active", pause_collection: { behavior: "void" }, items: { data: [{ current_period_end: JAN1, ...weekly }] } };
    expect(autopayActiveFromSubscription(s)).toBe(false);
    expect(nextChargeOnFromSubscription(s)).toBeNull();
  });
});

describe("prepaidCyclePlan", () => {
  const plan = (s: Row | null, covered: string[], extra: Partial<Parameters<typeof prepaidCyclePlan>[0]> = {}) =>
    prepaidCyclePlan({ sub: s as any, coveredFor: (d) => covered.includes(d), easternDate: easternDateOf, nowSeconds: DEC31_3PM, ...extra });
  test("next week paid by link: move the next charge out one week", () => {
    const p = plan(sub(), ["2027-01-08"]);
    expect(p).toMatchObject({ action: "apply", shiftWeeks: 1, skippedWeeks: ["2027-01-08"], trialEnd: JAN1 + 2 * WEEK_SECONDS, nextChargeOn: "2027-01-15", settleInvoiceId: null });
  });
  test("two weeks prepaid: two weeks; a gap stops the count", () => {
    expect(plan(sub(), ["2027-01-08", "2027-01-15"])).toMatchObject({ shiftWeeks: 2, nextChargeOn: "2027-01-22" });
    expect(plan(sub(), ["2027-01-08", "2027-01-22"])).toMatchObject({ shiftWeeks: 1, nextChargeOn: "2027-01-15" });
  });
  test("re-running after the move changes nothing (idempotent)", () => {
    const moved = sub({ status: "trialing", trial_end: JAN1 + 2 * WEEK_SECONDS, items: { data: [{ current_period_end: JAN1 + 2 * WEEK_SECONDS, ...weekly }] } });
    expect(plan(moved, ["2027-01-08"])).toEqual({ action: "none", reason: "not_covered" });
  });
  test("partial payment, pause, ending, daily: never moved", () => {
    expect(plan(sub(), [])).toEqual({ action: "none", reason: "not_covered" });
    expect(plan(sub({ pause_collection: { behavior: "void", resumes_at: JAN1_NOON } }), ["2027-01-08"])).toEqual({ action: "none", reason: "paused" });
    expect(plan(sub({ cancel_at_period_end: true }), ["2027-01-08"])).toEqual({ action: "none", reason: "canceling" });
    expect(plan(sub({ items: { data: [{ current_period_end: JAN1, price: { recurring: { interval: "day" } } }] } }), ["2027-01-01"])).toEqual({ action: "none", reason: "not_weekly" });
    expect(plan(sub({ status: "canceled" }), ["2027-01-08"])).toEqual({ action: "none", reason: "not_collecting" });
  });
  test("renewal already drafted for the paid week: settle that invoice out of band", () => {
    const s = sub();
    const pending = pendingRenewal([{ id: "in_draft", status: "draft", amountDue: 35000, amountPaid: 0, createdAt: JAN1 + 60, billingReason: "subscription_cycle" }]);
    expect(plan(s, ["2027-01-01"], { pending, nowSeconds: JAN1 + 120 })).toMatchObject({ action: "apply", settleInvoiceId: "in_draft", settleWeek: "2027-01-01", shiftWeeks: 0 });
    expect(plan(s, ["2027-01-01", "2027-01-08"], { pending, nowSeconds: JAN1 + 120 })).toMatchObject({ settleInvoiceId: "in_draft", shiftWeeks: 1, nextChargeOn: "2027-01-15" });
  });
  test("paid or late-fee invoices are never pending renewals", () => {
    expect(pendingRenewal([
      { id: "a", status: "paid", amountDue: 35000, amountPaid: 35000, createdAt: 1 },
      { id: "b", status: "open", amountDue: 10000, amountPaid: 0, createdAt: 2, billingReason: "manual" },
    ])).toBeNull();
  });
  test("minutes from the renewal: leave it to the draft path", () => {
    expect(plan(sub(), ["2027-01-08"], { nowSeconds: JAN1 + WEEK_SECONDS - 60 })).toEqual({ action: "none", reason: "too_close" });
  });
});

describe("applyPrepaidCycle", () => {
  test("switch Off by default: Stripe untouched", async () => {
    expect(AUTOMATIONS.find((a: any) => a.key === PREPAID_SHIFT_SWITCH_KEY)?.defaultOn).toBe(false);
    const db = fakeDb(seed([paidRow("2027-01-08")], false));
    const st = fakeStripe();
    expect(await applyPrepaidCycle(db, st.client, { rentalId: RENTAL, paymentId: "p-2027-01-08" }, { nowSeconds: () => DEC31_3PM })).toEqual({ status: "off" });
    expect(st.calls).toHaveLength(0);
  });
  test("On: moves trial_end, no proration, no credit; Next Charge forward; one bell", async () => {
    const db = fakeDb(seed([paidRow("2027-01-08")]));
    const st = fakeStripe();
    const res = await applyPrepaidCycle(db, st.client, { rentalId: RENTAL, paymentId: "p-2027-01-08" }, { nowSeconds: () => DEC31_3PM });
    expect(res.status).toBe("applied");
    const upd = st.calls.filter((c) => c.op === "sub.update");
    expect(upd).toHaveLength(1);
    expect(upd[0].args[1]).toMatchObject({ trial_end: JAN1 + 2 * WEEK_SECONDS, proration_behavior: "none" });
    expect(upd[0].args[1].metadata.prepaid_weeks).toBe("2027-01-08");
    expect(db._state.rentals[0]).toMatchObject({ autopay_active: true, autopay_next_charge_on: "2027-01-15" });
    expect(db._state.notifications.filter((n: Row) => n.title === "Prepaid Week Skipped")).toHaveLength(1);
  });
  test("one $700 row for two weeks moves autopay two weeks (Stripe test mode, Dec 31)", async () => {
    const db = fakeDb(seed([paidRow("2027-01-08", 700)]));
    const st = fakeStripe();
    const res = await applyPrepaidCycle(db, st.client, { rentalId: RENTAL, paymentId: "x" }, { nowSeconds: () => DEC31_3PM });
    expect(res.status).toBe("applied");
    expect(st.calls.find((c) => c.op === "sub.update")?.args[1].trial_end).toBe(JAN1 + 3 * WEEK_SECONDS);
    expect(db._state.rentals[0].autopay_next_charge_on).toBe("2027-01-22");
  });
  test("spreadMultiWeekRows: only paid rent rows of two weeks or more are split", () => {
    const rows = spreadMultiWeekRows([paidRow("2027-01-08", 875), paidRow("2027-01-01", 350), { ...paidRow("2027-01-15", 700), status: "void" }], 350);
    expect(rows.map((r) => [r.due_date, r.amount, r.status])).toEqual([["2027-01-08", 350, "paid"], ["2027-01-15", 525, "paid"], ["2027-01-01", 350, "paid"], ["2027-01-15", 700, "void"]]);
  });
  test("a half-week payment moves nothing", async () => {
    const db = fakeDb(seed([paidRow("2027-01-08", 175)]));
    const st = fakeStripe();
    expect(await applyPrepaidCycle(db, st.client, { rentalId: RENTAL, paymentId: "x" }, { nowSeconds: () => DEC31_3PM })).toEqual({ status: "skipped", reason: "not_covered" });
    expect(st.calls.filter((c) => c.op === "sub.update" || c.op === "inv.pay")).toHaveLength(0);
  });
  test("Stripe refuses the move: payment stays, staff bell to hold by hand", async () => {
    const db = fakeDb(seed([paidRow("2027-01-08")]));
    const st = fakeStripe({ updateFails: true });
    const res = await applyPrepaidCycle(db, st.client, { rentalId: RENTAL, paymentId: "x" }, { nowSeconds: () => DEC31_3PM });
    expect(res).toMatchObject({ status: "applied", moved: false });
    expect(db._state.notifications.some((n: Row) => n.title === "Prepaid Week: Move Autopay")).toBe(true);
    expect(db._state.rentals[0].autopay_next_charge_on).toBe("2027-01-08");
  });
});

describe("invoice.created for a week paid by link", () => {
  const draft = (over: Row = {}) => ({
    id: "in_draft", object: "invoice", status: "draft", billing_reason: "subscription_cycle", amount_due: 35000,
    subscription: "sub_test", customer: "cus_test", created: JAN1 + 60,
    lines: { data: [{ price: { recurring: { interval: "week" } }, plan: { interval: "week" } }] }, ...over,
  });
  test("On + paid: the draft is marked paid out of band, never charged", async () => {
    const db = fakeDb(seed([paidRow("2027-01-01")]));
    const st = fakeStripe({ draft: [{ id: "in_draft", status: "draft", amount_due: 35000, amount_paid: 0, created: JAN1 + 60, billing_reason: "subscription_cycle" }] });
    await postWebhook({ type: "invoice.created", data: { object: draft() } }, db, "live", { stripe: st.client });
    const pay = st.calls.filter((c) => c.op === "inv.pay");
    expect(pay).toHaveLength(1);
    expect(pay[0].args.slice(0, 2)).toEqual(["in_draft", { paid_out_of_band: true }]);
  });
  test("Off, or the week not paid: Stripe not marked", async () => {
    for (const [on, rows] of [[false, [paidRow("2027-01-01")]], [true, []]] as const) {
      const db = fakeDb(seed([...rows], on));
      const st = fakeStripe({ draft: [{ id: "in_draft", status: "draft", amount_due: 35000, amount_paid: 0, created: JAN1 + 60, billing_reason: "subscription_cycle" }] });
      await postWebhook({ type: "invoice.created", data: { object: draft() } }, db, "live", { stripe: st.client });
      expect(st.calls.filter((c) => c.op === "inv.pay")).toHaveLength(0);
    }
  });
});

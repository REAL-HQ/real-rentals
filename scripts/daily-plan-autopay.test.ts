// Daily autopay (Regina, Nov 30 2026: a $50/day Stripe subscription replaced
// her weekly $350 one). A paid daily invoice moves next_payment_due to the next
// ET day (not period end + 7), starts a daily plan when none is in force, and
// every notice says daily rent. A failed daily charge only alerts staff.
// A paid daily or partial balance row never moves the weekly date a week.
// Behavioral: the real webhook against a fake database and a fake email
// provider. No Stripe or network.
//
// Run: bun test scripts/daily-plan-autopay.test.ts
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
const { invoiceCadence, nextDailyDue, planAfterDailyCharge, rentReasonFor, rentBellTitle, dailyRateOf } = await import("../src/lib/daily-subscription.ts");
const { nextDueAfter } = await import("../src/lib/one-off-payment.ts");
const { rentalLedger } = await import("../src/lib/rental-ledger.ts");
const { autopayBadge } = await import("../src/lib/bookings-list.ts");

const RENTAL = "d8fbb519-db84-4b33-8669-7c62474d6bfd";
const OTHER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const RENTER = "renter@example.com";
// Mon Nov 30 2026 8:05 AM ET, and 11:30 PM ET the same day (Dec 1 04:30 UTC).
const NOV30_0805 = Date.UTC(2026, 10, 30, 13, 5) / 1000;
const NOV30_2330 = Date.UTC(2026, 11, 1, 4, 30) / 1000;
const DAY = 86400;

const seed = (rental: Row = {}, plans: Row = {}) => fakeDb({
  payments: [],
  notifications: [],
  rentals: [{
    id: RENTAL, application_id: "app1", vehicle_id: "veh1", status: "active", weekly_rate: 350,
    next_payment_due: "2026-11-30", payment_status: "current", stripe_subscription_id: "sub_daily", autopay_active: true,
    applications: { email: RENTER, phone: "+15555550100", full_name: "Regina", card_brand: "Visa", card_last4: "4242", card_exp_month: 12, card_exp_year: 2099 },
    vehicles: { license_plate: "SIVZ88" },
    ...rental,
  }],
  app_settings: [{ key: "daily_rent_plans", value: plans }],
});

const dailyLine = (start: number) => ({ amount: 5000, price: { unit_amount: 5000, recurring: { interval: "day", interval_count: 1 } }, period: { start, end: start + DAY } });
const weeklyLine = (start: number) => ({ amount: 35000, price: { unit_amount: 35000, recurring: { interval: "week", interval_count: 1 } }, period: { start, end: start + 7 * DAY } });
const invoice = (over: Row = {}): Row => ({
  id: "in_daily_1", subscription: "sub_daily", status: "paid", billing_reason: "subscription_create",
  amount_due: 5000, amount_paid: 5000, total: 5000, created: NOV30_0805,
  period_start: NOV30_0805, period_end: NOV30_0805,
  lines: { data: [dailyLine(NOV30_0805)] },
  ...over,
});
const failed = (over: Row = {}) => invoice({ id: "in_daily_f", status: "open", amount_paid: 0, attempt_count: 1, billing_reason: "subscription_cycle", ...over });
const bells = (title: string) => (db._state.notifications as Row[]).filter((n) => n.title === title);
const renterMails = () => mails.filter((m) => m.to.includes(RENTER));
const teamMails = () => mails.filter((m) => !m.to.includes(RENTER));
const rental = () => db._state.rentals[0] as Row;
const plans = () => db._state.app_settings[0].value as Record<string, Row>;

beforeEach(() => { mails.length = 0; });

describe("daily cadence detection", () => {
  test("a day-interval price is daily; a week-interval price is weekly", () => {
    expect(invoiceCadence(invoice())).toBe("daily");
    expect(invoiceCadence(invoice({ lines: { data: [weeklyLine(NOV30_0805)] } }))).toBe("weekly");
  });
  test("newer API lines (no interval): the daily metadata reason, or a one-day line period", () => {
    expect(invoiceCadence({ lines: { data: [{ amount: 5000 }] }, parent: { subscription_details: { metadata: { reason: "daily_rent_autopay" } } } })).toBe("daily");
    expect(invoiceCadence({ lines: { data: [{ amount: 5000, period: { start: NOV30_0805, end: NOV30_0805 + DAY } }] } })).toBe("daily");
    expect(invoiceCadence({ lines: { data: [{ amount: 35000, period: { start: NOV30_0805, end: NOV30_0805 + 7 * DAY } }] } })).toBe("weekly");
    expect(invoiceCadence({})).toBe("weekly");
    expect(invoiceCadence(null)).toBe("weekly");
  });
  test("next daily due is the next ET day, even for a charge late at night ET", () => {
    expect(nextDailyDue(invoice())).toBe("2026-12-01");
    expect(nextDailyDue(invoice({ created: NOV30_2330 }))).toBe("2026-12-01");
  });
  test("wording and rate", () => {
    expect(rentReasonFor("daily")).toBe("daily rent");
    expect(rentReasonFor("weekly")).toBe("weekly rent");
    expect(rentBellTitle("daily", "paid")).toBe("Daily Rent Paid");
    expect(rentBellTitle("daily", "failed")).toBe("Daily Rent Failed");
    expect(rentBellTitle("weekly", "paid")).toBe("Weekly Rent Paid");
    expect(dailyRateOf(invoice())).toBe(50);
    expect(dailyRateOf({ lines: { data: [{ pricing: { unit_amount_decimal: "5000" } }] } })).toBe(50);
  });
  test("plan: an ended plan is replaced from the charge day; a plan in force is kept", () => {
    expect(planAfterDailyCharge({ dailyRate: 50, startsOn: "2026-11-16", endsOn: "2026-11-28" }, 50, "2026-11-30", "sub_daily"))
      .toMatchObject({ dailyRate: 50, startsOn: "2026-11-30", endsOn: null });
    expect(planAfterDailyCharge(null, 50, "2026-11-30", null)).toMatchObject({ startsOn: "2026-11-30" });
    expect(planAfterDailyCharge({ dailyRate: 50, startsOn: "2026-11-30", endsOn: null }, 50, "2026-12-01", null)).toBeNull();
    expect(planAfterDailyCharge(null, null, "2026-11-30", null)).toBeNull();
  });
});

describe("webhook: paid daily invoice", () => {
  test("records $50 rent for Nov 30, next due Dec 1, starts a daily plan, says daily rent", async () => {
    db = seed({}, { [OTHER]: { dailyRate: 40, startsOn: "2026-11-01", endsOn: null }, [RENTAL]: { dailyRate: 50, startsOn: "2026-11-16", endsOn: "2026-11-28" } });
    expect((await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: invoice() } }, db, "live")).status).toBe(200);
    const pay = db._state.payments as Row[];
    expect(pay).toHaveLength(1);
    expect(pay[0]).toMatchObject({ rental_id: RENTAL, amount: 50, type: "rent", status: "paid", due_date: "2026-11-30" });
    expect(rental()).toMatchObject({ next_payment_due: "2026-12-01", payment_status: "current" });
    expect(bells("Daily Rent Paid")).toHaveLength(1);
    expect(bells("Daily Rent Paid")[0].body).toBe("$50.00 daily rent");
    expect(bells("Weekly Rent Paid")).toHaveLength(0);
    expect(renterMails().filter((m) => m.subject.startsWith("Payment Received"))).toHaveLength(1);
    expect(renterMails()[0].html).toContain("daily rent");
    expect(renterMails()[0].html).not.toContain("weekly rent");
    expect(plans()[RENTAL]).toMatchObject({ dailyRate: 50, startsOn: "2026-11-30", endsOn: null });
    expect(plans()[OTHER]).toEqual({ dailyRate: 40, startsOn: "2026-11-01", endsOn: null });
  });
  test("the next day's renewal moves the date one day, and a replay changes nothing", async () => {
    db = seed();
    await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: invoice() } }, db, "live");
    const renew = invoice({ id: "in_daily_2", billing_reason: "subscription_cycle", created: NOV30_0805 + DAY, period_start: NOV30_0805, period_end: NOV30_0805 + DAY, lines: { data: [dailyLine(NOV30_0805 + DAY)] } });
    await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: renew } }, db, "live");
    await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: renew } }, db, "live");
    expect(rental().next_payment_due).toBe("2026-12-02");
    expect((db._state.payments as Row[]).map((p) => p.due_date)).toEqual(["2026-11-30", "2026-12-01"]);
    expect(bells("Daily Rent Paid")).toHaveLength(2);
  });
  test("a late retry of an older day's invoice never moves the date back", async () => {
    db = seed({ next_payment_due: "2026-12-03" });
    await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: invoice() } }, db, "live");
    expect(rental().next_payment_due).toBe("2026-12-03");
  });
});

describe("webhook: weekly invoices keep the old behavior", () => {
  test("paid weekly invoice: period end + 7 and Weekly Rent Paid, no daily plan", async () => {
    db = seed({ next_payment_due: "2026-11-23" });
    const wk = invoice({ id: "in_week", amount_due: 35000, amount_paid: 35000, total: 35000, billing_reason: "subscription_cycle", period_start: NOV30_0805 - 7 * DAY, period_end: NOV30_0805, lines: { data: [weeklyLine(NOV30_0805)] } });
    await postVerifiedPaymentWebhook({ type: "invoice.paid", data: { object: wk } }, db, "live");
    expect(rental().next_payment_due).toBe("2026-12-07");
    expect(bells("Weekly Rent Paid")).toHaveLength(1);
    expect(bells("Weekly Rent Paid")[0].body).toBe("$350.00 weekly rent");
    expect(plans()[RENTAL]).toBeUndefined();
  });
});

describe("webhook: failed daily charge", () => {
  test("staff bell and team alert only: no renter email or text, date unchanged", async () => {
    db = seed({ next_payment_due: "2026-12-01" });
    const texts: unknown[] = [];
    const deps = { sendSms: async (...a: unknown[]) => { texts.push(a); return { ok: true } as any; } };
    expect((await postVerifiedPaymentWebhook({ type: "invoice.payment_failed", data: { object: failed({ created: NOV30_0805 + DAY }) } }, db, "live", deps)).status).toBe(200);
    expect(bells("Daily Rent Failed")).toHaveLength(1);
    expect(bells("Daily Rent Failed")[0].body).toContain("$50.00 daily rent did not go through");
    expect(bells("Weekly Rent Failed")).toHaveLength(0);
    expect(renterMails()).toHaveLength(0);
    expect(texts).toHaveLength(0);
    expect(teamMails().length).toBeGreaterThanOrEqual(1);
    expect(rental()).toMatchObject({ next_payment_due: "2026-12-01", payment_status: "past_due" });
    expect((db._state.payments as Row[])[0]).toMatchObject({ status: "failed", failure_reason: "Daily rent charge failed" });
  });
  test("a replayed failure alerts staff once", async () => {
    db = seed();
    for (let i = 0; i < 3; i++) await postVerifiedPaymentWebhook({ type: "invoice.payment_failed", data: { object: failed() } }, db, "live");
    expect(bells("Daily Rent Failed")).toHaveLength(1);
    expect(renterMails()).toHaveLength(0);
  });
});

describe("nextDueAfter: only a full week moves the weekly date", () => {
  const alloc = (dueDate: string, amount: number, paidInFull = true) => ({ dueDate, applied: amount, row: { id: "r" + dueDate, due_date: dueDate, amount, balance_due: amount, late_fees: 0, status: "current" } as any, rentOwed: amount, paidInFull, lateFees: 0 });
  test("Regina, Nov 29: a paid $100 balance row due Nov 29 leaves Nov 30 alone (was Dec 6)", () => {
    expect(nextDueAfter("2026-11-30", [alloc("2026-11-29", 100)], 350)).toBe("2026-11-30");
  });
  test("a full $350 week still moves the date a week", () => {
    expect(nextDueAfter("2026-11-23", [alloc("2026-11-23", 350)], 350)).toBe("2026-11-30");
  });
  test("a daily row before a full week: the full week decides", () => {
    expect(nextDueAfter("2026-11-23", [alloc("2026-11-22", 50), alloc("2026-11-23", 350)], 350)).toBe("2026-11-30");
  });
  test("a week with no open row (owed at the weekly rate) counts as a full week", () => {
    expect(nextDueAfter("2026-11-23", [{ dueDate: "2026-11-23", applied: 350, row: null, rentOwed: 350, paidInFull: true, lateFees: 0 }], 350)).toBe("2026-11-30");
  });
  test("no weekly rate given: the old rule (any week paid in full)", () => {
    expect(nextDueAfter("2026-11-30", [alloc("2026-11-29", 100)])).toBe("2026-12-06");
    expect(nextDueAfter("2026-11-30", [alloc("2026-11-29", 100)], 0)).toBe("2026-12-06");
  });
});

describe("Bookings Due on a daily plan", () => {
  const ledger = (today: string, payments: Row[]) => rentalLedger({
    today,
    rental: { id: RENTAL, weeklyRate: 350, nextPaymentDue: "2026-12-06", autopayActive: true, stripeSubscriptionId: "sub_daily" } as any,
    payments: payments as any,
    dailyPlan: { dailyRate: 50, startsOn: "2026-11-30", endsOn: null },
  });
  const paid = (d: string) => ({ id: "p" + d, rentalId: RENTAL, type: "rent", status: "paid", amount: 50, dueDate: d, paidDate: d, stripeInvoiceId: "in_" + d });
  test("paid for today: Due is tomorrow, Upcoming, $50; never the weekly date", () => {
    const l = ledger("2026-11-30", [paid("2026-11-30")]);
    expect(l.cadence).toBe("daily");
    expect(l.nextRentDue).toBe("2026-12-01");
    expect(l.rentStatus).toBe("upcoming");
    expect(l.upcoming).toEqual({ date: "2026-12-01", amount: 50 });
    expect(l.owedNow).toBe(0);
  });
  test("today not charged yet: Due today for $50, not overdue", () => {
    const l = ledger("2026-12-01", [paid("2026-11-30")]);
    expect(l.nextRentDue).toBe("2026-12-01");
    expect(l.rentStatus).toBe("due");
    expect(l.owedNow).toBe(50);
    expect(l.overdueDays).toBe(0);
  });
  test("detail badge shows the daily rate", () => {
    expect(autopayBadge({ autopayActive: true, nextPaymentDue: "2026-12-01", weeklyRate: 350, dailyRate: 50 })).toBe("Autopay On · Next Charge Dec 1, 2026 · $50.00/Day");
    expect(autopayBadge({ autopayActive: true, nextPaymentDue: "2026-11-30", weeklyRate: 350 })).toBe("Autopay On · Next Charge Nov 30, 2026 · $350.00");
  });
});

// Audit sync fixes (Dec 27 2026):
// 1. A retried payment_intent.succeeded dates paid_date on the day Stripe collected it (ET), not pi.created.
// 2. Earnings This Week across New Year (Dec 27 2026 - Jan 2 2027) includes Jan 1-2 upcoming rent; December is unchanged.
// 3. Payments Due This Week / Expected count an open toll on a closed rental due this week.
//
// Run: bun test scripts/audit-sync-fixes.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { withNoEmail } from "./test-email-senders";
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { postVerifiedPaymentWebhook as realPost } from "../src/routes/api/public/payments/webhook";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { metricsScope, scopedOutlook } from "../src/lib/earnings-metrics";
import { buildLedgerSnapshot, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { buildWeekCalendar } from "../src/lib/week-calendar";

const post = withNoEmail(realPost);

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    let op: "select" | "insert" | "update" = "select";
    let patch: Row | null = null;
    let inserted: Row | Row[] | null = null;
    let single = false;
    const filters: ((r: Row) => boolean)[] = [];
    const orPredicate = (expr: string) => (row: Row) => expr.split(",").map((p) => p.trim()).some((p) => {
      const [col, o, ...rest] = p.split(".");
      const val = rest.join(".");
      if (o === "is" && val === "null") return row[col] == null;
      if (o === "neq") return String(row[col] ?? "") !== val;
      if (o === "eq") return String(row[col] ?? "") === val;
      return false;
    });
    const b: any = {
      select() { return b; },
      insert(r: Row) { op = "insert"; inserted = r; return b; },
      upsert(r: Row) { op = "insert"; inserted = r; return b; },
      update(p: Row) { op = "update"; patch = p; return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      or(expr: string) { filters.push(orPredicate(expr)); return b; },
      gte() { return b; }, lte() { return b; }, gt() { return b; }, lt() { return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      not() { return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      limit() { return b; },
      order() { return b; },
      then(res: any, rej: any) { return Promise.resolve().then(run).then(res, rej); },
    };
    function run() {
      const match = () => state[table].filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const rows = (Array.isArray(inserted) ? inserted : [inserted]).map((r, i) => ({ id: `gen-${i}`, ...r }));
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

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const ROW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RENTAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("webhook paid_date on a retried payment", () => {
  const seed = () => fakeDb({
    payments: [{ id: ROW, rental_id: RENTAL, status: "failed", balance_due: 50, failure_reason: "card_declined", paid_date: null, notified_status: "failed", stripe_payment_intent_id: "pi_regina" }],
    rentals: [{ id: RENTAL, application_id: null, vehicle_id: null, status: "active" }],
    notifications: [],
  });
  // Regina: first attempt Dec 24, collected Dec 27 2026 12:18 AM ET (05:18 UTC).
  const pi = (extra: Row = {}) => ({
    id: "pi_regina", object: "payment_intent", amount: 5000, amount_received: 5000, status: "succeeded",
    created: unix("2026-12-24T15:00:00Z"), latest_charge: "ch_regina",
    metadata: { rentalId: RENTAL, reason: "rent", paymentIds: ROW }, ...extra,
  });

  test("uses the payment_intent.succeeded event time in ET, not the first attempt", async () => {
    const db = seed();
    const res = await post({ type: "payment_intent.succeeded", created: unix("2026-12-27T05:18:00Z"), data: { object: pi() } }, db, "live");
    expect(res.status).toBe(200);
    expect(db._state.payments[0].status).toBe("paid");
    expect(db._state.payments[0].paid_date).toBe("2026-12-27");
  });

  test("uses the expanded succeeded charge's time when present", async () => {
    const db = seed();
    await post({ type: "payment_intent.succeeded", created: unix("2026-12-28T05:18:00Z"), data: { object: pi({ latest_charge: { id: "ch_regina", created: unix("2026-12-27T05:18:00Z") } }) } }, db, "live");
    expect(db._state.payments[0].paid_date).toBe("2026-12-27");
  });

  test("late-evening ET success stays on the ET day", async () => {
    const db = seed();
    // Dec 26 11:30 PM ET = Dec 27 04:30 UTC.
    await post({ type: "payment_intent.succeeded", created: unix("2026-12-27T04:30:00Z"), data: { object: pi() } }, db, "live");
    expect(db._state.payments[0].paid_date).toBe("2026-12-26");
  });

  test("legacy intent keyed by id is dated on the success event too", async () => {
    const db = fakeDb({
      payments: [{ id: ROW, rental_id: RENTAL, status: "failed", balance_due: 50, paid_date: null, stripe_payment_intent_id: "pi_regina" }],
      rentals: [{ id: RENTAL, status: "active" }],
      notifications: [],
    });
    await post({ type: "payment_intent.succeeded", created: unix("2026-12-27T05:18:00Z"), data: { object: pi({ metadata: { rentalId: RENTAL, reason: "rent" } }) } }, db, "live");
    expect(db._state.payments[0].status).toBe("paid");
    expect(db._state.payments[0].paid_date).toBe("2026-12-27");
  });
});

describe("Earnings This Week across New Year", () => {
  const today = "2026-12-27";
  const rentalRows = [
    { id: "arielle", status: "active", driver_id: "d-a", vehicle_id: "car-a", start_date: "2026-11-06", end_date: null, weekly_rate: 350, next_payment_due: "2027-01-01", autopay_active: true, stripe_subscription_id: "sub_a" },
    { id: "lisette", status: "active", driver_id: "d-l", vehicle_id: "car-l", start_date: "2026-11-06", end_date: null, weekly_rate: 350, next_payment_due: "2027-01-01", autopay_active: true, stripe_subscription_id: "sub_l" },
  ];
  const dailyPlans = new Map([["regina", { dailyRate: 50, startsOn: "2026-12-20", endsOn: null } as any]]);
  const rows = [...rentalRows, { id: "regina", status: "active", driver_id: "d-r", vehicle_id: "car-r", start_date: "2026-12-20", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-28", autopay_active: false, stripe_subscription_id: null }];

  test("Jan 1-2 rent is in the outlook and in This Week", () => {
    const o = buildEarningsOutlook({ today, rentalRows: rows, payments: [], dailyPlans });
    expect(o.upcomingThrough).toBe("2027-01-02");
    const jan = o.entries.filter((e) => e.day && e.day >= "2027-01-01" && e.day <= "2027-01-02").reduce((s, e) => s + e.upcomingCents, 0);
    expect(jan).toBe(80000); // Arielle 350 + Lisette 350 + Regina 50 + 50
    const week = scopedOutlook(o, metricsScope({ year: 2026, month: 12, today, week: "2026-12-27" }))!;
    expect(week.upcomingCents).toBeGreaterThanOrEqual(80000);
    expect(week.byMonth.get("2027-01")?.upcomingCents ?? 0).toBe(80000);
  });

  test("December This Month, This Year and All Time are unchanged by the January days", () => {
    const o = buildEarningsOutlook({ today, rentalRows: rows, payments: [], dailyPlans });
    const decOnly = { ...o, entries: o.entries.filter((e) => e.month === "2026-12") };
    for (const scope of [
      metricsScope({ year: 2026, month: 12, today }),
      metricsScope({ year: 2026, month: null, today }),
      metricsScope({ year: null, month: null, today }),
    ]) {
      expect(scopedOutlook(o, scope)!.upcomingCents).toBe(scopedOutlook(decOnly, scope)!.upcomingCents);
      expect(o.entries.some((e) => e.month === "2027-01" && e.upcomingCents > 0)).toBe(true);
    }
  });

  test("a week inside the year still ends the outlook on Dec 31", () => {
    const o = buildEarningsOutlook({ today: "2026-12-04", rentalRows: rows, payments: [] });
    expect(o.upcomingThrough).toBe("2026-12-31");
  });
});

describe("closed rental open toll due this week", () => {
  const today = "2026-12-27";
  const rentals = [
    { id: "act", status: "active", driver_id: "d1", vehicle_id: "v1", start_date: "2026-11-05", weekly_rate: 350, next_payment_due: "2026-12-31", autopay_active: true, stripe_subscription_id: "s1" },
    { id: "james", status: "closed", driver_id: "d2", vehicle_id: "v2", start_date: "2026-10-01", end_date: "2026-12-20", weekly_rate: 375 },
  ].map((r) => ledgerRentalFromRow(r as Record<string, unknown>));
  const base = { driver_id: null, reason: null, notes: null, late_fees: 0, net_collected: null, refunded_amount: 0, paid_date: null, stripe_paid_at: null, created_at: "2026-12-20T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, vehicle_id: null, failure_reason: null };
  const pay = (p: Record<string, unknown>) => ledgerPaymentFromRow({ ...base, ...p });
  const payments = [
    pay({ id: "toll-j", rental_id: "james", type: "toll", status: "pending", amount: 91.22, balance_due: 91.22, due_date: "2026-12-30" }),
    pay({ id: "toll-c", rental_id: "james", type: "toll", status: "collections", amount: 40, balance_due: 40, due_date: "2026-12-30" }),
    pay({ id: "rent-j", rental_id: "james", type: "rent", status: "pending", amount: 375, balance_due: 375, due_date: "2026-12-31" }),
  ];

  test("Due This Week and Expected include the closed rental toll, not collections or closed rent", () => {
    const without = buildLedgerSnapshot({ today, rentals, payments: [] });
    const snap = buildLedgerSnapshot({ today, rentals, payments });
    expect(Math.round((snap.dueThisWeek.total - without.dueThisWeek.total) * 100)).toBe(9122);
    expect(Math.round((snap.thisWeek.expected.total - without.thisWeek.expected.total) * 100)).toBe(9122);
    expect(snap.dueThisWeek.items.filter((i) => i.rentalId === "james").map((i) => i.amount)).toEqual([91.22]);
  });

  test("Expected matches the week calendar total", () => {
    // Without the Collections row (the calendar still lists Collections rows; the cards never count them).
    const open = payments.filter((p) => p.id !== "toll-c");
    const snap = buildLedgerSnapshot({ today, rentals, payments: open });
    const cal = buildWeekCalendar({ today, day: today, rentals, payments: open });
    expect(Math.round(snap.thisWeek.expected.total * 100)).toBe(Math.round(cal.totals.projected * 100));
  });

  test("an active rental's toll is not counted twice", () => {
    const activeToll = [pay({ id: "toll-a", rental_id: "act", type: "toll", status: "pending", amount: 20, balance_due: 20, due_date: "2026-12-30" })];
    const snap = buildLedgerSnapshot({ today, rentals, payments: activeToll });
    expect(snap.dueThisWeek.items.filter((i) => i.amount === 20).length).toBe(1);
  });
});

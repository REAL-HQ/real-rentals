// Rent reminder amounts: a reminder quotes the rent for the week its link pays,
// never the renter's whole balance (rent + late fees + tolls).
//
// Damon Sykes (CZ06DA), Jan 1 2027 10:05 AM ET: "Your weekly payment of $803.02 is
// 1 day(s) late... Pay this week's $803.02 invoice here", while rent invoice
// WTQPN3BV-0016 was $350. The rest was a $50 late fee and a $403.02 toll bill.
// Dec 30 2026 heads-up: "weekly rental payment of $403.02" (the toll bill).
//
// Run: bun test scripts/reminder-amounts.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { DEFAULT_TEMPLATES, renderReminder } from "../src/lib/rent-reminders";
import { loadBillingStates, reminderRentQuote, runRentReminders, type StripeBillingSnapshot } from "../src/lib/rent-reminders.server";
import { loadRenterBalance } from "../src/lib/renter-balance.server";
import { netBalanceDue } from "../src/lib/renter-balance";

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    const filters: ((r: Row) => boolean)[] = [];
    let single = false;
    const b: any = {
      select() { return b; },
      insert(r: Row) { (state[table] ??= []).push(...(Array.isArray(r) ? r : [r])); return b; },
      upsert(r: Row) { return b.insert(r); },
      update() { return b; },
      eq(c: string, v: any) { filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: any) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, vs: any[]) { filters.push((r) => vs.includes(r[c])); return b; },
      is(c: string, v: any) { filters.push((r) => (r[c] ?? null) === v); return b; },
      lt(c: string, v: any) { filters.push((r) => String(r[c]) < String(v)); return b; },
      gte(c: string, v: any) { filters.push((r) => String(r[c]) >= String(v)); return b; },
      not() { return b; }, or() { return b; },
      maybeSingle() { single = true; return b; },
      single() { single = true; return b; },
      limit() { return b; }, order() { return b; },
      then(res: any, rej: any) {
        const hit = state[table].filter((r) => filters.every((f) => f(r)));
        return Promise.resolve({ data: single ? hit[0] ?? null : hit, error: null }).then(res, rej);
      },
    };
    return b;
  }
  return { from, rpc: async () => ({ data: null, error: null }), _state: state };
}

const at = (isoDate: string, hourEt: number, min = 0) =>
  new Date(Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10), hourEt + 5, min));

const DAMON = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const APP = "33333333-3333-4333-8333-333333333333";
const INVOICE_URL = "https://invoice.stripe.com/i/acct_1TwBPNGsNNO50lXb/live_damon0016?s=ap";

const switches = (on: string[]) => ({
  key: "automation_controls",
  value: { off: {}, on: Object.fromEntries(on.map((k) => [k, { at: "2026-12-01", by: "test" }])) },
});
const ALL = ["rent_reminder_due_tomorrow", "rent_reminder_due_today", "rent_reminder_overdue", "rent_reminder_daily"];

type Opts = { toll?: boolean; lateFee?: boolean; rentStatus?: string; nextDue?: string; daily?: boolean; manual?: boolean };
function damonDb(o: Opts = {}) {
  const rentStatus = o.rentStatus ?? "failed";
  const payments: Row[] = [
    { id: "rent-prev", rental_id: DAMON, driver_id: APP, type: "rent", status: "paid", amount: 350, balance_due: 0, late_fees: 0, due_date: "2026-12-24", paid_date: "2026-12-24" },
    {
      id: "rent-1231", rental_id: DAMON, driver_id: APP, type: "rent", status: rentStatus, amount: 350,
      balance_due: rentStatus === "paid" ? 0 : 350, late_fees: 0, due_date: "2026-12-31",
      paid_date: rentStatus === "paid" ? "2027-01-01" : null, stripe_invoice_id: "in_WTQPN3BV_0016",
    },
  ];
  if (o.lateFee) payments.push({ id: "late-1", rental_id: DAMON, driver_id: APP, type: "late_fee", status: "unpaid", amount: 50, balance_due: 50, due_date: "2027-01-01", notes: "Late fee invoice" });
  if (o.toll ?? true) payments.push({ id: "toll-1", rental_id: DAMON, driver_id: APP, type: "toll", status: "unpaid", amount: 403.02, balance_due: 403.02, due_date: "2026-12-23", reason: "FDOT toll bill" });
  const settings: Row[] = [switches(ALL)];
  if (o.daily) settings.push({ key: "daily_rent_plans", value: { [DAMON]: { dailyRate: 50, startsOn: "2026-12-28", endsOn: null } } });
  return fakeDb({
    app_settings: settings,
    rentals: [{
      id: DAMON, application_id: APP, driver_id: APP, vehicle_id: "veh-cz06da", status: "active", weekly_rate: 350,
      next_payment_due: o.nextDue ?? "2026-12-31", start_date: "2026-11-01",
      stripe_subscription_id: o.manual ? null : "sub_damon", stripe_customer_id: o.manual ? null : "cus_damon",
    }],
    applications: [{ id: APP, full_name: "Damon Sykes", phone: "8135550199", email: "damon@example.com" }],
    payments,
    rent_reminder_log: [],
    rent_late_fee_waivers: [],
  });
}

const failedSnap = (createdOn: string, amountDue = 350): StripeBillingSnapshot => ({
  nextChargeOn: "2027-01-07",
  failedInvoices: [{ id: "in_WTQPN3BV_0016", hostedUrl: INVOICE_URL, amountDue, createdOn, createdAt: Math.floor(at(createdOn, 9).getTime() / 1000) }],
});
const okSnap = (nextChargeOn: string): StripeBillingSnapshot => ({ nextChargeOn, failedInvoices: [] });

async function run(db: any, now: Date, snap: StripeBillingSnapshot | null) {
  const sms: any[] = [];
  const email: any[] = [];
  const res = await runRentReminders(db, {
    now,
    stripeSnapshot: async () => snap,
    stripePaidInvoices: async () => [],
    pauseCheck: async () => ({ paused: false }) as any,
    staffPauseCheck: async () => ({ paused: false }) as any,
    sendSms: async (a: any) => { sms.push(a); return { ok: true }; },
    sendEmail: async (a: any) => { email.push(a); return { ok: true }; },
  });
  return { sms, email, res };
}

describe("reminder amounts quote the rent, not the whole balance", () => {
  test("fixture: Damon's whole balance on Jan 1 is $803.02 (rent $350 + late fee $50 + toll $403.02)", async () => {
    const db = damonDb({ lateFee: true });
    const bal = await loadRenterBalance(db, DAMON, { today: "2027-01-01" });
    expect(bal).toBeTruthy();
    expect(netBalanceDue(bal!)).toBe(803.02);
  });

  test("Jan 1 daily notice: $350 rent invoice, not $803.02", async () => {
    const db = damonDb({ lateFee: true });
    const { sms } = await run(db, at("2027-01-01", 10, 5), failedSnap("2026-12-31"));
    const t = sms.find((s) => s.rentalId === DAMON);
    expect(t).toBeTruthy();
    expect(t.body).toContain("$350");
    expect(t.body).not.toContain("$803.02");
    expect(t.body).not.toContain("$403.02");
    expect(t.body).not.toMatch(/autopay|card on file/i);
  });

  test("rent invoice with a synced late fee line: the invoice's own amount due", async () => {
    const db = damonDb({ lateFee: false });
    const { sms } = await run(db, at("2027-01-01", 10, 5), failedSnap("2026-12-31", 400));
    const t = sms.find((s) => s.rentalId === DAMON);
    expect(t).toBeTruthy();
    expect(t.body).toContain("$400");
    expect(t.body).not.toContain("$753.02");
  });

  test("Dec 30 heads-up with only the toll bill open: quotes the $350 rent, never the $403.02 toll", async () => {
    const db = damonDb({ rentStatus: "upcoming", nextDue: "2026-12-31" });
    const { sms, res } = await run(db, at("2026-12-30", 10, 5), okSnap("2026-12-31"));
    const t = sms.find((s) => s.rentalId === DAMON);
    expect(t).toBeTruthy();
    expect(t.kind).toBe("rent_reminder_due_tomorrow");
    expect(t.body).toContain("weekly rental payment of $350");
    expect(t.body).not.toContain("$403.02");
  });

  test("toll-only balance: no reminder calls the toll a weekly payment", async () => {
    const db = damonDb({ rentStatus: "upcoming", nextDue: "2027-01-07" });
    for (const [d, h] of [["2026-12-31", 12], ["2027-01-01", 11], ["2027-01-02", 11]] as const) {
      const { sms, email } = await run(db, at(d, h), okSnap("2027-01-07"));
      for (const m of [...sms.map((s) => s.body), ...email.map((e) => e.text)]) expect(m).not.toContain("$403.02");
    }
  });

  test("normal renter: $350 stays $350 on the heads-up and the daily notice", async () => {
    const a = await run(damonDb({ toll: false, rentStatus: "upcoming" }), at("2026-12-30", 10, 5), okSnap("2026-12-31"));
    expect(a.sms.find((s) => s.rentalId === DAMON)?.body).toContain("$350");
    const b = await run(damonDb({ toll: false }), at("2027-01-01", 10, 5), failedSnap("2026-12-31"));
    const body = b.sms.find((s) => s.rentalId === DAMON)?.body ?? "";
    expect(body).toContain("$350");
    expect(body).not.toContain("$403.02");
  });

  test("sending is unchanged: the toll does not add or remove a reminder", async () => {
    const withToll = await run(damonDb({ lateFee: true }), at("2027-01-01", 10, 5), failedSnap("2026-12-31"));
    const noToll = await run(damonDb({ toll: false }), at("2027-01-01", 10, 5), failedSnap("2026-12-31"));
    expect(withToll.sms.length).toBe(noToll.sms.length);
    expect(withToll.sms.length).toBe(1);
  });

  test("daily plan: the quote is the daily rent, never the toll (and no weekly text is sent)", async () => {
    const db = damonDb({ daily: true, manual: true, rentStatus: "unpaid" });
    const { states } = await loadBillingStates(db, { stripePaidInvoices: async () => [] }, "2027-01-01");
    const s = states.find((x) => x.rentalId === DAMON)!;
    expect(s.dailyPlan).toBeTruthy();
    const bal = await loadRenterBalance(db, DAMON, { today: "2027-01-01" });
    const rentOnly = bal!.ledger.owedByKind.rent > 0.004 ? bal!.ledger.owedByKind.rent : bal!.ledger.upcoming?.amount ?? null;
    expect(s.netDue ?? null).toBe(rentOnly == null ? null : Math.round(rentOnly * 100) / 100);
    expect(bal!.ledger.owedByKind.toll).toBe(403.02);
    if (s.netDue != null) expect(s.netDue).not.toBe(Math.round((rentOnly! + 403.02) * 100) / 100);
    const { sms } = await run(db, at("2027-01-01", 11), null);
    expect(sms.filter((m) => m.rentalId === DAMON)).toHaveLength(0);
  });

  test("manual payer overdue with a toll: rent only", async () => {
    const db = damonDb({ manual: true, rentStatus: "unpaid", lateFee: true });
    const { states } = await loadBillingStates(db, { stripePaidInvoices: async () => [] }, "2027-01-01");
    const s = states.find((x) => x.rentalId === DAMON)!;
    expect(s.mode).toBe("manual");
    const r = renderReminder(DEFAULT_TEMPLATES, "overdue", s, at("2027-01-01", 18));
    expect(r).toBeTruthy();
    expect(r!.sms).not.toContain("$403.02");
    expect(r!.sms).toContain("$350");
  });
});

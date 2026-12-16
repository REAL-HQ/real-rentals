// Bookings > Active, Status column: Late shows the fees recorded on the unpaid rent rows (the same
// figure as Fees in the Due cell), and special deals (paused, waived, capped) show beside it.
// Covers the Dec 12 2026 screenshot: Schrita Thomas (EC78YX) showed $50 while Due said $100, and
// Damon Sykes (CZO6DA) showed no fee at all. Also the proposed cap table and that the daily sweep honors it.
//
// Run: bun test scripts/status-late-fees.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error(`network refused in test: ${url}`); }) as any;

const L = await import("@/lib/late-fee-ledger");
const LF = await import("@/lib/late-fees.server");
const S = await import("@/lib/late-fee-forgiveness.server");
const D = await import("@/lib/late-fee-deals");
const { buildActiveRentalRows } = await import("@/lib/active-rentals");
const RR = await import("@/lib/rent-reminders");

const PROD = L.ledgerPolicyFrom({ enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true });
const SWEEP = LF.normalizePolicy({ enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true });
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const read = (p: string) => readFileSync(p, "utf8");

type Row = Record<string, any>;
function fakeDb(seed: Record<string, Row[]>, opts: { missing?: string[] } = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let n = 1;
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false; let lim: number | null = null; let wantRows = false; let conflict: string[] = [];
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => { wantRows = true; return q; },
      insert: (r: any) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      upsert: (r: Row, o: any) => { op = "upsert"; payload = r; conflict = String(o?.onConflict ?? "").split(",").filter(Boolean); return q; },
      delete: () => { op = "delete"; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      gte: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") >= String(v)); return q; },
      lt: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") < String(v)); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      order: () => q,
      limit: (x: number) => { lim = x; return q; },
      maybeSingle: () => { single = true; return q; },
      single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      if (opts.missing?.includes(table)) return { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } };
      const rows = state[table];
      if (op === "insert") {
        const made = (Array.isArray(payload) ? payload : [payload]).map((p) => ({ id: `${table}-${n++}`, ...p }));
        rows.push(...made);
        return { data: wantRows ? (single ? { id: made[0].id } : made.map((m) => ({ id: m.id }))) : null, error: null };
      }
      if (op === "upsert") {
        const hit = rows.find((r) => conflict.length && conflict.every((k) => r[k] === payload[k]));
        if (hit) Object.assign(hit, payload);
        const r = hit ?? { id: `${table}-${n++}`, ...payload };
        if (!hit) rows.push(r);
        return { data: single ? { id: r.id } : [{ id: r.id }], error: null };
      }
      let m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "delete") { state[table] = rows.filter((r) => !m.includes(r)); return { data: null, error: null }; }
      if (op === "update") { for (const r of m) Object.assign(r, payload); return { data: wantRows ? m.map((r) => ({ ...r })) : null, error: null }; }
      if (lim != null) m = m.slice(0, lim);
      return { data: single ? m[0] ?? null : m.map((r) => ({ ...r })), error: null };
    }
    return q;
  }
  return { from, state };
}

const POLICY_ROW = { key: "late_fee_policy", value: { enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true } };

describe("the Dec 12 screenshot, with live-shaped rows", () => {
  // Rent rows as they sit in production on Dec 12 2026: $350 rent plus $100 recorded late fees, balance $450.
  const fact = (o: Record<string, unknown>) => ({ rentalId: "r", status: "overdue", paidDate: null, dueDate: null, createdAt: "2026-12-09T18:23:00Z", stripeInvoiceId: null, stripePaymentIntentId: null, type: "rent", amount: 350, ...o }) as any;
  const board = (rentalId: string, name: string, due: string, startDate: string) => buildActiveRentalRows({
    today: "2026-12-12",
    rentals: [{ id: rentalId, driverId: "d", driverName: name, applicationId: "a", vehicleId: null, vehicleLabel: "Car", startDate, weeklyRate: 350, nextPaymentDue: due }],
    payments: { ok: true, rows: [fact({ rentalId, id: `p-${rentalId}`, dueDate: due, balanceDue: 450, lateFees: 100 })] },
    issues: { ok: true, rows: [] }, incidents: { ok: true, rows: [] }, documentDates: { ok: true, rows: [] },
  })[0];
  test("Schrita: Late is the recorded $100, the same as Fees in the Due cell (was $50)", () => {
    const row = board(SCHRITA, "Schrita Thomas", "2026-12-09", "2026-11-02");
    expect(row.overdueDays).toBe(3);
    expect(row.owedNow).toBe(450);
    expect(row.owedByKind?.fee).toBe(100);
    expect(row.lateFeesOwed).toBe(100);
  });
  test("Damon: Late is $100 even though Stripe has no failed invoice on his subscription", () => {
    const row = board(DAMON, "Damon T Sykes", "2026-12-10", "2026-10-15");
    expect(row.overdueDays).toBe(2);
    expect(row.owedNow).toBe(450);
    expect(row.lateFeesOwed).toBe(100);
    expect(row.owedByKind?.fee).toBe(row.lateFeesOwed as number);
  });
  test("a rental with no fees on its rows has none, and an unloaded read says so with null", () => {
    const row = buildActiveRentalRows({
      today: "2026-12-12",
      rentals: [{ id: "r", driverId: "d", driverName: "X", applicationId: "a", vehicleId: null, vehicleLabel: "Car", startDate: "2026-11-02", weeklyRate: 350, nextPaymentDue: "2026-12-09" }],
      payments: { ok: true, rows: [fact({ id: "p", dueDate: "2026-12-09", balanceDue: 350, lateFees: 0 })] },
      issues: { ok: true, rows: [] }, incidents: { ok: true, rows: [] }, documentDates: { ok: true, rows: [] },
    })[0];
    expect(row.lateFeesOwed).toBe(0);
    const unloaded = buildActiveRentalRows({
      today: "2026-12-12",
      rentals: [{ id: "r", driverId: "d", driverName: "X", applicationId: "a", vehicleId: null, vehicleLabel: "Car", startDate: "2026-11-02", weeklyRate: 350, nextPaymentDue: "2026-12-09" }],
      payments: { ok: false }, issues: { ok: true, rows: [] }, incidents: { ok: true, rows: [] }, documentDates: { ok: true, rows: [] },
    })[0];
    expect(unloaded.lateFeesOwed).toBeNull();
  });
});

describe("the sweep, Schrita's deal and the day count", () => {
  test("day 1 is the day after the due date, with no grace: due Dec 9 is $50 on Dec 10, $100 on Dec 11, $150 on Dec 12", () => {
    const fee = (today: string, already: number) => LF.computeLateFee({ policy: SWEEP, dueDate: "2026-12-09", today, alreadyCharged: already, appliedThrough: null }).addition;
    expect(fee("2026-12-10", 0)).toBe(50);
    expect(fee("2026-12-11", 50)).toBe(50);
    expect(fee("2026-12-12", 100)).toBe(50);
  });
  test("a deal that opens mid-day Dec 11 pauses Dec 12 on, and the sweep adds nothing while it is open", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: SCHRITA, driver_id: "d", type: "rent", amount: 350, balance_due: 450, late_fees: 100, due_date: "2026-12-09", status: "overdue", late_fee_applied_through: "2026-12-11" }],
      rentals: [{ id: SCHRITA, status: "active", end_date: null }],
      payment_text_pauses: [{ rental_id: SCHRITA, starts_at: "2026-12-11T19:38:26Z", created_at: "2026-12-11T19:38:26Z", pause_until: "2026-12-17T04:59:59Z", cancelled_at: null }],
    });
    const r = await LF.applyLateFees("2026-12-12", { admin: db, policy: SWEEP });
    expect(r.totalAdded).toBe(0);
    expect(r.pausedDeal).toBe(1);
    expect(db.state.payments[0].late_fees).toBe(100);
  });
});

describe("cap on fee days", () => {
  test("computeLateFee stops at N chargeable days and never takes back what was charged", () => {
    const run = (capDays: number | null, already: number) => LF.computeLateFee({ policy: SWEEP, dueDate: "2026-12-01", today: "2026-12-10", alreadyCharged: already, appliedThrough: null, capDays }).addition;
    expect(run(null, 0)).toBe(350);
    expect(run(3, 0)).toBe(150);
    expect(run(3, 150)).toBe(0);
    expect(run(3, 250)).toBe(0);
    expect(run(0, 0)).toBe(0);
  });
  test("waived and deal days do not count toward the cap", () => {
    const c = LF.computeLateFee({ policy: SWEEP, dueDate: "2026-12-01", today: "2026-12-10", alreadyCharged: 0, appliedThrough: null, excludedDays: 4, capDays: 3 });
    expect(c.addition).toBe(150);
    const w = L.buildLedgerWeek({ policy: PROD, week: { dueDate: "2026-12-01", asOf: "2026-12-10", owing: true }, waivers: [{ dueDate: "2026-12-01", waivedThrough: "2026-12-04" }], caps: [{ dueDate: "2026-12-01", maxDays: 3 }] });
    expect(w.fees.filter((f) => f.status === "open")).toHaveLength(3);
    expect(w.fees.filter((f) => f.status === "waived")).toHaveLength(3);
    expect(w.open).toBe(150);
    expect(w.capDays).toBe(3);
    expect(w.capDaysReached).toBe(true);
  });
  test("the ledger and the sweep agree on what a capped week owes", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: DAMON, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-01", status: "overdue", late_fee_applied_through: null }],
      rentals: [{ id: DAMON, status: "active", end_date: null }],
      rent_late_fee_caps: [{ rental_id: DAMON, due_date: "2026-12-01", max_days: 3 }],
    });
    const r = await LF.applyLateFees("2026-12-10", { admin: db, policy: SWEEP });
    expect(r.totalAdded).toBe(150);
    expect(db.state.payments[0]).toMatchObject({ late_fees: 150, balance_due: 500 });
    const led = L.buildLedgerWeek({ policy: PROD, week: { dueDate: "2026-12-01", asOf: "2026-12-10", owing: true }, caps: [{ dueDate: "2026-12-01", maxDays: 3 }] });
    expect(led.open).toBe(150);
  });
  test("before the cap table exists nothing is capped and nothing breaks", async () => {
    const db = fakeDb({
      payments: [{ id: "p1", rental_id: DAMON, driver_id: "d", type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-01", status: "overdue", late_fee_applied_through: null }],
      rentals: [{ id: DAMON, status: "active", end_date: null }],
    }, { missing: ["rent_late_fee_caps"] });
    expect((await LF.applyLateFees("2026-12-10", { admin: db, policy: SWEEP })).totalAdded).toBe(350);
    expect((await LF.loadFeeCaps(db, [DAMON])).size).toBe(0);
  });
  test("the reminder texts quote the capped amount", () => {
    expect(RR.weekLateFee({ lateFeePolicy: PROD, waivers: [], caps: [{ dueDate: "2026-12-01", maxDays: 3 }] }, "2026-12-01", "2026-12-10").fee).toBe(150);
    expect(RR.weekLateFee({ lateFeePolicy: PROD, waivers: [] }, "2026-12-01", "2026-12-10").fee).toBe(350);
  });
});

describe("setLateFeeCap and waivers lower the rent row so every view agrees", () => {
  const seed = (extra: Record<string, Row[]> = {}) => ({
    rentals: [{ id: DAMON, application_id: "a", status: "active", weekly_rate: 350, next_payment_due: "2026-12-01", stripe_subscription_id: null, stripe_customer_id: null }],
    applications: [{ id: "a", full_name: "Damon Sykes", phone: null, email: null }],
    payments: [{ id: "p1", rental_id: DAMON, type: "rent", status: "overdue", amount: 350, late_fees: 250, balance_due: 600, due_date: "2026-12-01", paid_date: null, created_at: "2026-12-01T12:00:00Z" }],
    app_settings: [POLICY_ROW], rent_late_fee_waivers: [], late_fee_forgiveness: [], rent_late_fee_caps: [], payment_text_pauses: [], rent_reminder_log: [], return_checklists: [],
    ...extra,
  });
  const actor = { userId: "u", email: null };
  const now = new Date("2026-12-07T02:00:00Z"); // Dec 6, 9 PM ET: due Dec 1, 5 days late
  test("capping at 3 days lowers the row from $250 to $150 and the balance with it", async () => {
    const db = fakeDb(seed());
    const res = await S.setLateFeeCap(db, { rentalId: DAMON, dueDate: "2026-12-01", maxDays: 3, reason: "Deal with Dolmar" }, actor, { now });
    expect(res).toMatchObject({ openBefore: 250, openAfter: 150, maxDays: 3 });
    expect(db.state.payments[0]).toMatchObject({ late_fees: 150, balance_due: 500 });
    expect(db.state.rent_late_fee_caps[0]).toMatchObject({ rental_id: DAMON, due_date: "2026-12-01", max_days: 3 });
  });
  test("removing the cap deletes it and leaves the row for the sweep to catch up", async () => {
    const db = fakeDb(seed({ rent_late_fee_caps: [{ rental_id: DAMON, due_date: "2026-12-01", max_days: 3 }] }));
    await S.setLateFeeCap(db, { rentalId: DAMON, dueDate: "2026-12-01", maxDays: null, reason: "Deal ended" }, actor, { now });
    expect(db.state.rent_late_fee_caps).toHaveLength(0);
  });
  test("without the cap table nothing is changed", async () => {
    const db = fakeDb(seed(), { missing: ["rent_late_fee_caps"] });
    await expect(S.setLateFeeCap(db, { rentalId: DAMON, dueDate: "2026-12-01", maxDays: 3, reason: "x" }, actor, { now })).rejects.toThrow(/Pending Database Update/);
    expect(db.state.payments[0].late_fees).toBe(250);
  });
  test("a bad day count or a missing reason is refused before anything is read", async () => {
    const db = fakeDb(seed());
    await expect(S.setLateFeeCap(db, { rentalId: DAMON, dueDate: "2026-12-01", maxDays: 99, reason: "x" }, actor, { now })).rejects.toThrow(/Days Must Be/);
    await expect(S.setLateFeeCap(db, { rentalId: DAMON, dueDate: "2026-12-01", maxDays: 2, reason: " " }, actor, { now })).rejects.toThrow(/Reason/);
  });
  test("Waive Late Fee through a future date lowers the row to the days already charged, and a Stripe-less renter's week is found from the rent rows", async () => {
    // Stripe renter whose subscription invoice was replaced by a one-off: no failed invoice, rent row still open.
    const db = fakeDb(seed({ rentals: [{ id: DAMON, application_id: "a", status: "active", weekly_rate: 350, next_payment_due: "2026-12-01", stripe_subscription_id: "sub_x", stripe_customer_id: null }] }));
    const deps = { stripeSnapshot: async () => ({ nextChargeOn: "2026-12-08", failedInvoices: [] }), stripePaidInvoices: async () => [] };
    const res = await S.waiveLateFeeAndSync(db, { rentalId: DAMON, dueDate: "2026-12-01", waivedThrough: "2026-12-03", reason: "Deal with Dolmar", amountWaived: null }, { userId: "u", email: null }, { now, deps });
    expect(res.paymentUpdates).toHaveLength(1);
    expect(db.state.payments[0]).toMatchObject({ late_fees: 150, balance_due: 500 }); // Dec 2 and Dec 3 are waived
    expect(db.state.rent_late_fee_waivers[0]).toMatchObject({ due_date: "2026-12-01", waived_through: "2026-12-03" });
  });
});

describe("deal notes for the Status column", () => {
  const base = { policy: PROD, today: "2026-12-12", waivers: [] as any[], deals: [] as any[], caps: [] as any[] };
  test("Schrita: the open deal reads Paused Until Dec 16, 2026", () => {
    const chips = D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], deals: [{ from: "2026-12-11", through: "2026-12-16" }] });
    expect(chips.map((c) => c.label)).toEqual(["Paused Until Dec 16, 2026"]);
  });
  test("no open week, no notes", () => {
    expect(D.lateFeeDealChips({ ...base, dueDates: [], deals: [{ from: "2026-12-11", through: "2026-12-16" }] })).toEqual([]);
  });
  test("a deal that has ended or not started is not shown as paused", () => {
    expect(D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], deals: [{ from: "2026-12-01", through: "2026-12-05" }] })).toEqual([]);
    expect(D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], deals: [{ from: "2026-12-14", through: "2026-12-16" }] })).toEqual([]);
  });
  test("waivers: whole week, through a date still ahead, and days already past", () => {
    const week = (w: any) => D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], waivers: [{ dueDate: "2026-12-09", waivedThrough: w }] }).map((c) => c.label);
    expect(week(null)).toEqual(["Waived All"]);
    expect(week("2026-12-14")).toEqual(["Waived Through Dec 14, 2026"]);
    expect(week("2026-12-10")).toEqual(["Waived $50"]);
  });
  test("a waiver on a week that is no longer owed is not shown", () => {
    expect(D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], waivers: [{ dueDate: "2026-11-12", waivedThrough: null }] })).toEqual([]);
  });
  test("cap: Capped 3 Days, and 1 Day in the singular; with a pause and a waiver together", () => {
    expect(D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], caps: [{ dueDate: "2026-12-09", maxDays: 3 }] }).map((c) => c.label)).toEqual(["Capped 3 Days"]);
    expect(D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], caps: [{ dueDate: "2026-12-09", maxDays: 1 }] }).map((c) => c.label)).toEqual(["Capped 1 Day"]);
    const all = D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], waivers: [{ dueDate: "2026-12-09", waivedThrough: "2026-12-10" }], deals: [{ from: "2026-12-11", through: "2026-12-16" }], caps: [{ dueDate: "2026-12-09", maxDays: 5 }] });
    expect(all.map((c) => c.kind)).toEqual(["paused", "waived", "capped"]);
  });
  test("labels are Title Case, short, dates read like Dec 24, 2026, and no em dashes", () => {
    expect(D.dealDate("2026-12-24")).toBe("Dec 24, 2026");
    const all = D.lateFeeDealChips({ ...base, dueDates: ["2026-12-09"], waivers: [{ dueDate: "2026-12-09", waivedThrough: "2026-12-14" }], deals: [{ from: "2026-12-11", through: "2026-12-16" }], caps: [{ dueDate: "2026-12-09", maxDays: 2 }] });
    for (const c of all) {
      expect(c.label).not.toMatch(/\u2014/);
      expect(c.title).not.toMatch(/\u2014/);
      expect(c.label.split(" ")[0]).toMatch(/^[A-Z]/);
    }
  });
});

describe("wiring and the proposed update", () => {
  const panel = read("src/components/admin/ActiveRentalsPanel.tsx");
  test("Status reads the recorded fees first and renders the deal notes", () => {
    expect(panel).toContain("row.lateFeesOwed != null ? row.lateFeesOwed");
    expect(panel).toContain('data-testid="late-fee-deal"');
    expect(panel).toContain("Late {money(lateAmount)}");
  });
  test("the deal dialog uses the shared white dropdown, never a native select", () => {
    const dlg = read("src/components/admin/RentPaymentActions.tsx");
    expect(dlg).not.toMatch(/<select[\s>]/);
    expect(dlg).toContain("<AppSelect");
    expect(dlg).toContain("Cap Days");
  });
  test("the waive function accepts a future end date and the cap function is manager only", () => {
    expect(read("src/lib/rent-reminders.functions.ts")).toContain("throughDate");
    const fn = read("src/lib/late-fee-forgiveness.functions.ts");
    const cap = fn.slice(fn.indexOf("capRentalLateFees"));
    expect(cap).toContain("requireManager");
    expect(cap).not.toContain("requireOwner");
  });
  test("the cap table ships as drizzle migration 0032 (idempotent, journaled), not in supabase/migrations", () => {
    const sql = read("drizzle/migrations/0032_late_fee_caps.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.rent_late_fee_caps/);
    expect(sql).toMatch(/UNIQUE \(rental_id, due_date\)/);
    expect(sql).toMatch(/max_days integer NOT NULL CHECK \(max_days >= 0 AND max_days <= 30\)/);
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/DROP POLICY IF EXISTS/);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS/);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE FROM|INSERT INTO)\s+public\.(payments|rentals|rent_late_fee_waivers)/i);
    const journal = JSON.parse(read("drizzle/migrations/meta/_journal.json"));
    // 0032 stays journaled after later migrations (0033 deal tables) are added.
    const last = journal.entries.find((e: any) => e.idx === 32);
    expect(last).toMatchObject({ idx: 32, tag: "0032_late_fee_caps", breakpoints: true });
    expect(last.when).toBeGreaterThan(journal.entries.find((e: any) => e.idx === 31).when);
    expect(existsSync("drizzle/migrations/meta/0032_snapshot.json")).toBe(true);
    for (const f of readdirSync("supabase/migrations")) expect(read(`supabase/migrations/${f}`)).not.toContain("rent_late_fee_caps");
    expect(existsSync("proposed/late-fee-caps-v1.sql")).toBe(false);
  });
  test("no renter phone numbers or emails in the new code", () => {
    for (const p of ["src/lib/late-fee-deals.ts", "scripts/status-late-fees.test.ts", "drizzle/migrations/0032_late_fee_caps.sql"]) {
      expect(read(p)).not.toMatch(/\+1\d{10}|\b[\w.]+@(gmail|yahoo|outlook|icloud)\.com/);
    }
  });
});

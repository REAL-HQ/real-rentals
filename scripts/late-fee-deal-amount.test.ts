// Deal amounts: staff record a late fee deal for a renter from Manage Late Fees (add fees, or set the
// week's agreed total). No new table: the open rent row's late_fees and balance_due carry it and a tag in
// its notes records it. Covers Schrita's Dec 13 2026 deal ($850 = this week + next week + $150 fees).
//
// Run: bun test scripts/late-fee-deal-amount.test.ts
import "./test-email-safety.mjs";
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
globalThis.fetch = (async (url: any) => { throw new Error("network refused in test: " + url); }) as any;

const A = await import("@/lib/late-fee-deal-amount");
const LF = await import("@/lib/late-fees.server");
const L = await import("@/lib/late-fee-ledger");
const S = await import("@/lib/late-fee-forgiveness.server");
const D = await import("@/lib/late-fee-deals");
const { buildActiveRentalRows } = await import("@/lib/active-rentals");

const SWEEP = LF.normalizePolicy({ enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true });
const PROD = L.ledgerPolicyFrom({ enabled: true, daily_fee: 50, flat_fee: 0, grace_days: 0, max_fee: 350, rent_only: true });
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const read = (p: string) => readFileSync(p, "utf8");
const ACTOR = { userId: "u1", email: "dolmar@example.com" };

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


const SCHRITA_ROW = { id: "p1", rental_id: SCHRITA, driver_id: "d", type: "rent", amount: 350, balance_due: 450, late_fees: 100, due_date: "2026-12-09", status: "overdue", late_fee_applied_through: "2026-12-11", notes: null };

describe("the math", () => {
  const row = { amount: 350, balanceDue: 450, lateFees: 100 };
  test("Add Fees: Schrita's $50 takes the fees to $150 and the week to $500", () => {
    const p = A.planDealAmount(row, "add", 50);
    expect(p).toMatchObject({ ok: true, rent: 350, lateFeesBefore: 100, lateFeesAfter: 150, balanceBefore: 450, balanceAfter: 500, total: 500 });
  });
  test("Agreed Total: a $500 week on $350 rent is $150 in fees, the same result", () => {
    const p = A.planDealAmount(row, "total", 500);
    expect(p).toMatchObject({ ok: true, lateFeesAfter: 150, balanceAfter: 500 });
  });
  test("Agreed Total can lower the fees, but never below the rent still owed", () => {
    expect(A.planDealAmount(row, "total", 400)).toMatchObject({ ok: true, lateFeesAfter: 50, balanceAfter: 400 });
    expect(A.planDealAmount(row, "total", 350)).toMatchObject({ ok: true, lateFeesAfter: 0, balanceAfter: 350 });
    const low = A.planDealAmount(row, "total", 300);
    expect(low.ok).toBe(false);
  });
  test("a part-paid row keeps its rent figure: $200 left of rent plus $100 fees, a $350 total makes the fees $150", () => {
    expect(A.planDealAmount({ amount: 350, balanceDue: 300, lateFees: 100 }, "total", 350)).toMatchObject({ ok: true, rent: 200, lateFeesAfter: 150, balanceAfter: 350 });
  });
  test("zero, negative, empty and huge amounts are refused", () => {
    for (const v of [0, -5, NaN]) expect(A.planDealAmount(row, "add", v).ok).toBe(false);
    expect(A.planDealAmount(row, "add", A.MAX_DEAL_FEES + 1).ok).toBe(false);
  });
  test("the tag round trips, the newest tag wins, and an older tag line is replaced", () => {
    const tag = A.formatDealTag({ total: 500, fees: 150, date: "2026-12-13", note: "Dolmar: agreed [Dec 11]\nover the phone" });
    expect(tag).toBe("[late-fee-deal total=500.00 fees=150.00 date=2026-12-13] Dolmar: agreed Dec 11 over the phone");
    expect(A.parseDeal("old note\n" + tag)).toEqual({ total: 500, fees: 150, date: "2026-12-13" });
    const next = A.withDealTag("old note\n" + tag, A.formatDealTag({ total: 450, fees: 100, date: "2026-12-14" }));
    expect(next.split("\n")).toEqual(["old note", "[late-fee-deal total=450.00 fees=100.00 date=2026-12-14]"]);
    expect(A.parseDeal("no tag here")).toBeNull();
    expect(A.parseDeal(null)).toBeNull();
  });
  test("a deal only counts while the row still holds its fees", () => {
    const tag = A.formatDealTag({ total: 500, fees: 150, date: "2026-12-13" });
    expect(A.activeDeal(tag, 150)).not.toBeNull();
    expect(A.activeDeal(tag, "150.00")).not.toBeNull();
    expect(A.activeDeal(tag, 100)).toBeNull();
  });
  test("the chip is short Title Case: Deal $500, Deal $500.50", () => {
    expect(A.dealChipLabel({ total: 500, fees: 150, date: "2026-12-13" })).toBe("Deal $500");
    expect(A.dealChipLabel({ total: 500.5, fees: 150.5, date: "2026-12-13" })).toBe("Deal $500.50");
  });
});

describe("saving a deal on the open rent row", () => {
  test("Add Fees $50 on Schrita's row: fees $150, balance $500, tag in notes, nothing else touched", async () => {
    const other = { id: "p0", rental_id: SCHRITA, type: "rent", amount: 350, balance_due: 0, late_fees: 0, due_date: "2026-12-02", status: "paid", notes: null };
    const db = fakeDb({ payments: [other, SCHRITA_ROW] });
    const res = await S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "add", amount: 50, note: "Deal approved Dec 11" }, ACTOR, { now: new Date("2026-12-13T15:00:00Z") });
    expect(res).toMatchObject({ lateFeesBefore: 100, lateFeesAfter: 150, balanceBefore: 450, balanceAfter: 500, total: 500 });
    const row = db.state.payments.find((r) => r.id === "p1")!;
    expect(row.late_fees).toBe(150);
    expect(row.balance_due).toBe(500);
    expect(row.amount).toBe(350);
    expect(row.status).toBe("overdue");
    expect(row.late_fee_applied_through).toBe("2026-12-11");
    expect(A.parseDeal(row.notes)).toEqual({ total: 500, fees: 150, date: "2026-12-13" });
    expect(row.notes).toContain("dolmar: Deal approved Dec 11");
    expect(db.state.payments.find((r) => r.id === "p0")).toEqual(other);
  });
  test("Agreed Total saves the same row, and keeps older notes", async () => {
    const db = fakeDb({ payments: [{ ...SCHRITA_ROW, notes: "Backfilled from Stripe" }] });
    await S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "total", amount: 500, note: null }, ACTOR);
    const row = db.state.payments[0];
    expect([row.late_fees, row.balance_due]).toEqual([150, 500]);
    expect(row.notes.split("\n")[0]).toBe("Backfilled from Stripe");
    expect(A.parseDeal(row.notes)?.total).toBe(500);
  });
  test("a second deal replaces the first tag instead of stacking", async () => {
    const db = fakeDb({ payments: [SCHRITA_ROW] });
    await S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "add", amount: 50, note: null }, ACTOR);
    await S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "total", amount: 450, note: null }, ACTOR);
    const row = db.state.payments[0];
    expect([row.late_fees, row.balance_due]).toEqual([100, 450]);
    expect((row.notes.match(/late-fee-deal /g) ?? []).length).toBe(1);
  });
  test("paid, processing and missing weeks are refused and change nothing", async () => {
    for (const status of ["paid", "pending", "void"]) {
      const db = fakeDb({ payments: [{ ...SCHRITA_ROW, status }] });
      await expect(S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "add", amount: 50, note: null }, ACTOR)).rejects.toThrow("No Open Rent Row");
      expect(db.state.payments[0].late_fees).toBe(100);
    }
    const db = fakeDb({ payments: [SCHRITA_ROW] });
    await expect(S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-16", mode: "add", amount: 50, note: null }, ACTOR)).rejects.toThrow("No Open Rent Row");
    await expect(S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "total", amount: 300, note: null }, ACTOR)).rejects.toThrow("Rent Owed");
    expect(db.state.payments[0]).toEqual(SCHRITA_ROW);
  });
  test("two open rows for one week is ambiguous, so nothing changes", async () => {
    const db = fakeDb({ payments: [SCHRITA_ROW, { ...SCHRITA_ROW, id: "p2" }] });
    await expect(S.setLateFeeDealAmount(db, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "add", amount: 50, note: null }, ACTOR)).rejects.toThrow("More Than One");
    expect(db.state.payments.map((r) => r.late_fees)).toEqual([100, 100]);
  });
  test("a row that changed after it was read is not overwritten", async () => {
    const db = fakeDb({ payments: [SCHRITA_ROW] });
    // A sweep or payment lands between our read and our write: the fees move under the guard.
    const admin = { from: (t: string) => { const q: any = db.from(t); const upd = q.update; q.update = (r: any) => { db.state.payments[0].late_fees = 150; return upd(r); }; return q; } };
    await expect(S.setLateFeeDealAmount(admin, { rentalId: SCHRITA, dueDate: "2026-12-09", mode: "add", amount: 50, note: null }, ACTOR)).rejects.toThrow("Changed");
    expect(db.state.payments[0].balance_due).toBe(450);
  });
  test("the open rows list marks the deal only while the fees still match", () => {
    const tag = A.formatDealTag({ total: 500, fees: 150, date: "2026-12-13" });
    const rows = [{ id: "p1", due_date: "2026-12-09", status: "overdue", late_fees: 150, balance_due: 500, amount: 350, notes: tag }];
    expect(S.openDealRows(rows)[0]).toMatchObject({ dueDate: "2026-12-09", rent: 350, lateFees: 150, balance: 500, deal: { total: 500 } });
    expect(S.openDealRows([{ ...rows[0], late_fees: 100, balance_due: 450 }])[0].deal).toBeNull();
    expect(S.openDealRows([{ ...rows[0], status: "paid" }])).toEqual([]);
  });
});

describe("the daily sweep and the pause leave a deal alone", () => {
  const tagged = { ...SCHRITA_ROW, late_fees: 150, balance_due: 500, notes: A.formatDealTag({ total: 500, fees: 150, date: "2026-12-13" }) };
  test("hourly runs during the pause, and the day after it, add nothing to a deal row", async () => {
    for (const today of ["2026-12-13", "2026-12-16", "2026-12-17", "2026-12-20"]) {
      const db = fakeDb({
        payments: [tagged], rentals: [{ id: SCHRITA, status: "active", end_date: null }],
        payment_text_pauses: [{ rental_id: SCHRITA, starts_at: "2026-12-11T19:38:26Z", created_at: "2026-12-11T19:38:26Z", pause_until: "2026-12-17T04:59:59Z", cancelled_at: null }],
      });
      const r = await LF.applyLateFees(today, { admin: db, policy: SWEEP });
      expect(r.totalAdded).toBe(0);
      expect(db.state.payments[0].late_fees).toBe(150);
      expect(db.state.payments[0].balance_due).toBe(500);
    }
  });
  test("without a deal tag the sweep still charges that row, so the skip is the tag", async () => {
    const db = fakeDb({ payments: [{ ...SCHRITA_ROW, notes: null }], rentals: [{ id: SCHRITA, status: "active", end_date: null }] });
    const r = await LF.applyLateFees("2026-12-20", { admin: db, policy: SWEEP });
    expect(r.totalAdded).toBeGreaterThan(0);
  });
  test("a stale tag (fees changed by a waiver) still stops the sweep, so staff re-set the deal", async () => {
    const db = fakeDb({ payments: [{ ...tagged, late_fees: 100, balance_due: 450 }], rentals: [{ id: SCHRITA, status: "active", end_date: null }] });
    const r = await LF.applyLateFees("2026-12-20", { admin: db, policy: SWEEP });
    expect(r.totalAdded).toBe(0);
  });
});

describe("every view agrees", () => {
  const fact = (o: Record<string, unknown>) => ({ rentalId: SCHRITA, status: "overdue", paidDate: null, dueDate: "2026-12-09", createdAt: "2026-12-09T18:23:00Z", stripeInvoiceId: null, stripePaymentIntentId: null, type: "rent", amount: 350, ...o });
  test("Status Late and Due Fees both read $150 and the week owes $500", () => {
    const row = buildActiveRentalRows({
      today: "2026-12-13",
      rentals: [{ id: SCHRITA, driverId: "d", driverName: "Schrita Thomas", applicationId: "a", vehicleId: null, vehicleLabel: "Car", startDate: "2026-11-02", weeklyRate: 350, nextPaymentDue: "2026-12-09" }],
      payments: { ok: true, rows: [fact({ id: "p1", balanceDue: 500, lateFees: 150 })] },
      issues: { ok: true, rows: [] }, incidents: { ok: true, rows: [] }, documentDates: { ok: true, rows: [] },
    })[0];
    expect(row.lateFeesOwed).toBe(150);
    expect(row.owedByKind?.fee).toBe(150);
    expect(row.owedNow).toBe(500);
  });
  test("the Status chips show Paused Until and Deal $500 together; a stale tag shows no chip", () => {
    const tag = A.formatDealTag({ total: 500, fees: 150, date: "2026-12-13" });
    const base = { today: "2026-12-13", dueDates: ["2026-12-09"], policy: PROD, waivers: [], deals: [{ from: "2026-12-11", through: "2026-12-16" }], caps: [] };
    const chips = D.lateFeeDealChips({ ...base, dealRows: [{ notes: tag, lateFees: 150 }] });
    expect(chips.map((c) => c.label)).toEqual(["Paused Until Dec 16, 2026", "Deal $500"]);
    expect(chips[1].kind).toBe("deal");
    expect(D.lateFeeDealChips({ ...base, dealRows: [{ notes: tag, lateFees: 100 }] }).map((c) => c.label)).toEqual(["Paused Until Dec 16, 2026"]);
    expect(D.lateFeeDealChips({ ...base, dealRows: [{ notes: null, lateFees: 100 }] }).length).toBe(1);
  });
});

describe("source rules", () => {
  const dialog = read("src/components/admin/ManageLateFeesDialog.tsx");
  const server = read("src/lib/late-fee-forgiveness.server.ts");
  const fns = read("src/lib/late-fee-forgiveness.functions.ts");
  const pure = read("src/lib/late-fee-deal-amount.ts");
  test("the dialog uses the shared white dropdown and no native select", () => {
    expect(dialog).toContain("Add Fees");
    expect(dialog).toContain("Agreed Total");
    expect(dialog).not.toMatch(/<select[\s>]/);
    expect(dialog).toMatch(/<AppSelect[\s\S]{0,300}?aria-label="Deal Type"/);
  });
  test("labels are two words at most and the help is one short plain sentence with no dollar figures", () => {
    for (const label of ["Add Fees", "Agreed Total", "Save Deal", "Deal Type"]) expect(label.split(" ").length).toBeLessThanOrEqual(2);
    const help = /help="([^"]+)"/.exec(dialog)?.[1] ?? "";
    expect(help.length).toBeGreaterThan(10);
    expect(help.length).toBeLessThan(90);
    expect(help).not.toMatch(/[$0-9]/);
    expect(help.split(/[.!?]/).filter(Boolean).length).toBe(1);
  });
  test("no em dashes in the new copy", () => {
    for (const text of [dialog, pure, server.slice(server.indexOf("setLateFeeDealAmount")), fns.slice(fns.indexOf("setRentalLateFeeDeal"))]) expect(text).not.toContain("\u2014");
  });
  test("the deal path never touches Stripe, never sends, and is manager only", () => {
    const deal = server.slice(server.indexOf("export async function setLateFeeDealAmount"), server.indexOf("export const CAPS_TABLE"));
    expect(deal).not.toMatch(/stripe|sms|quo|email\(|sendMail|notify/i);
    const fn = fns.slice(fns.indexOf("export const setRentalLateFeeDeal"));
    expect(fn).toContain("requireManager");
    expect(fn).toContain("stripe_touched: false");
    expect(fn).toContain("renter_notified: false");
  });
  test("no new table or migration: the deal lives on the rent row", () => {
    expect(existsSync("drizzle/migrations/0033_late_fee_deals.sql")).toBe(false);
    expect(pure).not.toMatch(/create table/i);
  });
  test("the Status panel renders the deal chip with the others", () => {
    expect(read("src/components/admin/ActiveRentalsPanel.tsx")).toContain('data-testid="late-fee-deal"');
    expect(read("src/lib/rent-reminders.functions.ts")).toContain("dealRows: dealRowsBy.get(s.rentalId)");
  });
});

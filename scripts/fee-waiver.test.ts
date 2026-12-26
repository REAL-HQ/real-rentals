// Fee waivers on deals: standing late fees, one-time cleaning, partial toll fee,
// full citation, ending a standing waiver, and earnings consistency equalities.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { applyDeals, type DealLine, type DealRecord } from "@/lib/deal-schedule";
import { dealFromForm, validateDealForm, type DealForm } from "@/lib/deal-form";
import { dealLineSummary } from "../src/components/admin/DealsTab";
import { feeTypeOfCharge, waivedDollars, waiverActiveOn, waiverMatchesCharge, FEE_WAIVER_TYPES } from "@/lib/fee-waiver";
import { applyWaiverToOpenCharges, endStandingWaiver, applyWaiverToNewCharge } from "@/lib/fee-waiver.server";
import { earningsConsistency } from "@/lib/earnings-consistency";
import { rentalLedger, ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { V114_SOURCE } from "@/lib/agreement-v114";
import { V121_SOURCE } from "@/lib/agreement-v121";
import { V122_SOURCE } from "@/lib/agreement-v122";
import { V123_SOURCE, V123_TERM_DEFAULTS } from "@/lib/agreement-v123";

const TODAY = "2026-12-26";
const RENTAL = "d8fbb519-db84-4b33-8669-7c62474d6bfd";

const line = (o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine => ({
  dealId: "deal-w", rentalId: RENTAL, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null,
  targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null,
  days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null,
  creditReason: null, label: null, sort: 0, feeTypes: null, waiverScope: null, waiverMode: null, waiverPercent: null, ...o,
});
const deal = (lines: DealLine[], over: Partial<DealRecord> = {}): DealRecord => ({
  id: "deal-w", rentalId: RENTAL, title: "Waiver", status: "active", agreedOn: TODAY, effectiveFrom: TODAY, effectiveThrough: null,
  approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null,
  stripeSync: "not_needed", lines, allocations: [], ...over,
});

function fakeDb(seed: Record<string, Record<string, unknown>[]>) {
  const state: Record<string, Record<string, unknown>[]> = JSON.parse(JSON.stringify(seed));
  function from(table: string) {
    state[table] ??= [];
    let op = "select"; let payload: any = null; let single = false;
    const f: ((r: Record<string, unknown>) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: any) => { op = "insert"; payload = r; return q; },
      update: (r: any) => { op = "update"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      limit: () => q,
      maybeSingle: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table]!.filter((r) => f.every((fn) => fn(r)));
      if (op === "insert") {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const row of list) state[table]!.push({ id: row.id ?? "id-" + (state[table]!.length + 1), ...row });
        return { data: single ? list[0] : list, error: null };
      }
      if (op === "update") {
        for (const r of rows) Object.assign(r, payload);
        return { data: rows, error: null };
      }
      return { data: single ? rows[0] ?? null : rows, error: null };
    }
    return q;
  }
  return { from, state };
}

describe("agreement fee catalog", () => {
  test("v1.21 through v1.23 still print the Section 4 fee rows", () => {
    for (const src of [V114_SOURCE, V121_SOURCE, V122_SOURCE, V123_SOURCE]) {
      expect(src.toLowerCase()).toContain("late");
      expect(src).toMatch(/Late (payment|fee)/);
      expect(src).toContain("Declined or returned payment");
      expect(src).toContain("Smoking, vaping, or persistent odor");
      expect(src).toContain("Excessive cleaning");
      expect(src).toContain("Returned low on fuel");
      expect(src).toContain("Vehicle recovery");
      expect(src).toContain("Parking tickets, camera citations");
    }
    expect(V121_SOURCE).toContain("fee_toll_processing");
    expect(V122_SOURCE).toContain("GPS, Telematics, or starter-interrupt device tampering");
    expect(V122_SOURCE).toContain("Toll transponder replacement");
    expect(V123_SOURCE).toContain("fee_toll_processing");
    expect(V123_TERM_DEFAULTS.fee_toll_processing).toContain("per day a toll road is used");
    expect(V121_SOURCE).toContain("Pest, insect, or biohazard infestation");
    expect(FEE_WAIVER_TYPES.some((t) => t.value === "all")).toBe(true);
    expect(FEE_WAIVER_TYPES.some((t) => t.value === "late_fee")).toBe(true);
    expect(FEE_WAIVER_TYPES.some((t) => t.value === "cleaning")).toBe(true);
    expect(FEE_WAIVER_TYPES.some((t) => t.value === "toll_fee")).toBe(true);
    expect(FEE_WAIVER_TYPES.some((t) => t.value === "citation")).toBe(true);
  });
});

describe("standing late-fee waiver on a daily plan", () => {
  const form: DealForm = {
    rentalId: RENTAL, agreedOn: TODAY, approvedBy: "Dolmar",
    lines: [{ type: "waiver", feeTypes: ["late_fee"], waiverScope: "standing", waiverMode: "full", from: "2026-12-01", note: "For Now" }],
  };
  test("the form saves a standing late-fee waiver", () => {
    expect(validateDealForm(form)).toEqual([]);
    const d = dealFromForm(form, { dealId: "d1", lineId: () => "l1" });
    expect(d.lines[0]).toMatchObject({ kind: "fee_waiver", waiverScope: "standing", feeTypes: ["late_fee"], appliesFrom: "2026-12-01", appliesThrough: null });
    expect(d.effectiveThrough).toBeNull();
  });
  test("applyDeals drops the unpaid late fee and leaves daily rent", () => {
    const d = dealFromForm(form, { dealId: "d1", lineId: () => "l1" });
    const items = [
      { key: "rent", date: "2026-12-25", kind: "rent" as const, label: "Daily Rent", amount: 50, paid: 0, revenue: 50, credit: 0, paymentId: "p-rent", status: "overdue" as const, dealIds: [], lineIds: [], spanDays: 1 },
      { key: "late", date: "2026-12-25", kind: "fee" as const, label: "Late Fee", amount: 50, paid: 0, revenue: 50, credit: 0, paymentId: "p-rent", status: "overdue" as const, dealIds: [], lineIds: [] },
    ];
    const o = applyDeals(items, [d], { today: TODAY, weeklyRate: 350 });
    expect(o.items.find((i) => i.label === "Daily Rent")?.amount).toBe(50);
    expect(o.items.find((i) => i.label === "Late Fee")).toBeUndefined();
    expect(o.removed.some((i) => i.label === "Late Fee")).toBe(true);
  });
  test("the daily sweep adds no late fee while the standing waiver is open", async () => {
    process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
    process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";
    const lf = await import("@/lib/late-fees.server");
    const policy = lf.normalizePolicy({ enabled: true, grace_days: 0, flat_fee: 0, daily_fee: 50, max_fee: 0, rent_only: true });
    const state: Record<string, any[]> = {
      payments: [{ id: "p-rent", rental_id: RENTAL, driver_id: "d", type: "rent", amount: 50, balance_due: 50, late_fees: 0, due_date: "2026-12-24", status: "failed", late_fee_applied_through: null }],
      rentals: [{ id: RENTAL, status: "active", end_date: null }],
      rent_late_fee_waivers: [], payment_text_pauses: [], rent_reminder_log: [], return_checklists: [],
      rental_deals: [{ id: "d1", rental_id: RENTAL, status: "active", title: "Waiver", agreed_on: TODAY, approved_by: "Dolmar" }],
      rental_deal_lines: [{ id: "l1", deal_id: "d1", rental_id: RENTAL, kind: "fee_waiver", fee_types: ["late_fee"], waiver_scope: "standing", waiver_mode: "full", applies_from: "2026-12-01", applies_through: null, sort: 0 }],
      rental_deal_allocations: [],
    };
    const db = {
      from(table: string) {
        state[table] ??= [];
        let op = "select"; let payload: any = null;
        const f: ((r: any) => boolean)[] = [];
        const q: any = {
          select: () => q, insert: (r: any) => { op = "insert"; payload = r; return q; }, update: (r: any) => { op = "update"; payload = r; return q; },
          eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
          neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
          in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
          lt: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") < String(v)); return q; },
          limit: () => q, maybeSingle: () => q, order: () => q,
          then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
        };
        function run() {
          const rows = state[table]!.filter((r) => f.every((fn) => fn(r)));
          if (op === "update") { for (const r of rows) Object.assign(r, payload); return { data: rows, error: null }; }
          if (op === "insert") { state[table]!.push(payload); return { data: payload, error: null }; }
          return { data: rows, error: null };
        }
        return q;
      },
    };
    const r = await lf.applyLateFees("2026-12-26", { admin: db, policy });
    expect(r.totalAdded).toBe(0);
    expect(state.payments[0].late_fees).toBe(0);
  });
  test("saving marks the existing unpaid late fee waived on the rent row", async () => {
    const db = fakeDb({
      payments: [{ id: "p-rent", rental_id: RENTAL, vehicle_id: "v1", type: "rent", reason: "rent", notes: null, status: "overdue", amount: 50, balance_due: 100, late_fees: 50, due_date: "2026-12-25" }],
      audit_log: [],
      vehicle_expenses: [],
    });
    const d = dealFromForm(form, { dealId: "d1", lineId: () => "l1" });
    const r = await applyWaiverToOpenCharges(db, { rentalId: RENTAL, dealId: "d1", lines: d.lines, today: TODAY, actorLabel: "Dolmar" });
    expect(r.reduced).toBe(1);
    expect(db.state.payments[0]!.late_fees).toBe(0);
    expect(db.state.payments[0]!.balance_due).toBe(50);
    expect(String(db.state.payments[0]!.notes)).toContain("[fee-waiver]");
    expect(db.state.payments[0]!.status).toBe("overdue");
  });
});

describe("one-time cleaning waiver", () => {
  test("a charge-scope cleaning waiver matches only that cleaning row", () => {
    const w = { feeTypes: ["cleaning"], waiverScope: "charge" as const, waiverMode: "full" as const, amountCents: null, waiverPercent: null, appliesFrom: null, appliesThrough: null, targetPaymentId: "pay-clean", targetDueDate: null };
    expect(feeTypeOfCharge({ type: "fee", reason: "cleaning", notes: "Excessive cleaning" })).toBe("cleaning");
    expect(waiverMatchesCharge(w, { id: "pay-clean", type: "fee", reason: "cleaning", dueDate: TODAY }, { today: TODAY })).toBe(true);
    expect(waiverMatchesCharge(w, { id: "pay-other", type: "fee", reason: "cleaning", dueDate: TODAY }, { today: TODAY })).toBe(false);
  });
  test("saving marks the unpaid cleaning charge waived, not deleted", async () => {
    const db = fakeDb({
      payments: [{ id: "pay-clean", rental_id: RENTAL, vehicle_id: "v1", type: "fee", reason: "cleaning", notes: "Excessive cleaning", status: "unpaid", amount: 75, balance_due: 75, late_fees: 0, due_date: TODAY }],
      audit_log: [],
      vehicle_expenses: [],
    });
    const lines = [line({ id: "l1", kind: "fee_waiver", feeTypes: ["cleaning"], waiverScope: "charge", waiverMode: "full", targetPaymentId: "pay-clean" })];
    await applyWaiverToOpenCharges(db, { rentalId: RENTAL, dealId: "d1", lines, today: TODAY, actorLabel: "Dolmar" });
    expect(db.state.payments).toHaveLength(1);
    expect(db.state.payments[0]!.status).toBe("waived");
    expect(db.state.payments[0]!.balance_due).toBe(0);
  });
});

describe("partial toll-fee waiver", () => {
  test("our fee is waived and the pass-through principal stays owed", async () => {
    const notes = "Pass-through $12.40 + fee $4.95";
    const db = fakeDb({
      payments: [{ id: "pay-toll", rental_id: RENTAL, vehicle_id: "v1", type: "toll", reason: "1 toll charge", notes, status: "current", amount: 17.35, balance_due: 17.35, late_fees: 0, due_date: TODAY }],
      audit_log: [],
      vehicle_expenses: [],
    });
    const lines = [line({ id: "l1", kind: "fee_waiver", feeTypes: ["toll_fee"], waiverScope: "charge", waiverMode: "full", targetPaymentId: "pay-toll" })];
    await applyWaiverToOpenCharges(db, { rentalId: RENTAL, dealId: "d1", lines, today: TODAY, actorLabel: "Dolmar" });
    expect(db.state.payments[0]!.status).toBe("current");
    expect(Number(db.state.payments[0]!.amount)).toBeCloseTo(12.40, 2);
    expect(Number(db.state.payments[0]!.balance_due)).toBeCloseTo(12.40, 2);
    expect(db.state.vehicle_expenses).toHaveLength(0);
  });
  test("waiving the toll principal books a company tolls expense", async () => {
    const billed = await applyWaiverToNewCharge(fakeDb({
      rental_deals: [{ id: "d1", rental_id: RENTAL, status: "active" }],
      rental_deal_lines: [{ id: "l1", deal_id: "d1", rental_id: RENTAL, kind: "fee_waiver", fee_types: ["toll"], waiver_scope: "standing", waiver_mode: "full", applies_from: "2026-12-01", applies_through: null, amount_cents: null, waiver_percent: 100, target_payment_id: null, target_due_date: null, sort: 0 }],
      rental_deal_allocations: [],
      vehicle_expenses: [],
    }), { rentalId: RENTAL, today: TODAY, amount: 12.40, type: "toll", reason: "toll", notes: "Pass-through $12.40 + fee $0.00", dueDate: TODAY, vehicleId: "v1" });
    expect(billed.status).toBe("waived");
    expect(billed.companyToll).toBeCloseTo(12.40, 2);
  });
});

describe("full citation waiver", () => {
  test("an unpaid citation is marked waived", async () => {
    const db = fakeDb({
      payments: [{ id: "pay-cite", rental_id: RENTAL, vehicle_id: "v1", type: "toll", reason: "citation", notes: "Pass-through $80.00 + fee $25.00", status: "unpaid", amount: 105, balance_due: 105, late_fees: 0, due_date: TODAY }],
      audit_log: [],
      vehicle_expenses: [],
    });
    const lines = [line({ id: "l1", kind: "fee_waiver", feeTypes: ["citation", "citation_fee"], waiverScope: "charge", waiverMode: "full", targetPaymentId: "pay-cite" })];
    await applyWaiverToOpenCharges(db, { rentalId: RENTAL, dealId: "d1", lines, today: TODAY, actorLabel: "Dolmar" });
    expect(db.state.payments[0]!.status).toBe("waived");
    expect(db.state.payments[0]!.balance_due).toBe(0);
  });
});

describe("ending a standing waiver", () => {
  test("fees resume after the end date", async () => {
    const db = fakeDb({
      rental_deals: [{ id: "d1", rental_id: RENTAL, status: "active", effective_through: null }],
      rental_deal_lines: [{ id: "l1", deal_id: "d1", kind: "fee_waiver", waiver_scope: "standing", applies_through: null }],
      rental_deal_events: [],
    });
    await endStandingWaiver(db, { dealId: "d1", today: TODAY, actor: { label: "Dolmar", userId: null } });
    expect(db.state.rental_deal_lines[0]!.applies_through).toBe(TODAY);
    expect(waiverActiveOn({ waiverScope: "standing", appliesFrom: "2026-12-01", appliesThrough: TODAY }, TODAY)).toBe(true);
    expect(waiverActiveOn({ waiverScope: "standing", appliesFrom: "2026-12-01", appliesThrough: TODAY }, "2026-12-27")).toBe(false);
    expect(db.state.rental_deal_events[0]!.action).toBe("ended");
  });
});

describe("ledger and consistency with waivers", () => {
  test("a waived cleaning charge is not owed", () => {
    const rental = ledgerRentalFromRow({ id: RENTAL, status: "active", weekly_rate: 350, start_date: "2026-11-01", next_payment_due: "2026-12-29" });
    const payments = [
      ledgerPaymentFromRow({ id: "p1", rental_id: RENTAL, type: "rent", status: "paid", amount: 350, due_date: "2026-12-22", paid_date: "2026-12-22", net_collected: 350 }),
      ledgerPaymentFromRow({ id: "p2", rental_id: RENTAL, type: "fee", reason: "cleaning", status: "waived", amount: 75, balance_due: 0, due_date: TODAY, notes: "[fee-waiver] cleaning" }),
    ];
    const led = rentalLedger({ today: TODAY, rental, payments });
    expect(led.charges.some((c) => c.paymentId === "p2")).toBe(false);
    expect(led.owedNow).toBe(0);
  });
  test("consistency equalities stay clean when waived money is left out of collected and owed", () => {
    const mismatches = earningsConsistency({
      revenueCents: 35000,
      passThroughCents: 0,
      paymentsCollectedCents: 35000,
      stripeGrossCents: 35000,
      manualPaymentsCents: 0,
      overviewRevenueCents: 35000,
      overviewExpensesCents: 10000,
      overviewNetCents: 25000,
      carTotalRevenueCents: 35000,
      carTotalExpensesCents: 10000,
      carTotalNetCents: 25000,
      expensesPageRevenueCents: 35000,
      expensesPageExpensesCents: 10000,
      expensesPageNetCents: 25000,
      calendarProjectedCents: 35000,
      calendarCollectedCents: 35000,
      calendarRemainingCents: 0,
      calendarCashCents: 35000,
      overviewUpcomingCents: 0,
      paymentsUpcomingCents: 0,
    });
    expect(mismatches).toEqual([]);
  });
  test("percent and amount math", () => {
    expect(waivedDollars(50, { waiverMode: "full", amountCents: null, waiverPercent: null })).toBe(50);
    expect(waivedDollars(50, { waiverMode: "percent", amountCents: null, waiverPercent: 50 })).toBe(25);
    expect(waivedDollars(50, { waiverMode: "amount", amountCents: 1000, waiverPercent: null })).toBe(10);
  });
});

describe("copy", () => {
  test("deal UI has Waiver, Standing, End, and no em dash", () => {
    const ui = ["src/components/admin/DealDialog.tsx", "src/components/admin/DealsTab.tsx", "src/lib/deal-form.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    expect(ui).toContain("Waiver");
    expect(ui).toContain("Standing");
    expect(ui).toContain("end-waiver");
    expect(ui).not.toContain("\u2014");
    expect(readFileSync("src/components/admin/DealDialog.tsx", "utf8")).not.toContain("Check the preview before you save");
  });
  test("waiver summaries are short Title Case lines", () => {
    expect(dealLineSummary(line({ id: "s1", kind: "fee_waiver", feeTypes: ["late_fee"], waiverScope: "standing", waiverMode: "full", appliesFrom: "2026-12-01" }))).toBe("Late Fees Waived · Since Dec 1");
    expect(dealLineSummary(line({ id: "s2", kind: "fee_waiver", feeTypes: ["cleaning"], waiverScope: "charge", waiverMode: "full", dueOn: "2026-12-25" }))).toBe("Cleaning Waived · Dec 25");
    expect(dealLineSummary(line({ id: "s3", kind: "fee_waiver", feeTypes: ["toll_fee"], waiverScope: "range", waiverMode: "percent", waiverPercent: 50, appliesFrom: "2026-12-01", appliesThrough: "2026-12-31" }))).toBe("Toll Fee 50% Off · Dec 1 – Dec 31");
    expect(dealLineSummary(line({ id: "s3", kind: "fee_waiver", feeTypes: ["toll_fee"], waiverScope: "range", waiverMode: "percent", waiverPercent: 50, appliesFrom: "2026-12-01", appliesThrough: "2026-12-31" }))).toContain("\u2013");
    expect(dealLineSummary(line({ id: "s3", kind: "fee_waiver", feeTypes: ["toll_fee"], waiverScope: "range", waiverMode: "percent", waiverPercent: 50, appliesFrom: "2026-12-01", appliesThrough: "2026-12-31" }))).not.toContain(" - ");
  });
  test("the schema change is drizzle migration 0034, journaled with a snapshot", () => {
    expect(readFileSync("drizzle/migrations/0034_fee_waivers.sql", "utf8")).toContain("fee_waiver");
    const journal = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8"));
    expect(journal.entries.find((e: { idx: number }) => e.idx === 34)).toMatchObject({ idx: 34, tag: "0034_fee_waivers", breakpoints: true });
    expect(readFileSync("drizzle/migrations/meta/0034_snapshot.json", "utf8")).toContain("cb332436-0688-4e94-ac5c-31850c80f0b0");
  });
  test("booking details, driver profile, Payments and Charges show the waiver", () => {
    expect(readFileSync("src/components/admin/BookingDetails.tsx", "utf8")).toContain("<DealsTab rentalId={rentalId}");
    expect(readFileSync("src/components/admin/DriverRentalDetails.tsx", "utf8")).toContain("<DealsTab rentalId={rentalId}");
    expect(readFileSync("src/components/admin/PaymentsPanel.tsx", "utf8")).toContain("<WaivedTag show={isWaivedCharge(p)} />");
    expect(readFileSync("src/components/admin/ChargesPanel.tsx", "utf8")).toContain("isWaivedCharge");
    expect(readFileSync("src/components/admin/BookingDetails.tsx", "utf8")).toContain("WaivedTag");
  });
});

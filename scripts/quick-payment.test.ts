import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  QUICK_PAYMENT_METHOD_LABEL,
  QUICK_PAYMENT_TYPE_LABEL,
  openQuickCharges,
  paidOnProblem,
  quickChargeOwed,
  quickPaymentProblem,
  quickPaymentReason,
  quickPaymentTypeOf,
} from "../src/lib/quick-payment";
import { markPaymentPaid } from "../src/lib/payment-mark-paid.server";
import { etToday } from "../src/lib/money-rules";
import { feePortionCents, splitPassThrough } from "../src/lib/pass-through";

const D = "11111111-1111-4111-8111-111111111111";
const rows = [
  { id: "a", driver_id: D, status: "overdue", type: "rent", amount: 350, balance_due: 350, due_date: "2027-01-01" },
  { id: "b", driver_id: D, status: "current", type: "toll", amount: 38.07, balance_due: null, due_date: "2026-12-20", reason: "SunPass" },
  { id: "c", driver_id: D, status: "failed", type: "fee", amount: 125, balance_due: 125, due_date: "2026-12-10", reason: "Citation 1234" },
  { id: "d", driver_id: D, status: "paid", type: "rent", amount: 350, balance_due: 0, due_date: "2026-12-25" },
  { id: "e", driver_id: D, status: "overdue", type: "rent", amount: 450, balance_due: 450, late_fees: 100, due_date: "2026-12-28" },
  { id: "f", driver_id: D, status: "current", type: "reservation", amount: 100, balance_due: 100, due_date: "2026-12-01" },
  { id: "g", driver_id: "other", status: "overdue", type: "rent", amount: 350, balance_due: 350, due_date: "2027-01-01" },
  { id: "h", driver_id: D, status: "current", type: "damage", amount: 2450.75, balance_due: 2450.75, due_date: "2027-01-02" },
];

describe("Quick Payment helpers", () => {
  test("labels are Title Case with no em dashes", () => {
    for (const l of [...Object.values(QUICK_PAYMENT_TYPE_LABEL), ...Object.values(QUICK_PAYMENT_METHOD_LABEL)]) {
      expect(l).not.toContain("\u2014");
      for (const w of l.split(" ")) expect(w[0]).toBe(w[0].toUpperCase());
    }
    expect(Object.values(QUICK_PAYMENT_METHOD_LABEL)).toEqual(["Cash", "Zelle", "Cash App", "Check", "Card Outside Stripe"]);
  });
  test("types: ticket from reason, fee reads Other", () => {
    expect(quickPaymentTypeOf(rows[2] as any)).toBe("ticket");
    expect(quickPaymentTypeOf({ id: "x", type: "fee", reason: "Cleaning" } as any)).toBe("other");
  });
  test("open charges: this renter, open, owed, no reservation holds, oldest first", () => {
    expect(openQuickCharges(rows as any, D, null).map((r) => r.id)).toEqual(["c", "b", "e", "a", "h"]);
    expect(openQuickCharges(rows as any, D, "rent").map((r) => r.id)).toEqual(["e", "a"]);
    expect(openQuickCharges(rows as any, D, "late_fee").map((r) => r.id)).toEqual(["e"]);
    expect(openQuickCharges(rows as any, D, "toll").map((r) => r.id)).toEqual(["b"]);
    expect(openQuickCharges(rows as any, null, "rent")).toEqual([]);
  });
  test("toll is owed at the full amount", () => {
    expect(quickChargeOwed(rows[1] as any)).toBe(38.07);
  });
  test("draft checks", () => {
    const today = "2027-01-02";
    const base = { driverId: D, paymentId: "a", type: "rent" as const, method: "zelle" as const, amount: 350, paidOn: today };
    expect(quickPaymentProblem(base, rows[0] as any, today)).toBeNull();
    expect(quickPaymentProblem({ ...base, method: null }, rows[0] as any, today)).toBe("Choose how it was paid.");
    expect(quickPaymentProblem({ ...base, amount: 350.02 }, rows[0] as any, today)).toBe("Amount cannot be more than the open balance.");
    expect(quickPaymentProblem({ ...base, amount: 0 }, rows[0] as any, today)).toBe("Enter an amount greater than zero.");
    expect(quickPaymentProblem({ ...base, paidOn: "2027-01-03" }, rows[0] as any, today)).toBe("The date cannot be in the future.");
    expect(quickPaymentProblem({ ...base, paidOn: "2026-10-01" }, rows[0] as any, today)).toBe("The date is more than 90 days ago.");
    expect(quickPaymentProblem({ ...base, amount: 2450.75, paymentId: "h" }, rows[7] as any, today)).toBeNull();
    expect(paidOnProblem(null, today)).toBeNull();
    expect(paidOnProblem("2027-01-05", today)).toBe("The paid date cannot be in the future.");
  });
  test("reason text", () => {
    expect(quickPaymentReason("cash_app", " CA-123 ")).toBe("Quick Payment: Cash App (CA-123)");
    expect(quickPaymentReason("card_outside_stripe")).toBe("Quick Payment: Card Outside Stripe");
  });
});

// A minimal service-role stand-in: one payments row, audit_log inserts recorded.
function fakeAdmin(row: Record<string, any>, opts: { failAudit?: boolean } = {}) {
  const state = { row: { ...row }, audits: [] as any[], updates: [] as any[] };
  const admin = {
    from(table: string) {
      if (table === "audit_log") {
        return { insert: async (e: any) => { if (opts.failAudit) return { error: { message: "nope" } }; state.audits.push(e); return { error: null }; } };
      }
      let patch: any = null;
      const filters: [string, any][] = [];
      const q: any = {
        select() { return q; },
        update(p: any) { patch = p; return q; },
        eq(k: string, v: any) { filters.push([k, v]); return q; },
        async maybeSingle() { return { data: { ...state.row } }; },
        then(res: any) {
          const match = filters.every(([k, v]) => state.row[k] === v);
          if (patch && match) { state.updates.push(patch); Object.assign(state.row, patch); }
          return Promise.resolve({ data: match ? [{ id: state.row.id }] : [], error: null }).then(res);
        },
      };
      return q;
    },
  };
  return { admin, state };
}
const actor = { userId: "u1", email: "staff@example.com", role: "manager" };

describe("markPaymentPaid with Quick Payment fields", () => {
  test("full payment back-dated: paid_date is the chosen date, audit has source", async () => {
    const today = etToday();
    const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 3);
    const paidOn = d.toISOString().slice(0, 10);
    const { admin, state } = fakeAdmin({ id: "p1", status: "overdue", amount: 350, balance_due: 350, notes: null, type: "rent" });
    const res = await markPaymentPaid(admin, { paymentId: "p1", method: "Zelle", reason: "Quick Payment: Zelle", amount: 350, expectedStatus: "overdue", expectedBalance: 350, paidOn, source: "quick_payment" }, actor);
    expect(res).toMatchObject({ ok: true, status: "paid", amount: 350 });
    expect(state.row.paid_date).toBe(paidOn);
    expect(state.row.balance_due).toBe(0);
    expect(state.row.notes).toContain(`Received: ${paidOn}`);
    expect(state.audits[0].action).toBe("payment.mark_paid");
    expect(state.audits[0].metadata).toMatchObject({ source: "quick_payment", paid_on: paidOn, amount: 350, partial: false });
  });
  test("partial payment lowers the balance and keeps the row open", async () => {
    const { admin, state } = fakeAdmin({ id: "p2", status: "current", amount: 403.02, balance_due: 403.02, notes: null, type: "toll" });
    const res = await markPaymentPaid(admin, { paymentId: "p2", method: "Cash", reason: "Quick Payment: Cash", amount: 200, expectedStatus: "current", expectedBalance: 403.02, source: "quick_payment" }, actor);
    expect(res).toMatchObject({ ok: true, status: "current", amount: 200 });
    expect(state.row.balance_due).toBe(203.02);
    expect(state.row.status).toBe("current");
    expect(state.audits[0].metadata.partial).toBe(true);
  });
  test("large amounts have no cap", async () => {
    const { admin, state } = fakeAdmin({ id: "p3", status: "overdue", amount: 2450.75, balance_due: 2450.75, notes: null, type: "damage" });
    const res = await markPaymentPaid(admin, { paymentId: "p3", method: "Check", reason: "Quick Payment: Check", amount: 2450.75, expectedStatus: "overdue", expectedBalance: 2450.75 }, actor);
    expect(res).toMatchObject({ ok: true, status: "paid" });
    expect(state.row.balance_due).toBe(0);
  });
  test("a changed balance saves nothing (no double record)", async () => {
    const { admin, state } = fakeAdmin({ id: "p4", status: "current", amount: 403.02, balance_due: 203.02, notes: null, type: "toll" });
    const res = await markPaymentPaid(admin, { paymentId: "p4", method: "Cash", reason: "Quick Payment: Cash", amount: 200, expectedStatus: "current", expectedBalance: 403.02 }, actor);
    expect(res.ok).toBe(false);
    expect(state.updates.length).toBe(0);
    expect(state.audits.length).toBe(0);
  });
  test("future date and over-balance are refused", async () => {
    const { admin, state } = fakeAdmin({ id: "p5", status: "current", amount: 350, balance_due: 350, notes: null, type: "rent" });
    expect((await markPaymentPaid(admin, { paymentId: "p5", method: "Cash", reason: "x12", paidOn: "2999-01-01" }, actor)).ok).toBe(false);
    expect((await markPaymentPaid(admin, { paymentId: "p5", method: "Cash", reason: "x12", amount: 351 }, actor)).ok).toBe(false);
    expect(state.updates.length).toBe(0);
  });
  test("audit failure undoes the change", async () => {
    const { admin, state } = fakeAdmin({ id: "p6", status: "overdue", amount: 350, balance_due: 350, notes: null, paid_date: null, payment_method: null, type: "rent" }, { failAudit: true });
    const res = await markPaymentPaid(admin, { paymentId: "p6", method: "Cash", reason: "Quick Payment: Cash", amount: 350, expectedStatus: "overdue", expectedBalance: 350 }, actor);
    expect(res.ok).toBe(false);
    expect(state.row.status).toBe("overdue");
    expect(state.row.balance_due).toBe(350);
  });
});

describe("Quick Payment never charges or messages", () => {
  const files = ["src/lib/quick-payment.ts", "src/lib/quick-payment.functions.ts", "src/components/admin/QuickPaymentDialog.tsx"].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  test("no Stripe, SMS or email imports", () => {
    for (const src of files) {
      expect(src).not.toMatch(/stripe\.server|chargeCard|collectRows|quo|sms|resend|send-email|sendEmail|notify/i);
      expect(src).not.toContain("\u2014");
    }
  });
  test("toll revenue still counts only our fee (pass-through unchanged)", () => {
    const split = splitPassThrough({ chargeType: "toll", amount: 38.07, adminFee: 4.95, notes: null });
    expect(feePortionCents(split, 4302)).toBe(495);
  });
});

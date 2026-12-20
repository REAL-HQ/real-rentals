// Combined rent + late-fee math: Amount and Late Fees can sit on one paid row
// without breaking collected, billed, net, or upcoming totals.
// Synthetic rows only. No live database.
//
// Run: bun test scripts/combined-rent-late-fee.test.ts
import { describe, expect, test } from "bun:test";
import { billedDollars, buildWeeklyBilledCollected } from "../src/lib/overview-weekly-revenue";
import { collectedNet, collectedOn, paymentChargeGross, withoutCoveringLumps } from "../src/lib/money-rules";
import { collectedInRange, ledgerPaymentFromRow, paymentNet } from "../src/lib/rental-ledger";
import { earningsInRange } from "../src/lib/earnings-range";
import { paymentOwed } from "../src/lib/rental-owes";
import { readFileSync } from "node:fs";

const TODAY = "2026-12-19";
const COMBINED = {
  id: "59d1cdec-d8f6-4283-bc02-8399a2b064db",
  rental_id: "83668a8d-1868-45c5-bb20-38f54491ab6c",
  driver_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  type: "rent",
  status: "paid",
  amount: 350,
  late_fees: 300,
  balance_due: 0,
  net_collected: 650,
  refunded_amount: 0,
  due_date: "2026-12-17",
  paid_date: TODAY,
};

const HISTORICAL_PAID = {
  id: "hist-paid",
  type: "rent",
  status: "paid",
  amount: 650,
  late_fees: 0,
  net_collected: 650,
  refunded_amount: 0,
  due_date: "2026-12-17",
  paid_date: TODAY,
};

const OPEN_RENT = {
  id: "open-rent",
  type: "rent",
  status: "overdue",
  amount: 350,
  late_fees: 100,
  balance_due: 450,
  net_collected: 0,
  due_date: "2026-12-17",
  paid_date: null,
};

const UPCOMING = {
  id: "upcoming",
  type: "rent",
  status: "upcoming",
  amount: 350,
  late_fees: 0,
  balance_due: 350,
  net_collected: 0,
  due_date: "2026-12-24",
  paid_date: null,
};

describe("combined rent + late-fee math", () => {
  test("Amount $350 and Late Fees $300 collect $650 and bill $650", () => {
    expect(paymentChargeGross(COMBINED)).toBe(650);
    expect(collectedNet(COMBINED)).toBe(650);
    expect(collectedOn(COMBINED)?.net).toBe(650);
    expect(billedDollars(COMBINED)).toBe(650);
    expect(paymentNet(ledgerPaymentFromRow(COMBINED))).toBe(650);
    expect(collectedNet({ ...COMBINED, net_collected: null })).toBe(650);
  });

  test("historical paid rows with late_fees 0 keep amount as collected and billed", () => {
    expect(paymentChargeGross(HISTORICAL_PAID)).toBe(650);
    expect(collectedNet(HISTORICAL_PAID)).toBe(650);
    expect(billedDollars(HISTORICAL_PAID)).toBe(650);
  });

  test("unpaid rent still owes amount + late fees, and upcoming rent stays $350", () => {
    expect(paymentOwed(OPEN_RENT)).toBe(450);
    expect(billedDollars(OPEN_RENT)).toBe(450);
    expect(collectedNet(OPEN_RENT)).toBe(0);
    expect(paymentOwed(UPCOMING)).toBe(350);
    expect(billedDollars(UPCOMING)).toBe(350);
    expect(collectedNet(UPCOMING)).toBe(0);
  });

  test("a late_fee row does not add late_fees on top of amount", () => {
    const fee = { type: "late_fee", status: "paid", amount: 200, late_fees: 0, net_collected: 200, paid_date: TODAY };
    expect(paymentChargeGross(fee)).toBe(200);
    expect(collectedNet(fee)).toBe(200);
    expect(billedDollars(fee)).toBe(200);
  });

  test("Overview Billed vs Collected, Earnings, and the ledger all count $650 once", () => {
    const series = buildWeeklyBilledCollected({
      now: new Date("2026-12-19T17:00:00Z"),
      collected: [COMBINED],
      billed: [COMBINED],
      label: (d) => d.toISOString().slice(0, 10),
    });
    const week = series.find((w) => w.iso === "2026-12-13");
    expect(week?.collected).toBe(650);
    expect(week?.billed).toBe(650);
    expect(collectedInRange([ledgerPaymentFromRow(COMBINED)], TODAY, TODAY).total).toBe(650);
    expect(earningsInRange([COMBINED], TODAY, TODAY).totalCents).toBe(65000);
  });

  test("a covering $650 lump is dropped when the split paid rows already add up to it", () => {
    const rent = { ...COMBINED, id: "rent", amount: 350, late_fees: 100, net_collected: 450, stripe_payment_intent_id: "pi_combined" };
    const fee = { id: "fee", type: "late_fee", status: "paid", amount: 200, late_fees: 0, net_collected: 200, paid_date: TODAY, stripe_payment_intent_id: null, notes: "PaymentIntent pi_combined" };
    const lump = { id: "lump", type: "rent", status: "paid", amount: 650, late_fees: 0, net_collected: 650, paid_date: TODAY, stripe_payment_intent_id: "pi_combined" };
    const kept = withoutCoveringLumps([rent, fee, lump]);
    expect(kept.some((r) => r.id === "lump")).toBe(false);
    expect(kept.reduce((s, r) => s + collectedNet(r), 0)).toBe(650);
  });

  test("partial refund leaves collected at charge gross minus the refund", () => {
    expect(collectedNet({ ...COMBINED, net_collected: 500, refunded_amount: 150 })).toBe(500);
    expect(collectedNet({ ...COMBINED, net_collected: null, refunded_amount: 150 })).toBe(500);
  });
});

describe("migration", () => {
  test("net_collected includes late fees on paid rent rows and stays idempotent", () => {
    const sql = readFileSync("supabase/migrations/20261220120000_payments_net_collected_late_fees.sql", "utf8");
    expect(sql).toContain("late_fees");
    expect(sql).toContain("SET EXPRESSION AS");
    expect(sql).toContain("payments_refund_bounded");
    expect(sql).toContain("apply_payment_refund");
    expect(sql).not.toMatch(/UPDATE\s+public\.payments[\s\S]*59d1cdec-d8f6-4283-bc02-8399a2b064db/i);
  });
});

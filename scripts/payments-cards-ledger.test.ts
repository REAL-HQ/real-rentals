// Payments cards wait for the shared ledger (Regina, Nov 30 2026). The cards are
// computed in the browser and get the daily rent plans from the ledger snapshot.
// Before the snapshot arrived (or when it failed) they showed a daily renter at the
// weekly rate: Due This Week $1,685.23 and Expected $1,885.23 instead of $1,885.23
// and $1,935.23. Now Overdue, Due This Week and Collected show "…" while it loads
// and "Unavailable" when it fails, never numbers without the plans.
//
// Run: bun test scripts/payments-cards-ledger.test.ts
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import { PaymentSummaryCards } from "../src/components/admin/PaymentSummaryCards";

const now = new Date("2026-11-30T09:56:00Z"); // 4:56 AM ET Mon Nov 30
const rentals = [
  { id: "R", status: "active", next_payment_due: "2026-11-30", weekly_rate: 350, autopay_active: false, stripe_subscription_id: null, start_date: "2026-10-17", end_date: null },
  { id: "W", status: "active", next_payment_due: "2026-12-02", weekly_rate: 350, autopay_active: true, stripe_subscription_id: "sub_w", start_date: "2026-11-01", end_date: null },
];
const paid = (id: string, rental: string, amount: number, due: string, paidOn = due) => ({ id, rental_id: rental, type: "rent", reason: "rent", status: "paid", amount, balance_due: 0, net_collected: amount, due_date: due, paid_date: paidOn });
const payments = [paid("r28", "R", 100, "2026-11-28"), paid("r29", "R", 100, "2026-11-29"), paid("w25", "W", 350, "2026-11-25")];
const plans = new Map([["R", { dailyRate: 50, startsOn: "2026-11-30", endsOn: null, note: "" }]]) as any;
const summary = (dailyPlans: any) => buildPaymentsSummary({ payments: payments as any, coveredIds: new Set(), rentals: rentals as any, now, dailyPlans });
const html = (ledger: "ready" | "loading" | "failed", s = summary(plans)) =>
  renderToStaticMarkup(createElement(PaymentSummaryCards, { summary: s, ledger, overdueActive: false, collectionsActive: false, failedActive: false, onOverdue: () => {}, onFailed: () => {} }));

describe("daily plan in the Payments cards", () => {
  test("with the plans: Regina is 7 x $50 due and 6 x $50 + Sunday's $100 expected", () => {
    const s = summary(plans);
    expect(s.dueThisWeek.total).toBe(700); // Regina $350 + W $350 (Dec 2)
    expect(s.collectedThisWeek.expectedByKind.rent).toBe(750); // Regina $100 (Nov 29) + $300, W $350
  });

  test("without the plans the same rows read weekly, which is why the cards must wait", () => {
    const s = summary(new Map());
    expect(s.dueThisWeek.total).toBe(500);
    expect(s.collectedThisWeek.expectedByKind.rent).toBe(700);
  });
});

describe("cards and the ledger snapshot", () => {
  test("ready: the numbers show", () => {
    const out = html("ready");
    expect(out).toContain("$700");
    expect(out).toContain("Autopay $350 · Link/Manual $350");
  });

  test("loading: no dollar figures on Overdue, Due This Week or Collected", () => {
    const out = html("loading", summary(new Map()));
    expect(out).not.toContain("$500");
    expect(out).not.toContain("expected");
    expect(out).toContain("…");
  });

  test("failed: says Unavailable instead of weekly numbers", () => {
    const out = html("failed", summary(new Map()));
    expect(out).toContain("Unavailable");
    expect(out).not.toContain("$500");
  });

  test("PaymentsPanel passes the snapshot state to the cards", () => {
    const src = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain('ledger={preview ? "ready" : ledgerSnapshot.data ? "ready" : ledgerSnapshot.failed ? "failed" : "loading"}');
  });
});

describe("Outstanding counts a daily renter's unbilled day, once", () => {
  const { buildLedgerSnapshot, ledgerPaymentFromRow, ledgerRentalFromRow, unbilledOwed } = require("../src/lib/rental-ledger");
  const snap = (rows: any[]) => buildLedgerSnapshot({ today: "2026-11-30", rentals: rentals.map((r) => ledgerRentalFromRow(r)), payments: rows.map((p) => ledgerPaymentFromRow(p)), dailyPlans: plans });

  test("today unbilled: $50 for Regina, the same as Bookings Owes", () => {
    const s = snap(payments);
    const u = unbilledOwed(s.rentals);
    expect(u.total).toBe(50);
    expect(u.byRental.R).toBe(50);
    expect(s.rentals.find((r: any) => r.rentalId === "R").owedNow).toBe(50);
  });

  test("today paid: nothing unbilled", () => {
    expect(unbilledOwed(snap([...payments, paid("r30", "R", 50, "2026-11-30")]).rentals).total).toBe(0);
  });

  test("today billed as an open row inside the plan: the pill skips the row (covered), so $50 is counted once", () => {
    const { coveredRentIds } = require("../src/lib/rental-ledger");
    const open = { id: "o30", rental_id: "R", type: "rent", reason: "Daily rent", status: "current", amount: 50, balance_due: 50, net_collected: 0, due_date: "2026-11-30", paid_date: null };
    const rows = [...payments, open];
    const s = snap(rows);
    const covered = coveredRentIds(rows.map((p) => ledgerPaymentFromRow(p)), plans);
    expect(covered.has("o30")).toBe(true);
    const rowPart = rows.filter((p) => p.status === "current" && !covered.has(p.id)).reduce((a, p) => a + p.balance_due, 0);
    expect(rowPart + unbilledOwed(s.rentals).total).toBe(50);
    expect(s.rentals.find((r: any) => r.rentalId === "R").owedNow).toBe(50);
  });

  test("Overdue view counts only overdue unbilled days; today is not overdue", () => {
    expect(unbilledOwed(snap(payments).rentals, { overdueOnly: true }).total).toBe(0);
  });

  test("PaymentsPanel adds it to the Outstanding pill", () => {
    const src = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain("unbilledOwed(ledgerSnapshot.data.rentals");
    expect(src).toContain("${outstandingTotal.toLocaleString()}");
  });
});

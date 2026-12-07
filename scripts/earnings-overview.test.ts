/**
 * Earnings overview layout helpers. Statement lines, top source and renter
 * rows, and Needs Attention. Copy only: Incidentals is the red chart series,
 * Expenses stays company costs.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EARNINGS_BUCKETS, EXPENSES_HELP, INCIDENTALS_HELP, earningsBucket } from "../src/lib/earnings-hub";
import { attentionItems, factualNotes, statementRows, topNonZero, visibleStatementRows, type StatementInput } from "../src/lib/earnings-overview";

const month = (over: Partial<StatementInput["current"]> = {}): StatementInput["current"] => ({
  revenueCents: 10000,
  refundsCents: 0,
  expenseCents: 2000,
  netCents: 7000,
  feesComplete: true,
  revenueComplete: true,
  expensesComplete: true,
  refundsComplete: true,
  ...over,
});

function input(over: Partial<StatementInput> = {}): StatementInput {
  return {
    current: month(),
    previous: month({ revenueCents: 8000, netCents: 5000 }),
    change: { revenueCents: 2000, refundsCents: 0, expenseCents: 0, netCents: 2000 },
    companyFeesCents: 300,
    priorCompanyFeesCents: 200,
    ...over,
  };
}

describe("statement rows", () => {
  test("always shows Revenue, Expenses and Net, and hides a zero refund line", () => {
    const rows = statementRows(input());
    const shown = visibleStatementRows(rows, { showZeros: false, expandedIds: [] }).map((row) => row.label);
    expect(shown).toEqual(["Revenue", "Expenses", "Fees", "Net"]);
    expect(rows.find((row) => row.id === "expenses")?.help).toBe(EXPENSES_HELP);
    const withZeros = visibleStatementRows(rows, { showZeros: true, expandedIds: [] }).map((row) => row.id);
    expect(withZeros).toContain("refunds");
  });

  test("Expenses starts closed, and Fixed Costs opens only after Expenses does", () => {
    const rows = statementRows(input({
      fixed: {
        since: "2026-01-01",
        current: { totalCents: 400, commercialCents: 200, renterCents: 100, gpsCents: 50, reserveCents: 50 },
        previous: null,
      },
    }));
    expect(rows.find((row) => row.id === "expenses")?.current).toBe(2000);
    expect(rows.find((row) => row.id === "fixed")).toMatchObject({ parentId: "expenses", current: 350 });
    expect(rows.find((row) => row.id === "fees")?.parentId).toBeNull();
    const closed = visibleStatementRows(rows, { showZeros: false, expandedIds: [] }).map((row) => row.id);
    expect(closed).toContain("expenses");
    expect(closed).not.toContain("fixed");
    expect(closed).not.toContain("commercial");
    const expensesOpen = visibleStatementRows(rows, { showZeros: false, expandedIds: ["expenses"] }).map((row) => row.id);
    expect(expensesOpen).toContain("fixed");
    expect(expensesOpen).not.toContain("commercial");
    expect(expensesOpen).not.toContain("gps");
    const onlyFixed = visibleStatementRows(rows, { showZeros: false, expandedIds: ["fixed"] }).map((row) => row.id);
    expect(onlyFixed).not.toContain("fixed");
    expect(onlyFixed).not.toContain("commercial");
    const open = visibleStatementRows(rows, { showZeros: false, expandedIds: ["expenses", "fixed"] }).map((row) => row.label);
    expect(open).toEqual(["Revenue", "Expenses", "Fixed Costs", "Commercial Insurance", "Renter Insurance", "GPS", "Fees", "Net", "Reserve Set-Aside", "Net After Reserve"]);
    const reserve = rows.find((row) => row.id === "reserve");
    const after = rows.find((row) => row.id === "net_after_reserve");
    expect(reserve).toMatchObject({ label: "Reserve Set-Aside", current: 50, parentId: null });
    expect(after).toMatchObject({ label: "Net After Reserve", current: 6950 });
  });

  test("a filter that turns Fixed Costs off leaves those lines out", () => {
    const rows = statementRows(input({ fixed: { since: "2026-01-01", current: null, previous: null } }));
    expect(rows.map((row) => row.id)).not.toContain("fixed");
  });
});

describe("top rows and attention", () => {
  test("zeros stay out and Show All reveals the rest", () => {
    const rows = [{ id: "a", cents: 10 }, { id: "b", cents: 0 }, { id: "c", cents: 50 }, { id: "d", cents: 30 }, { id: "e", cents: 20 }, { id: "f", cents: 40 }, { id: "g", cents: 5 }];
    const top = topNonZero(rows, (row) => row.cents, false, 5);
    expect(top.shown.map((row) => row.id)).toEqual(["c", "f", "d", "e", "a"]);
    expect(top.more).toBe(1);
    expect(top.zeroCount).toBe(1);
    expect(topNonZero(rows, (row) => row.cents, true, 5).shown).toHaveLength(6);
  });

  test("Needs Attention skips Overdue and an all-zero snapshot", () => {
    expect(attentionItems({ openCents: 0, openCount: 0, depositsHeldCents: 0, depositCount: 0, unattributedRevenueCents: 0, unattributedCount: 0 })).toEqual([]);
    const items = attentionItems({
      openCents: 100,
      openCount: 1,
      depositsHeldCents: 200,
      depositCount: 2,
      unattributedRevenueCents: 50,
      unattributedCount: 1,
      depositsExcludedCents: 25,
      depositRefundsExcludedCents: 10,
    });
    expect(items.map((item) => item.label)).toEqual(["Open", "Held Funds", "Held Funds Excluded", "Held Funds Returned", "Unattributed"]);
    expect(items.map((item) => item.id)).not.toContain("overdue");
  });

  test("standing explanations leave the notes list", () => {
    const notes = factualNotes([
      "Stripe fees are a company cost. They are not split by car, so each car net is revenue minus refunds minus expenses.",
      "GPS is excluded from Expenses because Fixed Costs already charge it.",
      "Fixed Costs count from Jan 1.",
    ]);
    expect(notes).toEqual(["GPS is excluded from Expenses because Fixed Costs already charge it."]);
  });
});

describe("Incidentals copy", () => {
  test("the red series keeps its id and sums toll, damage and fee", () => {
    const series = EARNINGS_BUCKETS.find((b) => b.id === "reimbursements");
    expect(series).toMatchObject({ label: "Incidentals", color: "#FF3B30", help: INCIDENTALS_HELP });
    expect(INCIDENTALS_HELP).toBe("Tolls, violations, damage, fuel and fees billed back to renters.");
    expect(EXPENSES_HELP).toBe("Costs the company pays, like maintenance, repairs, insurance, and renter reimbursements. Renter reimbursements are included. Deducted from gross revenue.");
    expect(earningsBucket("toll")).toBe("reimbursements");
    expect(earningsBucket("damage")).toBe("reimbursements");
    expect(earningsBucket("fee")).toBe("reimbursements");
    expect(earningsBucket("fuel")).toBe("other");
    expect(earningsBucket("late_fee")).toBe("other");
  });

  test("the old Expenses label for that series is gone from the hub, the legend and the P&L", () => {
    const files = [
      "src/lib/earnings-hub.ts",
      "src/lib/earnings-overview.ts",
      "src/components/admin/accounting/EarningsHubHeader.tsx",
      "src/components/admin/OwnerPnlPanel.tsx",
      "src/components/admin/nav-config.ts",
    ];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toContain("Renter Charges");
      expect(src).not.toContain("passed to renters");
    }
    expect(readFileSync("src/components/admin/nav-config.ts", "utf8")).toContain("Rent, Reservation Fees, Balances And Incidentals");
  });
});

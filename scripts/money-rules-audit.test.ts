/**
 * Numbers-audit fixes. Synthetic rows only.
 * Run: bun test scripts/money-rules-audit.test.ts
 */
import { describe, expect, test } from "bun:test";
import { etDay, etToday, collectedOn } from "../src/lib/money-rules";
import { maintenanceDay } from "../src/lib/accounting-overview";
import {
  buildLedgerSnapshot,
  fleetOverdue,
  coveredRentIds,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
} from "../src/lib/rental-ledger";
import { buildWeeklyBilledCollected } from "../src/lib/overview-weekly-revenue";
import { buildEarningsOutlook, outlookForYear } from "../src/lib/earnings-outlook";
import { buildOwnerPnlMonth, decideCharge, paymentVehicleId } from "../src/lib/owner-pnl";
import { earningsBucket, isOneDayRentFee } from "../src/lib/earnings-hub";
import { portalAmountDueCents } from "../src/lib/driver-overview";
import { leadBucket, leadFilterBuckets, leadTileCounts, leadTileRows, type LeadRow } from "../src/lib/lead-priorities";
import { readFileSync } from "node:fs";
import { ownerKpis, withLedgerTolls } from "../src/lib/accounting-kpis";
import { netAfterReserve, netWithLedgerTolls, reserveSetAside } from "../src/lib/owner-pnl-fixed";
import { statementRows } from "../src/lib/earnings-overview";
import { reimbursementExpenses } from "../src/lib/renter-reimbursements";
import { assembleLedger } from "../src/lib/accounting-expense-ledger";
import { EXPENSES_HELP } from "../src/lib/earnings-hub";

const LATE_NIGHT_ET = new Date("2026-12-07T04:30:00.000Z"); // 11:30 PM ET on Dec 6

describe("Eastern business dates", () => {
  test("11:30 PM ET is still that Eastern day, not the next UTC date", () => {
    expect(etToday(LATE_NIGHT_ET)).toBe("2026-12-06");
    expect(LATE_NIGHT_ET.toISOString().slice(0, 10)).toBe("2026-12-07");
    expect(etDay(LATE_NIGHT_ET.toISOString())).toBe("2026-12-06");
    expect(maintenanceDay({ performed_on: null, completed_at: LATE_NIGHT_ET.toISOString(), created_at: null })).toBe("2026-12-06");
    expect(maintenanceDay({ performed_on: "2026-12-06", completed_at: LATE_NIGHT_ET.toISOString(), created_at: null })).toBe("2026-12-06");
  });
});

describe("one overdue definition", () => {
  test("a settled balance of 0 counts as 0", () => {
    const row = ledgerPaymentFromRow({
      id: "settled", rental_id: "r", driver_id: "d", type: "rent", status: "overdue",
      amount: 600, balance_due: 0, late_fees: 0, due_date: "2026-12-01",
    });
    const today = "2026-12-06";
    const summary = fleetOverdue([], [row], coveredRentIds([row]), today);
    expect(summary.total).toBe(0);
    expect(summary.lateFees).toBe(0);
  });

  test("late fees stay inside Past Due and are listed on their own", () => {
    const row = ledgerPaymentFromRow({
      id: "open", rental_id: "r", driver_id: "d", type: "rent", status: "overdue",
      amount: 600, balance_due: 700, late_fees: 100, due_date: "2026-12-01",
    });
    const today = "2026-12-06";
    const summary = fleetOverdue([], [row], coveredRentIds([row]), today);
    expect(summary.total).toBe(700);
    expect(summary.lateFees).toBe(100);
  });
});

describe("billed minus collected", () => {
  test("drops a covered failed row, includes late fees, and equals overdue", () => {
    const today = "2026-12-06";
    const open = {
      id: "open", rental_id: "r1", driver_id: "d", type: "rent", status: "overdue",
      amount: 600, balance_due: 700, late_fees: 100, due_date: "2026-12-01", paid_date: null,
    };
    const failed = {
      id: "failed", rental_id: "r2", driver_id: "d2", type: "rent", status: "failed",
      amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-11-20", paid_date: null,
    };
    const paid = {
      id: "paid", rental_id: "r2", driver_id: "d2", type: "rent", status: "paid",
      amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, refunded_amount: 0,
      due_date: "2026-11-20", paid_date: "2026-11-21",
    };
    const rows = [open, failed, paid].map((row) => ledgerPaymentFromRow(row));
    const overdue = fleetOverdue([], rows, coveredRentIds(rows), today);
    const series = buildWeeklyBilledCollected({
      now: new Date("2026-12-06T17:00:00Z"),
      billed: [open, failed, paid],
      collected: [paid],
      label: (d) => d.toISOString().slice(0, 10),
    });
    const billed = series.reduce((s, w) => s + w.billed, 0);
    const collected = series.reduce((s, w) => s + w.collected, 0);
    expect(Math.round((billed - collected) * 100) / 100).toBe(overdue.total);
    expect(overdue.total).toBe(700);
    expect(overdue.lateFees).toBe(100);
  });
});

describe("earnings outlook allocation", () => {
  test("a rounding gap stays on a real vehicle, and a closed rental uses the payment vehicle", () => {
    const today = "2026-12-06";
    const rental = {
      id: "r", status: "active", vehicle_id: "car-a", weekly_rate: 300, next_payment_due: "2026-12-20",
      start_date: "2026-10-01", autopay_active: false,
    };
    const closed = { id: "closed", status: "completed", vehicle_id: "car-b", weekly_rate: 0, next_payment_due: null };
    const open = ledgerPaymentFromRow({
      id: "p", rental_id: "r", vehicle_id: "car-a", type: "rent", status: "overdue",
      amount: 100.01, balance_due: 100.01, due_date: "2026-11-02",
    });
    const closedFee = ledgerPaymentFromRow({
      id: "c", rental_id: "closed", vehicle_id: "car-b", type: "fee", status: "unpaid",
      amount: 40, balance_due: 40, due_date: "2026-10-12",
    });
    const outlook = buildEarningsOutlook({ today, rentalRows: [rental, closed], payments: [open, closedFee] });
    const snap = buildLedgerSnapshot({ today, rentals: [rental, closed].map(ledgerRentalFromRow), payments: [open, closedFee] });
    expect(outlook.overdueCents).toBe(Math.round(snap.overdue.total * 100));
    expect(outlook.entries.some((e) => e.unassigned && e.vehicleId == null && e.month === today.slice(0, 7) && e.overdueCents > 0 && e.upcomingCents === 0)).toBe(false);
    const filtered = outlookForYear(outlook, 2026, "car-b");
    expect(filtered.overdueCents).toBe(4000);
  });
});

describe("owner payouts", () => {
  test("a partial cash refund matches collectedOn and is not subtracted twice", () => {
    const month = buildOwnerPnlMonth({
      month: "2026-10",
      charges: [],
      payments: [{
        id: "cash1", vehicleId: "v1", type: "rent", status: "paid", paymentMethod: "cash",
        amount: "100.00", refundedAmount: "25.00", netCollected: "75.00", paidDate: "2026-10-10",
        paymentIntentId: null, invoiceId: null, subscriptionId: null,
      }],
      rentals: [], expenses: [], maintenance: [], refunds: [{
        id: "rf", amount: "25.00", status: "succeeded", createdAt: "2026-10-11T15:00:00.000Z", paymentIds: ["cash1"],
      }],
    });
    const got = collectedOn({ status: "paid", paid_date: "2026-10-10", net_collected: 75, amount: 100, refunded_amount: 25 });
    expect(got?.net).toBe(75);
    expect(month?.revenueCents).toBe(7500);
    expect(month?.refundsCents).toBe(0);
  });

  test("a swap keeps earlier money on the payment vehicle, then the car as of that day", () => {
    const rental = { id: "r", vehicleId: "new-car", customerId: null, subscriptionId: null };
    const swaps = [{ rentalId: "r", fromVehicleId: "old-car", toVehicleId: "new-car", completedAt: "2026-11-15" }];
    const base = { id: "p", rentalId: "r", type: "rent", paymentIntentId: null, invoiceId: null, subscriptionId: null };
    expect(paymentVehicleId({ ...base, vehicleId: "old-car", paidDate: "2026-10-01", dueDate: "2026-10-01" }, [rental], swaps)).toBe("old-car");
    expect(paymentVehicleId({ ...base, vehicleId: "old-car", paidDate: "2026-12-01", dueDate: "2026-12-01" }, [rental], swaps)).toBe("new-car");
    expect(paymentVehicleId({ ...base, vehicleId: null, paidDate: "2026-10-01" }, [rental], swaps)).toBe("old-car");
    expect(paymentVehicleId({ ...base, vehicleId: null, paidDate: "2026-12-01" }, [rental], swaps)).toBe("new-car");
  });

  test("a swap does not unattribute a charge whose payment still names the old car", () => {
    const rental = { id: "r", vehicleId: "new-car", customerId: "cus", subscriptionId: "sub" };
    const swaps = [{ rentalId: "r", fromVehicleId: "old-car", toVehicleId: "new-car", completedAt: "2026-11-15T15:00:00Z" }];
    const payment = { id: "p", vehicleId: "old-car", rentalId: "r", type: "rent", paymentIntentId: "pi_old", invoiceId: null, subscriptionId: "sub" };
    const charge = { id: "ch", customerId: "cus", paymentIntentId: "pi_old", invoiceId: null, subscriptionId: "sub", amountCents: 35000, currency: "usd", succeeded: true, created: Date.parse("2026-11-10T15:00:00Z") / 1000 };
    expect(decideCharge(charge, [payment], [rental], swaps)).toEqual({ kind: "vehicle", vehicleId: "old-car" });
  });
});

describe("identifiable payment-link rent", () => {
  test("a fee with a rent reason is Rent, and a bare fee stays Incidentals", () => {
    expect(isOneDayRentFee({ type: "fee", reason: "daily_50" })).toBe(true);
    expect(earningsBucket(isOneDayRentFee({ type: "fee", reason: "Rent for 2026-12-01" }) ? "rent" : "fee")).toBe("rent");
    expect(earningsBucket("fee")).toBe("reimbursements");
    expect(isOneDayRentFee({ type: "fee", reason: "cleaning" })).toBe(false);
  });
});

describe("portal balance", () => {
  test("uses the ledger amount when no charge row exists yet", () => {
    expect(portalAmountDueCents(0, 50)).toBe(5000);
    expect(portalAmountDueCents(0, null)).toBe(0);
  });
});

describe("lead tiles", () => {
  const today = "2026-12-06";
  const row = (extra: Partial<LeadRow>): LeadRow => ({
    id: extra.id ?? "l", full_name: "Synthetic", phone: null, status: "new", created_at: "2026-12-01",
    contact_status: "new", contact_status_note: null, contact_follow_up_on: null, contact_status_at: null, contact_status_by: null,
    ...extra,
  });
  const rows = [
    row({ id: "new", status: "new", contact_status: "new" }),
    row({ id: "partial", status: "partial", contact_status: "interested" }),
    row({ id: "hot", status: "reviewing", contact_status: "interested", contact_follow_up_on: "2026-12-20" }),
    row({ id: "hot-late", status: "approved", contact_status: "interested", contact_follow_up_on: "2026-11-01" }),
    row({ id: "late", status: "new", contact_status: "documents", contact_follow_up_on: "2026-11-01" }),
    row({ id: "today", status: "reviewing", contact_status: "documents", contact_follow_up_on: "2026-12-06" }),
  ];

  test("each tile count equals that tile's list", () => {
    const counts = leadTileCounts(rows, today);
    const listed = (filter: "new" | "incomplete" | "interested" | "follow_up_due") =>
      filter === "interested"
        ? leadTileRows(rows, "hot", today).length
        : leadFilterBuckets(filter).reduce((sum, bucket) => sum + rows.filter((row) => leadBucket(row, today) === bucket).length, 0);
    expect(counts.new).toBe(listed("new"));
    expect(counts.incomplete).toBe(listed("incomplete"));
    expect(counts.hot).toBe(listed("interested"));
    expect(counts.overdue).toBe(listed("follow_up_due"));
    expect(counts.hot).toBe(3);
    expect(leadTileRows(rows, "hot", today).map((r) => r.id).sort()).toEqual(["hot", "hot-late", "partial"]);
    expect(counts.new).toBe(1);
    expect(counts.incomplete).toBe(1);
  });
});

describe("renter reimbursements are expenses", () => {
  const rows = [{ id: "rb1", amount: "40.00", paidOn: "2026-10-10", vehicleId: "v1" }];

  test("the same cents lower Net on the P&L and the Expenses ledger", () => {
    const parts = reimbursementExpenses(rows, { from: "2026-10-01", before: "2026-11-01" });
    expect(parts.cents).toBe(4000);
    expect(reimbursementExpenses(rows, { from: "2026-11-01", before: "2026-12-01" }).cents).toBe(0);
    expect(reimbursementExpenses(rows, { from: "2026-10-01", before: "2026-11-01", vehicleId: "v2" }).cents).toBe(0);
    const month = buildOwnerPnlMonth({
      month: "2026-10",
      charges: [],
      payments: [],
      rentals: [],
      expenses: [],
      maintenance: [],
      refunds: [],
      reimbursements: rows,
    });
    expect(month?.expenseCents).toBe(parts.cents);
    expect(month?.netCents).toBe(-parts.cents);
    expect(month?.vehicles.find((row) => row.id === "v1")?.expenseCents).toBe(4000);
    const ledger = assembleLedger({
      expenses: [],
      tolls: [],
      reimbursements: rows,
      feeTxns: [],
      feeWindow: { gte: 0, lt: 1 },
      filters: { from: "2026-10-01", through: "2026-10-31" },
    });
    expect(ledger.totalCents).toBe(parts.cents);
    // Dec 9 2026: the (?) is one short sentence; renter reimbursements are still counted, as the totals above prove.
    expect(EXPENSES_HELP).toBe("Costs to run the fleet, like maintenance and repairs.");
    const pnl = readFileSync("src/lib/owner-pnl.ts", "utf8");
    const tiles = readFileSync("src/lib/expenses.functions.ts", "utf8");
    const list = readFileSync("src/lib/accounting-expense-ledger.ts", "utf8");
    expect(pnl).toContain("reimbursementExpenses");
    expect(tiles).toContain("reimbursementExpenses");
    expect(list).toContain("reimbursementExpenses");
  });
});

describe("reserve set-aside", () => {
  test("it is excluded from Expenses and from Net, and shown below Net", () => {
    const line = { totalCents: 25000, reserveCents: 10000, commercialCents: 10000, renterCents: 3000, gpsCents: 2000, spareCents: 0 };
    expect(reserveSetAside(line)).toEqual({ expenseCents: 15000, reserveCents: 10000 });
    expect(netAfterReserve(44500, 10000)).toBe(34500);
    const current = {
      revenueCents: 80000, refundsCents: 0, expenseCents: 20000, feesCents: 500, netCents: 44500,
      month: "2026-12", from: "2026-12-01", to: "2027-01-01", through: "2026-12-31",
      unattributedRevenueCents: 0, depositsExcludedCents: 0, depositRefundsExcludedCents: 0,
      revenueComplete: true, expensesComplete: true, refundsComplete: true, feesComplete: true,
      expenses: [], sources: [], vehicles: [], unmatched: [], notes: [], coverage: "complete" as const,
    };
    const k = ownerKpis({ current, fixed: { current: line } } as never);
    expect(k.expensesCents).toBe(35500);
    expect(k.fixedCents).toBe(15000);
    expect(k.reserveCents).toBe(10000);
    expect(k.profitCents).toBe(44500);
    const rows = statementRows({
      current, previous: null, change: null, companyFeesCents: 500, priorCompanyFeesCents: null,
      fixed: { since: "2026-11-01", current: line, previous: null },
    });
    expect(rows.find((row) => row.id === "fixed")?.current).toBe(15000);
    expect(rows.find((row) => row.id === "net")).toMatchObject({ label: "Net", current: 44500 });
    expect(rows.find((row) => row.id === "reserve")).toMatchObject({ label: "Reserve Set-Aside", current: 10000, parentId: null });
    expect(rows.find((row) => row.id === "net_after_reserve")).toMatchObject({ label: "Net After Reserve", current: 34500 });
    for (const file of ["src/lib/owner-pnl-range.ts", "src/lib/earnings-overview.ts", "src/lib/accounting-kpis.ts"]) {
      expect(readFileSync(file, "utf8")).toContain("reserveSetAside");
    }
  });
});

describe("earnings net and tolls", () => {
  test("Overview and Expenses use the same toll adjustment", () => {
    const base = ownerKpis({
      current: {
        revenueCents: 20000, refundsCents: 0, expenseCents: 4000, feesCents: 100, netCents: 15900,
        month: "2026-12", from: "2026-12-01", to: "2027-01-01", through: "2026-12-31",
        unattributedRevenueCents: 0, depositsExcludedCents: 0, depositRefundsExcludedCents: 0,
        revenueComplete: true, expensesComplete: true, expenses: [], sources: [], vehicles: [],
        unmatched: [], notes: [], coverage: "complete",
      } as never,
      fixed: null,
    });
    const overview = withLedgerTolls(base, 2500);
    const expenses = withLedgerTolls(base, 2500);
    expect(overview.profitCents).toBe(expenses.profitCents);
    expect(overview.expensesCents).toBe(expenses.expensesCents);
    expect(overview.profitCents).toBe((base.profitCents ?? 0) - 2500);
    const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    // Overview cards come from the one statement, fed the same toll figure the Expenses cards add.
    expect(panel).toContain("buildEarningsStatement({ view: earningsView, tollsCents: sharedTolls, outlook: outlookRead.data, scope: earningsScope })");
    expect(panel).toContain("withLedgerTolls(scoped, sharedTolls)");
    expect(panel).toContain("tollsCents={sharedTolls}");
    expect(panel).toContain("downloadCsv(earningsView, sharedTolls)");
  });

  test("the Owner P&L statement uses the same toll adjustment as the tiles", () => {
    const current = {
      revenueCents: 20000, refundsCents: 0, expenseCents: 4000, feesCents: 500, netCents: 14000,
      month: "2026-12", from: "2026-12-01", to: "2027-01-01", through: "2026-12-06",
      unattributedRevenueCents: 0, depositsExcludedCents: 0, depositRefundsExcludedCents: 0,
      revenueComplete: true, expensesComplete: true, refundsComplete: true, feesComplete: true,
      expenses: [], sources: [], vehicles: [], unmatched: [], notes: [], coverage: "complete" as const,
    };
    const line = { totalCents: 2500, reserveCents: 1000, commercialCents: 800, renterCents: 400, gpsCents: 300, spareCents: 0 };
    const priorLine = { ...line, reserveCents: 0, totalCents: 1500 };
    const tiles = withLedgerTolls(ownerKpis({ current, fixed: { current: line } } as never), 250);
    const rows = statementRows({
      current,
      previous: { ...current, revenueCents: 10000, netCents: 5000 },
      change: { revenueCents: 10000, refundsCents: 0, expenseCents: 0, netCents: 9000 },
      companyFeesCents: 500,
      priorCompanyFeesCents: 200,
      fixed: { since: "2026-11-01", current: line, previous: priorLine },
      tollsCents: 250,
    });
    expect(rows.find((row) => row.id === "tolls")).toMatchObject({ label: "Tolls & Tickets", current: 250 });
    expect(rows.find((row) => row.id === "expenses")?.current).toBe(4000);
    expect(rows.find((row) => row.id === "net")?.current).toBe(tiles.profitCents);
    expect(rows.find((row) => row.id === "net")?.current).toBe(13750);
    expect(rows.find((row) => row.id === "net_after_reserve")?.current).toBe(netAfterReserve(tiles.profitCents, tiles.reserveCents));
    expect(rows.find((row) => row.id === "net_after_reserve")?.current).toBe(12750);
    expect(netWithLedgerTolls(14000, null)).toBe(14000);
    expect(netWithLedgerTolls(14000, 0)).toBe(14000);
    const untouched = statementRows({
      current, previous: null, change: null, companyFeesCents: 500, priorCompanyFeesCents: null,
      fixed: { since: "2026-11-01", current: line, previous: null },
    });
    expect(untouched.find((row) => row.id === "net")?.current).toBe(14000);
    expect(untouched.find((row) => row.id === "tolls")).toBeUndefined();
  });
});

// Consistency check: calendar header vs day cells (reconciled by Week Totals) and calendar late fees vs the ledger.
// Run: bun test scripts/calendar-consistency-checks.test.ts
import { describe, expect, test } from "bun:test";
import { earningsConsistency, type ConsistencyInput } from "../src/lib/earnings-consistency";

const base: ConsistencyInput = {
  revenueCents: 1127455, passThroughCents: 17508, paymentsCollectedCents: 1144963, stripeGrossCents: 2000000, manualPaymentsCents: 0,
  overviewRevenueCents: 1127455, overviewExpensesCents: 366159, overviewNetCents: 761296,
  carTotalRevenueCents: 1127455, carTotalExpensesCents: 366159, carTotalNetCents: 761296,
  expensesPageRevenueCents: 1127455, expensesPageExpensesCents: 366159, expensesPageNetCents: 761296,
  calendarProjectedCents: 1236912, calendarCollectedCents: 1144963, calendarRemainingCents: 91949, calendarCashCents: 1144963,
  overviewUpcomingCents: 0, paymentsUpcomingCents: 0, upcomingComparable: false,
};

describe("calendar consistency checks", () => {
  test("December after the fix: Week Totals reconcile Collected, late fees match, no mismatch", () => {
    expect(earningsConsistency({ ...base, calendarWeekTotalsCollectedCents: 1144963, calendarDaysRemainingCents: 91949, calendarLateFeeUnpaidCents: 10000, ledgerLateFeeUnpaidCents: 10000 })).toEqual([]);
  });
  test("December before the fix: the calendar missed Damon's $100 late fee, flagged", () => {
    const out = earningsConsistency({ ...base, calendarProjectedCents: 1226912, calendarRemainingCents: 81949, calendarWeekTotalsCollectedCents: 1144963, calendarDaysRemainingCents: 81949, calendarLateFeeUnpaidCents: 0, ledgerLateFeeUnpaidCents: 10000 });
    expect(out.map((m) => m.check)).toEqual(["Late Fees"]);
  });
  test("January: day pills $450 vs header Collected $150 is reconciled by the Week Totals, no mismatch", () => {
    expect(earningsConsistency({ ...base, revenueCents: 15000, passThroughCents: 0, overviewRevenueCents: 15000, carTotalRevenueCents: 15000, expensesPageRevenueCents: 15000, calendarCollectedCents: 15000, calendarCashCents: 15000, paymentsCollectedCents: 15000, calendarWeekTotalsCollectedCents: 15000, calendarDaysRemainingCents: 1394757, calendarRemainingCents: 1394757, calendarProjectedCents: 1409757 })).toEqual([]);
  });
  test("Week Totals that do not add up to header Collected are flagged", () => {
    const out = earningsConsistency({ ...base, calendarWeekTotalsCollectedCents: 1104963 });
    expect(out.map((m) => m.detail)).toEqual(["Calendar Week Totals do not add up to the header Collected."]);
  });
  test("day amounts still due that do not add up to Remaining are flagged", () => {
    const out = earningsConsistency({ ...base, calendarDaysRemainingCents: 81949 });
    expect(out.map((m) => m.check)).toEqual(["Calendar"]);
  });
});

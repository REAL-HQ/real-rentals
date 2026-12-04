import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildOwnerTaxSummary, monthsBackFor, ownerTaxSummaryCsv, ownerTaxYears } from "../src/lib/owner-tax-summary";

const months = [
  { month: "2026-03", grossRent: 1400, partnerShare: 700, expenses: 200, partnerExpenseShare: 100, net: 600, feeAmount: 700 },
  { month: "2026-11", grossRent: 1050, partnerShare: 525, expenses: 0, partnerExpenseShare: 0, net: 525, feeAmount: 525 },
  { month: "2025-12", grossRent: 999, partnerShare: 500, expenses: 0, partnerExpenseShare: 0, net: 500, feeAmount: 499 },
];
const payouts = [
  { status: "paid", paidAt: "2026-04-05T15:00:00Z", net: 600 },
  { status: "paid", paidAt: "2026-01-01T03:00:00Z", net: 500 }, // Dec 31, 2025 in Eastern Time
  { status: "pending", paidAt: null, net: 525 },
];

describe("Owner Tax Summary (plan upgrade 11)", () => {
  const s = buildOwnerTaxSummary({ year: 2026, months, payouts, feePct: 50 });
  test("years and months back", () => {
    expect(ownerTaxYears("2026-12-04")).toEqual([2026, 2025, 2024]);
    expect(monthsBackFor(2026, "2026-12-04")).toBe(12);
    expect(monthsBackFor(2025, "2026-12-04")).toBe(24);
  });
  test("twelve months, only this year's rent, same line math as the Earnings tab", () => {
    expect(s.lines).toHaveLength(12);
    expect(s.lines[2]).toMatchObject({ label: "Mar", revenue: 1400, fee: 700, earnings: 700, expenses: 100, net: 600 });
    expect(s.total).toEqual({ revenue: 2450, fee: 1225, earnings: 1225, expenses: 100, net: 1125 });
  });
  test("paid out counts payouts paid in the year on the Eastern calendar", () => {
    expect(s.paidOut).toBe(600);
    expect(s.payoutCount).toBe(1);
  });
  test("a year with nothing is empty, never example data", () => {
    const empty = buildOwnerTaxSummary({ year: 2024, months, payouts, feePct: 50 });
    expect(empty.hasData).toBe(false);
    expect(empty.total.revenue).toBe(0);
  });
  test("CSV has the title, the note, 12 months, a total and Paid Out", () => {
    const csv = ownerTaxSummaryCsv(s, "Fee (50%)");
    expect(csv.split("\n")[0]).toBe("Tax Summary 2026");
    expect(csv).toContain("Month,Revenue,Fee (50%),Earnings,Your Expenses,Net");
    expect(csv).toContain("Mar 2026,1400.00,700.00,700.00,100.00,600.00");
    expect(csv).toContain("Total,2450.00,1225.00,1225.00,100.00,1125.00");
    expect(csv).toContain("Paid Out,600.00");
    expect(csv).toMatch(/not tax advice/);
  });
  test("copy rules: Owner wording, no Partner, no em dash; server is read only and scoped", () => {
    const ui = readFileSync(new URL("../src/components/partner/OwnerTaxSummary.tsx", import.meta.url), "utf8");
    const lib = readFileSync(new URL("../src/lib/owner-tax-summary.ts", import.meta.url), "utf8");
    const fn = readFileSync(new URL("../src/lib/owner-tax-summary.functions.ts", import.meta.url), "utf8");
    for (const src of [ui, lib]) { expect(src).not.toContain("—"); expect(src).not.toMatch(/\bPartners?\b/); }
    expect(ui).toContain("AppSelect");
    expect(fn).toContain("partnerScope");
    expect(fn).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});

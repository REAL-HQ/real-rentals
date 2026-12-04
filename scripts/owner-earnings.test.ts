/**
 * Owner portal Earnings (plan step 5, Dolmar t985u and t984u, Dec 4 2026).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { OWNER_LEGEND, nextPayoutTimeline, ownerEarningsYear, OWNER_EARNINGS_MONTHS } from "../src/lib/owner-earnings";

const M = (month: string, gross: number, share: number, expShare = 0) => ({ month, grossRent: gross, partnerShare: share, expenses: expShare * 2, partnerExpenseShare: expShare, net: share - expShare, feeAmount: gross - share });

describe("ownerEarningsYear", () => {
  const y = ownerEarningsYear({
    year: 2026,
    months: [M("2026-12", 900, 450), M("2026-11", 2000, 1000, 75.5), M("2025-12", 500, 250)],
    payouts: [
      { status: "paid", net: 924.5, paidAt: "2026-12-02", periodEnd: "2026-11-30" },
      { status: "pending", net: 450, paidAt: null, periodEnd: "2026-12-31" },
      { status: "paid", net: 250, paidAt: "2026-01-03", periodEnd: "2025-12-31" },
    ],
  });
  test("headline is rent share after fee for the year only", () => {
    expect(y.earnedCents).toBe(145000);
    expect(y.feeCents).toBe(145000);
    expect(y.expensesCents).toBe(7550);
    expect(y.months[10]!.shareCents).toBe(100000);
    expect(y.months[11]!.label).toBe("Dec");
  });
  test("Paid Out counts paid payouts sent this year", () => {
    expect(y.paidCents).toBe(92450 + 25000);
  });
  test("no data is zeros, never example figures", () => {
    const e = ownerEarningsYear({ year: 2026, months: [], payouts: [] });
    expect(e.earnedCents + e.paidCents + e.expensesCents).toBe(0);
  });
});

describe("nextPayoutTimeline", () => {
  test("newest open payout, Pending first", () => {
    const n = nextPayoutTimeline([
      { status: "paid", net: 10, periodStart: "2026-10-01", periodEnd: "2026-10-31" },
      { status: "pending", net: 924.5, periodStart: "2026-11-01", periodEnd: "2026-11-30" },
    ])!;
    expect(n.amountText).toBe("$924.50");
    expect(n.periodText).toBe("Nov 1, 2026 to Nov 30, 2026");
    expect(n.steps.map((s) => [s.label, s.done, s.current])).toEqual([["Pending", false, true], ["Sent", false, false], ["Paid", false, false]]);
  });
  test("a sent transfer is on Sent", () => {
    const n = nextPayoutTimeline([{ status: "in_transit", net: 5, periodStart: "2026-11-01", periodEnd: "2026-11-30" }])!;
    expect(n.steps[1]!.current).toBe(true);
    expect(n.steps[0]!.done).toBe(true);
  });
  test("nothing open is the empty state", () => {
    expect(nextPayoutTimeline([])).toBeNull();
    expect(nextPayoutTimeline(null)).toBeNull();
  });
});

describe("copy and wiring", () => {
  test("legend keeps Paid Out, never Partner", () => {
    expect(OWNER_LEGEND.map((l) => l.label)).toEqual(["Rent Share", "Fee", "Expenses", "Paid Out"]);
    expect(JSON.stringify(OWNER_LEGEND)).not.toMatch(/Partner|deposit|\u2014/);
    expect(OWNER_EARNINGS_MONTHS).toBe(24);
  });
  test("overview card says Earnings To Date and Payments merged into Earnings", () => {
    const overview = readFileSync(new URL("../src/components/partner/PartnerOverview.tsx", import.meta.url), "utf8");
    expect(overview).toContain('label="Earnings To Date"');
    const page = readFileSync(new URL("../src/routes/partner.tsx", import.meta.url), "utf8");
    expect(page).toContain("<OwnerEarningsHeader");
    expect(page).toContain('if (t === "payouts") t = "earnings";');
    expect(page).toContain('data-testid="partner-earnings-payouts"');
    const header = readFileSync(new URL("../src/components/partner/OwnerEarningsHeader.tsx", import.meta.url), "utf8");
    expect(header).not.toMatch(/<select|fixture|Example/);
    expect(header).toContain("vinLast6");
    expect(header).toContain("No Payout Pending");
  });
  test("server adds per-vehicle months read-only", () => {
    const srv = readFileSync(new URL("../src/lib/partner-portal.server.ts", import.meta.url), "utf8");
    expect(srv).toContain("vehicleMonths: Object.fromEntries(");
  });
});

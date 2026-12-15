/**
 * Money sync across admin pages (Dolmar, Dec 14 2026: "check the math on every page to make sure
 * ALL math is synced and adding up and the same").
 *
 * Past due is ONE total: Overview Collections, Payments > Overdue Now and Payments Outstanding.
 * Earnings leaves closed and repo rental balances out of its projections (Dolmar t1058u, Dec 10
 * 2026), so it shows them as their own "Repo Balance" line. This test holds:
 *   Earnings overdue (active) + Earnings Repo Balance (closed) = Payments > Overdue Now = Overview.
 * The records are shaped like the live ones on Dec 14 2026: three active rentals past due
 * ($500 + $550 + $50) and a repo rental with $600 still owed on the same car as a current renter.
 * Since Dec 15 2026 a payment due today is not overdue until the ET day ends (Dolmar: "it's still
 * due today. The day isn't over yet"), so Regina's $50 failed on Dec 14 is Due Today, not past due.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { buildLedgerSnapshot, bookingBalance, ledgerPaymentFromRow, ledgerRentalFromRow } from "../src/lib/rental-ledger";
import { metricsScope, scopedClosedOverdueCents, scopedOutlook } from "../src/lib/earnings-metrics";
import { earningsInRange } from "../src/lib/earnings-range";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EarningsHubView } from "../src/components/admin/accounting/EarningsHubHeader";

const KpiRowForTest = ({ overdueCents, collectionsCents }: { overdueCents: number; collectionsCents: number }) => createElement(EarningsHubView, {
  hub: null, loading: false, problem: null, incomplete: false, year: 2026, month: 12, day: TODAY,
  onBar: () => {}, outlook: null, outlookFailed: false, onHistory: () => {}, onPayments: () => {},
  kpis: null, kpisLoading: false, period: { upcomingCents: 700000, overdueCents, known: true }, collectionsCents,
} as never);
const TODAY = "2026-12-14";
const rental = (id: string, vehicle: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: "d-" + id, application_id: null, vehicle_id: vehicle,
  start_date: "2026-10-15", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-18",
  autopay_active: true, stripe_subscription_id: null, autopay_next_charge_on: null, balance_due_cents: 0, ...extra,
});
const pay = (id: string, rentalId: string, extra: Record<string, unknown>) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: "d-" + rentalId, vehicle_id: null, type: "rent", reason: "rent", notes: null, status: "paid",
  amount: 350, balance_due: 0, late_fees: 0, net_collected: 350, refunded_amount: 0, due_date: "2026-12-04", paid_date: "2026-12-04",
  stripe_paid_at: null, created_at: "2026-12-04T12:00:00Z", stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});

const rentals = [
  rental("schrita", "car-ec78yx", { next_payment_due: "2026-12-09" }),
  rental("damon", "car-czo6da", { next_payment_due: "2026-12-10" }),
  rental("regina", "car-sivz88", { next_payment_due: "2026-12-14" }),
  rental("adam", "car-czo7da", { next_payment_due: "2026-12-21" }),
  rental("heather", "car-czo7da", { status: "closed", driver_id: "d-heather", end_date: "2026-11-19", balance_due_cents: 60000, next_payment_due: "2026-11-17" }),
];
const payments = [
  pay("s-paid", "schrita", { due_date: "2026-12-02", paid_date: "2026-12-03" }),
  pay("s-od", "schrita", { status: "overdue", balance_due: 500, late_fees: 150, net_collected: null, due_date: "2026-12-09", paid_date: null }),
  pay("d-od", "damon", { status: "overdue", balance_due: 550, late_fees: 200, net_collected: null, due_date: "2026-12-10", paid_date: null }),
  pay("r-failed", "regina", { status: "failed", amount: 50, balance_due: 50, net_collected: null, due_date: "2026-12-14", paid_date: null }),
  pay("a-paid", "adam", { due_date: "2026-12-07", paid_date: "2026-12-07", amount: 300, net_collected: 300 }),
  pay("h-od", "heather", { status: "overdue", balance_due: 450, late_fees: 100, net_collected: null, due_date: "2026-11-17", paid_date: null }),
  pay("h-key", "heather", { status: "unpaid", type: "fee", reason: "Replacement key", amount: 150, balance_due: 150, net_collected: null, due_date: "2026-11-19", paid_date: null }),
  // Revenue rows for the Overview 7-day card vs Earnings December.
  pay("fee-ticket", "regina", { type: "fee", reason: "school_zone_ticket", amount: 125, net_collected: 125, due_date: "2026-12-08", paid_date: "2026-12-08" }),
  pay("j-paid", "adam", { due_date: "2026-12-14", paid_date: "2026-12-14" }),
];

const outlook = buildEarningsOutlook({ today: TODAY, rentalRows: rentals, payments });
const snapshot = buildLedgerSnapshot({ today: TODAY, rentals: rentals.map(ledgerRentalFromRow), payments });
const scope = (extra: Partial<{ year: number | null; month: number | null; vehicleId: string; driverId: string; source: string; category: string }> = {}) =>
  metricsScope({ year: 2026, month: 12, today: TODAY, vehicleId: "", driverId: "", source: "", category: "", ...extra } as never);

describe("past due is one total across pages", () => {
  test("Payments > Overdue Now (and Overview Collections) is active + closed", () => {
    expect(Math.round(snapshot.overdue.total * 100)).toBe(165000);
    expect(outlook.overdueCents).toBe(Math.round(snapshot.overdue.total * 100));
    expect(outlook.closedOverdueCents).toBe(60000);
  });

  test("Earnings overdue + Earnings Repo Balance = the past-due total, for the month, the year and All Years", () => {
    for (const s of [scope(), scope({ month: null }), scope({ year: null })]) {
      const active = scopedOutlook(outlook, s)!.overdueCents;
      const closed = scopedClosedOverdueCents(outlook, s);
      expect(active).toBe(105000);
      expect(closed).toBe(60000);
      expect(active + closed).toBe(Math.round(snapshot.overdue.total * 100));
    }
  });

  test("Projected Net stays active-only (Dolmar t1058u): the closed balance never enters Earnings overdue", () => {
    const czo7da = scopedOutlook(outlook, scope({ vehicleId: "car-czo7da" }))!;
    expect(czo7da.overdueCents).toBe(0);
    expect(scopedClosedOverdueCents(outlook, scope({ vehicleId: "car-czo7da" }))).toBe(60000);
  });

  test("a Source or Category filter turns both off together", () => {
    const s = scope({ source: "stripe" });
    expect(scopedOutlook(outlook, s)!.overdueCents).toBe(0);
    expect(scopedClosedOverdueCents(outlook, s)).toBe(0);
  });

  test("Bookings balances add up to the same past-due total", () => {
    const total = rentals.reduce((sum, r) => sum + bookingBalance({ today: TODAY, rental: ledgerRentalFromRow(r), payments: payments.filter((p) => p.rentalId === r.id) }), 0);
    // Bookings balances are what is owed, so they still hold Regina's $50 due today.
    expect(Math.round(total * 100)).toBe(170000);
    expect(Math.round(total * 100)).toBe(Math.round(snapshot.overdue.total * 100) + 5000);
  });

  test("the next ET day Regina's $50 is overdue and every page agrees again", () => {
    const next = buildLedgerSnapshot({ today: "2026-12-15", rentals: rentals.map(ledgerRentalFromRow), payments });
    const o = buildEarningsOutlook({ today: "2026-12-15", rentalRows: rentals, payments });
    expect(Math.round(next.overdue.total * 100)).toBe(170000);
    expect(o.overdueCents).toBe(170000);
  });
});

describe("Overview Revenue (Last 7 Days) reconciles to Earnings By Day", () => {
  test("Dec 1-7 plus Dec 8-14 equals December", () => {
    const rows = payments as unknown as Parameters<typeof earningsInRange>[0];
    const week = earningsInRange(rows, "2026-12-08", "2026-12-14").totalCents;
    const before = earningsInRange(rows, "2026-12-01", "2026-12-07").totalCents;
    const month = earningsInRange(rows, "2026-12-01", "2026-12-31").totalCents;
    expect(week + before).toBe(month);
  });
});

describe("labels", () => {
  test("the Overview Collections badge counts renters, like the line under it", () => {
    const src = readFileSync(new URL("../src/components/admin/OverviewPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain("badge={overdueAmt > 0 ? (overdueRenters || overdueCount) : undefined}");
    expect(src).not.toContain("badge={overdueAmt > 0 ? overdueCount : undefined}");
  });

  test("Earnings still computes the Repo Balance but no longer shows it on the Upcoming Revenue card (Dolmar, Dec 15 2026)", () => {
    // Still accounted for: the closed/repo balance is computed and still adds up to the past-due total.
    expect(scopedClosedOverdueCents(outlook, scope())).toBe(60000);
    expect(scopedOutlook(outlook, scope())!.overdueCents + scopedClosedOverdueCents(outlook, scope())).toBe(Math.round(snapshot.overdue.total * 100));
    const panel = readFileSync(new URL("../src/components/admin/accounting/AccountingPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("scopedClosedOverdueCents(outlookRead.data, earningsScope)");
    const html = renderToStaticMarkup(createElement(KpiRowForTest, { overdueCents: 50000, collectionsCents: 60000 }));
    expect(html).not.toContain('data-testid="earnings-hub-repo-balance"');
    expect(html).not.toContain("Repo Balance");
    expect(html).toContain("$500.00 overdue");
    // The detail slot under the cards is one line again, not the two-line Repo Balance slot.
    expect(html).not.toContain("h-8");
    const header = readFileSync(new URL("../src/components/admin/accounting/EarningsHubHeader.tsx", import.meta.url), "utf8");
    const help = /REPO_BALANCE_LINE_HELP = "([^"]+)"/.exec(header)![1]!;
    expect(help).not.toMatch(/\$|\u2014/);
    expect(help.replace(/\.$/, "")).not.toContain(". ");
  });

  test("with no repo balance the card looks the same", () => {
    const html = renderToStaticMarkup(createElement(KpiRowForTest, { overdueCents: 110000, collectionsCents: 0 }));
    expect(html).not.toContain("earnings-hub-repo-balance");
    expect(html).toContain("$1,100.00 overdue");
  });
});

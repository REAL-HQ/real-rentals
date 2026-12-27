// Payments KPI pass-through sub-lines: "Incl. $X.XX Tolls & Tickets" with a ? explanation on Collected, Upcoming and Overdue.
// Payments cards show the full amount the renter pays; the sub-line names the toll, citation and
// ticket principal inside that amount, which Earnings > Overview leaves out (only our fee counts).
// Run: bun test scripts/payments-kpi-passthrough.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";
import { passThroughByPayment, tollLinkFromRow } from "../src/lib/pass-through";
import { PaymentsCashflowCard, TOLLS_TICKETS_HELP, passThroughLine } from "../src/components/admin/PaymentsCashflowCard";

const TODAY = "2026-12-27";
const RID = "rental-active";
const rental = { id: RID, status: "active", start_date: "2026-11-01", end_date: null, weekly_rate: 350, next_payment_due: "2026-12-31" };

function row(o: Record<string, unknown> & { id: string }) {
  return {
    rental_id: RID, driver_id: "driver", reason: null, notes: null, balance_due: 0, late_fees: 0,
    refunded_amount: 0, stripe_invoice_id: null, stripe_payment_intent_id: null,
    created_at: "2026-12-01T12:00:00Z", paid_date: null, ...o,
  };
}

const rentOnly = [
  row({ id: "rent-paid", type: "rent", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-10", paid_date: "2026-12-10" }),
  row({ id: "rent-up", type: "rent", status: "pending", amount: 350, balance_due: 350, net_collected: 0, due_date: "2026-12-31" }),
];

// One paid ticket ($125 = $100 ticket + $25 fee), one paid toll ($32.62 = $30.12 + $2.50 fee),
// one upcoming toll ($62.85, $33.15 pass-through), one upcoming ticket ($125, $100 pass-through),
// one overdue toll ($403.02 = $368.02 + $35 fee), plus rent.
const withBills = [
  ...rentOnly,
  row({ id: "ticket-paid", type: "fee", status: "paid", amount: 125, net_collected: 125, due_date: "2026-12-08", paid_date: "2026-12-08", reason: "school_zone_ticket" }),
  row({ id: "toll-paid", type: "toll", status: "paid", amount: 32.62, net_collected: 32.62, due_date: "2026-12-16", paid_date: "2026-12-16", notes: "Toll: $30.12 tolls + $2.50 fee = $32.62." }),
  row({ id: "toll-up", type: "toll", status: "pending", amount: 62.85, balance_due: 62.85, net_collected: 0, due_date: "2026-12-30", notes: "Toll: $31.90 tolls + $1.25 share of the FDOT invoice charge = $33.15 pass-through, plus $29.70 toll usage fee." }),
  row({ id: "ticket-up", type: "ticket", status: "pending", amount: 125, balance_due: 125, net_collected: 0, due_date: "2026-12-29", notes: "$100 ticket + $25 admin fee = $125" }),
  row({ id: "toll-od", type: "toll", status: "overdue", amount: 403.02, balance_due: 403.02, net_collected: 0, due_date: "2026-12-23", notes: "Toll: $368.02 tolls + $35.00 processing fee." }),
];

const links = [
  { payment_id: "ticket-paid", charge_type: "citation", amount: 100, admin_fee: 25, status: "paid" },
  { payment_id: "toll-paid", charge_type: "toll", amount: 30.12, admin_fee: 2.5, status: "paid" },
  { payment_id: "toll-up", charge_type: "toll", amount: 33.15, admin_fee: 29.7, status: "pending" },
  { payment_id: "ticket-up", charge_type: "citation", amount: 100, admin_fee: 25, status: "pending" },
  { payment_id: "toll-od", charge_type: "toll", amount: 368.02, admin_fee: 35, status: "overdue" },
].map((l) => tollLinkFromRow(l as Record<string, unknown>));

const round = (v: number) => Math.round(v * 100) / 100;

describe("passThroughLine", () => {
  test("hidden when there is no pass-through", () => {
    expect(passThroughLine(0)).toBeNull();
    expect(passThroughLine(0.004)).toBeNull();
    expect(passThroughLine(null)).toBeNull();
    expect(passThroughLine(undefined)).toBeNull();
  });

  test("shows the cents amount, with commas for larger amounts", () => {
    expect(passThroughLine(175.08)).toBe("Incl. $175.08 Tolls & Tickets");
    expect(passThroughLine(1250)).toBe("Incl. $1,250.00 Tolls & Tickets");
    expect(passThroughLine(1234567.5)).toBe("Incl. $1,234,567.50 Tolls & Tickets");
  });
});

describe("buildPaymentsCashflowSummary pass-through", () => {
  test("rent only: every bucket has zero pass-through", () => {
    const s = buildPaymentsCashflowSummary({ today: TODAY, payments: rentOnly, rentals: [rental] } as never);
    expect(s.collected).toBe(350);
    expect(s.upcoming).toBe(350);
    expect(s.overdue).toBe(0);
    expect(s.collectedPassThrough).toBe(0);
    expect(s.upcomingPassThrough).toBe(0);
    expect(s.overduePassThrough).toBe(0);
    for (const full of [s.collected, s.upcoming, s.overdue]) expect(full).toBeGreaterThanOrEqual(0);
  });

  test("toll + ticket: each bucket's pass-through is the principal, and full minus pass-through is the profit part", () => {
    const pt = passThroughByPayment(links, withBills as { id?: string | null; notes?: unknown }[]);
    const s = buildPaymentsCashflowSummary({ today: TODAY, payments: withBills, rentals: [rental], passThrough: pt } as never);

    // Collected: $350 rent + $125 ticket + $32.62 toll. Principal: $100 + $30.12.
    expect(s.collected).toBe(507.62);
    expect(s.collectedPassThrough).toBe(130.12);
    expect(round(s.collected - s.collectedPassThrough)).toBe(377.5); // $350 + $25 + $2.50

    // Upcoming: $350 rent + $62.85 toll + $125 ticket. Principal: $33.15 + $100.
    expect(s.upcoming).toBe(537.85);
    expect(s.upcomingPassThrough).toBe(133.15);
    expect(round(s.upcoming - s.upcomingPassThrough)).toBe(404.7); // $350 + $29.70 + $25

    // Overdue: $403.02 toll. Principal: $368.02.
    expect(s.overdue).toBe(403.02);
    expect(s.overduePassThrough).toBe(368.02);
    expect(round(s.overdue - s.overduePassThrough)).toBe(35);

    for (const [full, pass] of [[s.collected, s.collectedPassThrough], [s.upcoming, s.upcomingPassThrough], [s.overdue, s.overduePassThrough]]) {
      expect(pass).toBeGreaterThan(0);
      expect(pass).toBeLessThanOrEqual(full);
    }
  });
});

describe("PaymentsCashflowCard sub-lines", () => {
  const summary = (over: Partial<ReturnType<typeof buildPaymentsCashflowSummary>> = {}) => ({
    ...buildPaymentsCashflowSummary({ today: TODAY, payments: rentOnly, rentals: [rental] } as never),
    ...over,
  });

  test("renders Incl. $X Tolls & Tickets under Collected, Upcoming and Overdue, never on Recovery", () => {
    const html = renderToStaticMarkup(
      <PaymentsCashflowCard
        summary={summary({ collected: 8929.63, collectedPassThrough: 175.08, upcoming: 2189.07, upcomingPassThrough: 99.62, overdue: 453.02, overduePassThrough: 368.02, recovery: 2100, recoveryRenters: 2 })}
        recoveryHint="2 Renters · 2 Notices Sent"
      />,
    );
    expect(html).toContain("Incl. $175.08 Tolls &amp; Tickets");
    expect(html).toContain("Incl. $99.62 Tolls &amp; Tickets");
    expect(html).toContain("Incl. $368.02 Tolls &amp; Tickets");
    expect(html).toContain('data-testid="payments-kpi-collected-passthrough"');
    expect(html).toContain('data-testid="payments-kpi-upcoming-passthrough"');
    expect(html).toContain('data-testid="payments-kpi-overdue-passthrough"');
    expect(html).not.toContain('data-testid="payments-kpi-recovery-passthrough"');
    expect(html).toContain("2 Renters · 2 Notices Sent");
  });

  test("no sub-line when a bucket has no pass-through", () => {
    const html = renderToStaticMarkup(<PaymentsCashflowCard summary={summary()} />);
    expect(html).not.toContain("Pass-Through");
    expect(html).not.toContain("Tolls &amp; Tickets");
    expect(html).not.toContain('aria-label="What Is Tolls &amp; Tickets"');
  });

  test("each sub-line has the shared ? help trigger, and the old Pass-Through wording is gone", () => {
    const html = renderToStaticMarkup(
      <PaymentsCashflowCard
        summary={summary({ collected: 8929.63, collectedPassThrough: 175.08, upcoming: 2189.07, upcomingPassThrough: 99.62, overdue: 453.02, overduePassThrough: 368.02, recovery: 2100, recoveryRenters: 2 })}
        recoveryHint="2 Renters · 2 Notices Sent"
      />,
    );
    expect(html).not.toContain("Pass-Through");
    for (const key of ["collected", "upcoming", "overdue"]) {
      expect(html).toContain(`data-testid="payments-kpi-${key}-tolls-tickets-help"`);
      // The ? sits inside the same footer line as the sub-line text.
      const start = html.indexOf(`data-testid="payments-kpi-${key}-passthrough"`);
      const help = html.indexOf(`data-testid="payments-kpi-${key}-tolls-tickets-help"`);
      expect(start).toBeGreaterThan(-1);
      expect(help).toBeGreaterThan(start);
    }
    expect(html).not.toContain('data-testid="payments-kpi-recovery-tolls-tickets-help"');
    expect(html.split('aria-label="What Is Tolls &amp; Tickets"').length - 1).toBe(3);
    expect(html).toContain("flex items-center gap-1 whitespace-nowrap");
  });

  test("the ? explanation is one short plain sentence with no em dash", () => {
    expect(TOLLS_TICKETS_HELP).toBe("Toll and ticket charges reimbursed to the agency; only your admin fees count toward Earnings revenue.");
    expect(TOLLS_TICKETS_HELP).not.toMatch(/[—–]/);
    expect(TOLLS_TICKETS_HELP.split(/[.!?]\s/).length).toBe(1);
  });
});

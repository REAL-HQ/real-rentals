import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { earningsInRange, rangeBucketLine, stripeCheck, STRIPE_CHECK_BADGE } from "../src/lib/earnings-range";
import { collectedInRange, ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { buildEarningsHub, formatEarnings } from "../src/lib/earnings-hub";
import { passThroughByPayment } from "../src/lib/pass-through";

const rows = [
  { status: "paid", type: "rent", paid_date: "2026-11-03", net_collected: 350, amount: 350, stripe_invoice_id: "in_1" },
  { status: "paid", type: "reservation", paid_date: "2026-11-04", net_collected: 50, amount: 50, stripe_payment_intent_id: "pi_1" },
  { id: "p-toll", status: "paid", type: "toll", paid_date: "2026-11-20", net_collected: 135.23, amount: 135.23, stripe_payment_intent_id: "pi_2" },
  { status: "refunded", type: "rent", paid_date: "2026-11-21", net_collected: 100, amount: 350, refunded_amount: 250, stripe_invoice_id: "in_2" },
  { status: "paid", type: "rent", paid_date: "2026-11-22", net_collected: 300, amount: 300 }, // Zelle, no Stripe id
  { status: "paid", type: "deposit", paid_date: "2026-11-23", net_collected: 500, amount: 500, stripe_payment_intent_id: "pi_3" },
  { status: "pending", type: "rent", paid_date: null, amount: 350 },
  { status: "paid", type: "rent", paid_date: "2026-12-01", net_collected: 350, amount: 350, stripe_invoice_id: "in_3" },
];

describe("One Number (plan step 4)", () => {
  // The $135.23 toll payment is a $110.23 toll plus our $25 fee: only the $25 is revenue (Dolmar t1155u, Dec 15 2026).
  const links = passThroughByPayment([{ id: "t1", paymentId: "p-toll", vehicleId: null, chargeType: "toll", amount: "110.23", adminFee: "25" }], rows as never);
  const nov = earningsInRange(rows, "2026-11-01", "2026-11-30", links);
  test("cash collected is the old card math; revenue leaves out the toll principal, deposits out", () => {
    const cash = collectedInRange(rows.map((r) => ledgerPaymentFromRow(r as never)), "2026-11-01", "2026-11-30").total;
    expect(cash).toBe(935.23);
    expect(nov.passThroughCents).toBe(11023);
    expect(nov.totalCents / 100).toBe(cash - 110.23);
    expect(nov.totalCents).toBe(82500);
    // No fee known (no toll record, no fee note): the whole toll payment is pass-through and adds $0.
    expect(earningsInRange(rows, "2026-11-01", "2026-11-30").totalCents).toBe(80000);
  });
  test("buckets match the Earnings hub buckets for the same rows", () => {
    expect(nov.buckets).toEqual({ rent: 75000, reservation: 5000, reimbursements: 2500, other: 0 });
    const hub = buildEarningsHub({ year: 2026, lines: [
      { date: "2026-11-03", amountCents: 35000, category: "rent", status: "counted", vehicleId: null },
      { date: "2026-11-04", amountCents: 5000, category: "reservation", status: "counted", vehicleId: null },
      { date: "2026-11-20", amountCents: 2500, category: "toll", status: "counted", vehicleId: null },
      { date: "2026-11-21", amountCents: 10000, category: "rent", status: "counted", vehicleId: null },
      { date: "2026-11-22", amountCents: 30000, category: "rent", status: "counted", vehicleId: null },
    ] });
    expect(hub.months[10]!.buckets).toEqual(nov.buckets);
    expect(hub.months[10]!.totalCents).toBe(nov.totalCents);
  });
  test("Stripe-linked part excludes off-Stripe money", () => {
    expect(nov.stripeLinkedCents).toBe(63523);
  });
  test("bucket line in hub order and labels", () => {
    expect(rangeBucketLine(nov.buckets, (c) => formatEarnings(c))).toBe("Rent $750 · Reservations $50 · Incidentals $25");
  });
  test("Stripe checks the figure and never replaces it", () => {
    const rep = (gross: number, refunds: number, extra: Partial<{ collectionsComplete: boolean; currency: string }> = {}) => ({ collectionsComplete: extra.collectionsComplete ?? true, totals: [{ currency: extra.currency ?? "usd", gross, refunds }] });
    expect(stripeCheck(63523, rep(88523, 25000))).toEqual({ status: "match", stripeCents: 63523 });
    expect(stripeCheck(63523, rep(90000, 25000))).toEqual({ status: "differs", stripeCents: 65000, diffCents: -1477 });
    expect(stripeCheck(63523, rep(1, 0, { collectionsComplete: false })).status).toBe("unverified");
    expect(stripeCheck(63523, rep(1, 0, { currency: "eur" })).status).toBe("unverified");
    expect(stripeCheck(null, rep(1, 0)).status).toBe("unverified");
    expect(Object.values(STRIPE_CHECK_BADGE).every((l) => l.split(" ").length <= 2)).toBe(true);
  });
  test("Overview card uses the shared range math and drops the Stripe-net swap and the dead sum", () => {
    const src = readFileSync(new URL("../src/components/admin/OverviewPanel.tsx", import.meta.url), "utf8");
    expect(src).toContain("earningsInRange((cur.data ?? []) as never, range.from, range.to, passThrough)");
    expect(src).toContain("revenueCardDisplay({ consolidated: null,");
    expect(src).not.toContain("consolidatedRevenue(");
    expect(src).not.toContain("const sumAmt");
    expect(readFileSync(new URL("../src/lib/earnings-range.ts", import.meta.url), "utf8")).not.toContain("—");
  });
});

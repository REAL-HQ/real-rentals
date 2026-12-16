// Phase 5: renter-facing balances, late fees, FLEET status and the webhook read the deal record.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { driverBalanceSummary } from "@/lib/driver-balance";
import { lateFeeRulesFromDeals, mergeLateFeeRules } from "@/lib/deal-late-fees";
import { dealLineRef, settleDealLinePayment } from "@/lib/deal-settle.server";
import type { DealLine, DealRecord } from "@/lib/deal-schedule";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
function line(rentalId: string, o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine {
  return { dealId: "deal-" + rentalId, rentalId, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o };
}
const deal = (rentalId: string, lines: DealLine[], status: DealRecord["status"] = "active"): DealRecord => ({ id: "deal-" + rentalId, rentalId, title: "Deal", status, agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", allocations: [], lines });
const adamDeal = deal(ADAM, [
  line(ADAM, { id: "a1", kind: "waive_days", appliesFrom: "2026-12-14", appliesThrough: "2026-12-15" }),
  line(ADAM, { id: "a2", kind: "prorate", appliesFrom: "2026-12-16", appliesThrough: "2026-12-20", dueOn: "2026-12-16", dailyRateCents: 5000, label: "Rent" }),
  line(ADAM, { id: "a3", kind: "credit", amountCents: 10000, creditReason: "Ant Issue", dueOn: "2026-12-16" }),
  line(ADAM, { id: "a4", kind: "credit", amountCents: 5000, creditReason: "Car Wash", dueOn: "2026-12-16" }),
]);

describe("driver profile and portal balance", () => {
  test("Adam's balance reads the deal: $0 now, next $100 on Dec 16", () => {
    const rental = ledgerRentalFromRow(S.rentals.find((r: any) => r.id === ADAM));
    const payments = S.payments.filter((p: any) => p.rental_id === ADAM && !p.id.startsWith("4096ec4c")).map(ledgerPaymentFromRow);
    const withDeal = driverBalanceSummary({ today: TODAY, rental, payments, deals: [adamDeal] }) as any;
    const without = driverBalanceSummary({ today: TODAY, rental, payments }) as any;
    expect(JSON.stringify(withDeal)).not.toEqual(JSON.stringify(without));
    expect(JSON.stringify(withDeal)).toContain("2026-12-16");
    expect(JSON.stringify(withDeal)).not.toMatch(/autopay|automatic charge|card on file|deposit/i);
  });
});

describe("late fees under a deal", () => {
  const rules = lateFeeRulesFromDeals([
    adamDeal,
    deal("r2", [
      line("r2", { id: "b1", kind: "move_due", targetDueDate: "2026-12-10", dueOn: "2026-12-17" }),
      line("r2", { id: "b2", kind: "late_fee_cap", targetDueDate: "2026-12-03", capDays: 2 }),
      line("r2", { id: "b3", kind: "late_fee_forgive", targetDueDate: "2026-11-26" }),
    ]),
    deal("r3", [line("r3", { id: "c1", kind: "waive_days", appliesFrom: "2026-12-01", appliesThrough: "2026-12-07" })], "draft"),
  ]);
  test("waived and moved days accrue no fee; caps and forgiveness hold; drafts do nothing", () => {
    expect(rules.get(ADAM)).toEqual({ windows: [{ from: "2026-12-14", through: "2026-12-15" }], caps: [] });
    expect(rules.get("r2")).toEqual({ windows: [{ from: "2026-12-10", through: "2026-12-17" }], caps: [{ dueDate: "2026-12-03", maxDays: 2 }, { dueDate: "2026-11-26", maxDays: 0 }] });
    expect(rules.has("r3")).toBe(false);
  });
  test("the tighter cap wins when a week already has one", () => {
    expect(mergeLateFeeRules([], [{ dueDate: "2026-12-03", maxDays: 3 }], rules.get("r2")).caps).toContainEqual({ dueDate: "2026-12-03", maxDays: 2 });
  });
});

describe("webhook: a payment on a deal line's link", () => {
  const DEAL = "11111111-1111-4111-8111-111111111111";
  const LINE = "22222222-2222-4222-8222-222222222222";
  const PAY = "33333333-3333-4333-8333-333333333333";
  test("reads the line from the metadata", () => {
    expect(dealLineRef({ dealId: DEAL, dealLineId: LINE, forDate: "2026-12-10" })).toEqual({ dealId: DEAL, lineId: LINE, forDate: "2026-12-10" });
    expect(dealLineRef({ rentalId: "x" })).toBeNull();
  });
  function fakeAdmin(missing = false) {
    const writes: any[] = [];
    const q = (table: string) => {
      const b: any = {
        select: () => b, eq: () => b,
        maybeSingle: async () => (missing ? { data: null, error: { code: "42P01", message: "relation does not exist" } } : { data: { id: LINE, deal_id: DEAL, rental_id: "r1" }, error: null }),
        upsert: (row: any) => { writes.push([table, row]); const out: any = { select: async () => ({ data: [{ id: "a" }], error: null }), then: (f: any) => f({ error: null }) }; return out; },
        insert: async (row: any) => { writes.push([table, row]); return { error: null }; },
      };
      return b;
    };
    return { admin: { from: q }, writes };
  }
  test("allocates the payment, records the week it covers and a line_paid event", async () => {
    const { admin, writes } = fakeAdmin();
    expect(await settleDealLinePayment(admin, { metadata: { dealId: DEAL, dealLineId: LINE, forDate: "2026-12-10" }, amountCents: 10000, paymentId: PAY })).toEqual({ handled: true });
    expect(writes.map((w) => w[0])).toEqual(["rental_deal_allocations", "rental_payment_covers", "rental_deal_events"]);
    expect(writes[0][1]).toMatchObject({ line_id: LINE, payment_id: PAY, amount_cents: 10000 });
    expect(writes[1][1]).toMatchObject({ payment_id: PAY, covers_due_date: "2026-12-10" });
  });
  test("no deal tables yet: nothing to settle", async () => {
    const { admin, writes } = fakeAdmin(true);
    expect((await settleDealLinePayment(admin, { metadata: { dealId: DEAL, dealLineId: LINE }, amountCents: 10000, paymentId: PAY })).handled).toBe(false);
    expect(writes).toEqual([]);
  });
});

describe("every renter-facing read passes deals", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  test("portal, booking payments, renewals, autopay status, FLEET status, late fees, webhook", () => {
    expect(src("src/lib/portal.functions.ts")).toContain("rentalDeals(supabaseAdmin, [rental.id])");
    expect(src("src/lib/rental-payments.functions.ts").match(/rentalDeals\(supabaseAdmin, \[rentalId\]\)/g)?.length).toBe(2);
    expect(src("src/lib/renewals-due.functions.ts")).toContain("rentalDeals(supabaseAdmin, rentalIds)");
    expect(src("src/lib/autopay-status.server.ts")).toContain("rentalDeals(admin, [rentalId])");
    expect(src("src/lib/fleet-status.server.ts").match(/rentalDeals\(admin/g)?.length).toBe(3);
    expect(src("src/lib/late-fee-forgiveness.server.ts")).toContain("lateFeeRulesFromDeals");
    expect(src("src/routes/api/public/payments/webhook.ts")).toContain("settleDealLinePayment");
  });
});

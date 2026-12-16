// Phase 4: Overview and Earnings projections (Projected Net, By Vehicle, By Renter) and P&L receivables read the deal record.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { buildEarningsOutlook } from "@/lib/earnings-outlook";
import { checkDealConsistency } from "@/lib/deal-consistency";
import { readDailyPlans } from "@/lib/rent-standing";
import type { DealLine, DealRecord } from "@/lib/deal-schedule";

const S: any = snap;
const TODAY = "2026-12-15";
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
function line(rentalId: string, o: Partial<DealLine> & { id: string; kind: DealLine["kind"] }): DealLine {
  return { dealId: "deal-" + rentalId, rentalId, chargeKind: null, appliesFrom: null, appliesThrough: null, dueOn: null, targetDueDate: null, targetPaymentId: null, appliesToLineId: null, amountCents: null, dailyRateCents: null, days: null, capDays: null, newWeeklyRateCents: null, passThroughCents: null, ourFeeCents: null, creditReason: null, label: null, sort: 0, ...o };
}
const adamDeal: DealRecord = { id: "deal-" + ADAM, rentalId: ADAM, title: "Deal", status: "active", agreedOn: "2026-12-14", effectiveFrom: null, effectiveThrough: null, approvedBy: "Dolmar", approvalRef: null, createdByActor: "admin", source: "admin_ui", reason: null, renterNote: null, stripeSync: "not_needed", allocations: [], lines: [
  line(ADAM, { id: "a1", kind: "waive_days", appliesFrom: "2026-12-14", appliesThrough: "2026-12-15" }),
  line(ADAM, { id: "a2", kind: "prorate", appliesFrom: "2026-12-16", appliesThrough: "2026-12-20", dueOn: "2026-12-16", dailyRateCents: 5000, label: "Rent" }),
  line(ADAM, { id: "a3", kind: "credit", amountCents: 10000, creditReason: "Ant Issue", dueOn: "2026-12-16" }),
  line(ADAM, { id: "a4", kind: "credit", amountCents: 5000, creditReason: "Car Wash", dueOn: "2026-12-16" }),
] };
const rows = S.payments.filter((p: any) => !p.id.startsWith("4096ec4c"));
const payments = rows.map(ledgerPaymentFromRow);
const plans = readDailyPlans(S.plans);
const outlook = (deals?: DealRecord[] | null, rentPauses?: any) =>
  buildEarningsOutlook({ today: TODAY, rentalRows: S.rentals, payments, dailyPlans: plans, deals, rentPauses });
const adamUpcoming = (o: ReturnType<typeof outlook>) => {
  const v = S.rentals.find((r: any) => r.id === ADAM).vehicle_id;
  return o.entries.filter((e) => e.vehicleId === v && e.month === "2026-12").reduce((t, e) => t + e.upcomingCents, 0);
};

describe("Earnings projections read the deal", () => {
  test("no deal on record: the outlook is unchanged", () => {
    expect(outlook([])).toEqual(outlook(undefined));
    expect(outlook(null)).toEqual(outlook(undefined));
  });
  test("Adam's December upcoming is $100 Dec 16 plus $350 Dec 21 and Dec 28", () => {
    expect(adamUpcoming(outlook([adamDeal]))).toBe(80000);
  });
  test("other rentals do not move", () => {
    const a = outlook([adamDeal]);
    const b = outlook(undefined);
    const v = S.rentals.find((r: any) => r.id === ADAM).vehicle_id;
    expect(a.entries.filter((e) => e.vehicleId !== v)).toEqual(b.entries.filter((e) => e.vehicleId !== v));
    expect(a.overdueCents).toBe(b.overdueCents);
  });
  test("a deal decides over a Stripe pause; a pause with no deal is flagged", () => {
    const pauses = new Map([[ADAM, { through: "2026-12-20", behavior: "void" }]]);
    expect(adamUpcoming(outlook([adamDeal], pauses))).toBe(80000);
    expect(outlook([adamDeal], pauses).pausedNoDeal).toEqual([]);
    expect(outlook([], pauses).pausedNoDeal).toEqual([ADAM]);
    const res = checkDealConsistency({ today: TODAY, rentals: S.rentals.map(ledgerRentalFromRow), payments, dailyPlans: plans, deals: [], pausedRentalIds: [ADAM] });
    expect(res.notes.filter((n) => n.label === "Stripe Pause")).toEqual([{ rentalId: ADAM, label: "Stripe Pause", detail: "Paused in Stripe with no deal on record, so rent still counts." }]);
  });
  test("the loaders pass deals", () => {
    expect(readFileSync("src/lib/earnings-outlook.functions.ts", "utf8")).toContain("tollCharges, deals");
    expect(readFileSync("src/lib/owner-pnl-range.ts", "utf8")).toContain("deals: directory.deals");
    expect(readFileSync("src/lib/owner-pnl.server.ts", "utf8")).toContain("loadActiveDeals");
  });
});

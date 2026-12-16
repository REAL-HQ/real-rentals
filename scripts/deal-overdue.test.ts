// Deal-aware overdue across every view (Dec 16, 2026), on a capture of the live data taken at 9:54 AM ET that day
// (scripts/fixtures/overdue-live-2026-12-16.json, read only, deals active). Schrita's "Moved Due Date" deal moves her
// Dec 9 row to Dec 16 with the unbilled Dec 16 week and $150 fees ($850), plus a $32.62 toll due Dec 16.
import { describe, expect, test } from "bun:test";
import cap from "./fixtures/overdue-live-2026-12-16.json";
import { replay } from "./overdue-replay";
import { rowsWithDealDue } from "@/lib/deal-due-rows";
import { dealsFromRows, movedDueByPayment } from "@/lib/deal-schedule";
import { isOverdueRow, isRecentFailure } from "@/lib/payments-summary";
import { coveredRentIds, ledgerPaymentFromRow } from "@/lib/rental-ledger";
import { readDailyPlans } from "@/lib/rent-standing";
import { dealDueKeys, isDealScheduledRow, rentalMethodLabels, unbilledRows } from "@/lib/unbilled-rows";
import { withoutSupersededCharges } from "@/lib/superseded-charges";

const C: any = cap;
const SCHRITA = "49f6008f-bc8f-44f7-bd9a-82ded5e7d8af";
const DAMON = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const HEATHER = "36973513-480e-4423-8129-2e37324ac455";
const MOVED_ROW = "814f5d5e-15e7-4a6d-b3a2-367434189b3c";
const DAMON_TOLL = "7eed28d9";
const deals = dealsFromRows(C.dealRows, C.dealLines, C.dealAllocs);
const moved = movedDueByPayment(deals);
const ledgerOf = (r: any, id: string) => r.snap.rentals.find((x: any) => x.rentalId === id);

/** The Payments Overdue tab count, as PaymentsPanel computes it (rows plus unbilled overdue rent). */
function overdueTabCount(today: string, r: any): number {
  const rows = withoutSupersededCharges(C.payments as any[]);
  const covered = coveredRentIds(rows.map(ledgerPaymentFromRow), readDailyPlans(C.plans));
  return rows.filter((p: any) => isOverdueRow(p, covered, today, moved)).length + unbilledRows(r.snap.rentals, new Map(), { overdueOnly: true }).length;
}

describe("Dec 16 (due today): Schrita is Due Today, not overdue", () => {
  const r: any = replay(C, "2026-12-16");
  test("her ledger: $882.62 due Dec 16, $0 overdue", () => {
    const l = ledgerOf(r, SCHRITA);
    expect(l.overdueNow).toBe(0);
    expect(l.owedNow).toBe(882.62);
    expect(l.nextDue).toEqual({ date: "2026-12-16", amount: 882.62 });
  });
  test("Overdue Now and Collections: $605.73 = Damon's $5.73 toll + Heather's $600 repo balance, 2 renters, 3 rows", () => {
    expect(r.summary.overdue).toMatchObject({ total: 605.73, renters: 2, rows: 3, oldestDaysLate: 29 });
    expect(r.snap.overdue).toMatchObject({ total: 605.73, renters: 2, rows: 3 });
  });
  test("Payments Overdue tab count matches the card, and her moved row is not on it", () => {
    expect(overdueTabCount("2026-12-16", r)).toBe(r.summary.overdue.rows);
    const row = C.payments.find((p: any) => p.id === MOVED_ROW);
    expect(isOverdueRow(row, new Set(), "2026-12-16", moved)).toBe(false);
  });
  test("Earnings: her $850 is in Upcoming on Dec 16, her toll adds $0, Damon's agency-fee toll adds $0 to Overdue", () => {
    const o = r.outlook;
    expect(o.upcomingCents).toBe(720000);
    const drv = C.rentals.find((x: any) => x.id === SCHRITA).driver_id;
    const dec16 = o.entries.filter((e: any) => e.driverId === drv && e.day === "2026-12-16");
    expect(dec16.reduce((s: number, e: any) => s + e.upcomingCents, 0)).toBe(85000);
    // All overdue left is Heather's closed-rental balance; the dealt rental's toll is pass-through.
    expect(o.overdueCents).toBe(60000);
    expect(o.closedOverdueCents).toBe(60000);
    const damonDrv = C.rentals.find((x: any) => x.id === DAMON).driver_id;
    expect(o.entries.filter((e: any) => e.driverId === damonDrv).reduce((s: number, e: any) => s + e.overdueCents, 0)).toBe(0);
  });
});

describe("Dec 17 (Dec 16 ended unpaid): her $850 deal and $32.62 toll are overdue", () => {
  const r: any = replay(C, "2026-12-17");
  test("the unbilled Dec 16 week is kept: $882.62 overdue, due Dec 16", () => {
    const l = ledgerOf(r, SCHRITA);
    expect(l.overdueNow).toBe(882.62);
    const rent = l.charges.filter((c: any) => c.kind === "rent");
    expect(rent.map((c: any) => [c.amount, c.dueDate, c.overdue])).toEqual([[350, "2026-12-16", true], [350, "2026-12-16", true]]);
    expect(l.charges.find((c: any) => c.label === "Late Fee")?.amount).toBe(150);
  });
  test("Payments and Collections carry her $882.62", () => {
    expect(r.summary.overdue.total).toBe(r.snap.overdue.total);
    expect(r.summary.overdue.total).toBeGreaterThanOrEqual(605.73 + 882.62);
    const row = C.payments.find((p: any) => p.id === MOVED_ROW);
    expect(isOverdueRow(row, new Set(), "2026-12-17", moved)).toBe(true);
  });
  test("Earnings counts her $850 (toll at $0) as overdue, not upcoming", () => {
    const drv = C.rentals.find((x: any) => x.id === SCHRITA).driver_id;
    const mine = r.outlook.entries.filter((e: any) => e.driverId === drv);
    expect(mine.reduce((s: number, e: any) => s + e.overdueCents, 0)).toBe(85000);
    expect(mine.filter((e: any) => e.day === "2026-12-16").reduce((s: number, e: any) => s + e.upcomingCents, 0)).toBe(0);
  });
});

describe("rowsWithDealDue", () => {
  const rows = C.payments.filter((p: any) => [SCHRITA, DAMON, HEATHER].includes(p.rental_id) && ["overdue", "unpaid", "failed"].includes(p.status));
  test("a deal-moved row reads the deal date and loses its legacy tags; other rows are unchanged", () => {
    const out = rowsWithDealDue(rows, deals);
    const m = out.find((p: any) => p.id === MOVED_ROW)!;
    expect(m.due_date).toBe("2026-12-16");
    const h = out.filter((p: any) => p.rental_id === HEATHER);
    expect(h.map((p: any) => p.due_date).sort()).toEqual(rows.filter((p: any) => p.rental_id === HEATHER).map((p: any) => p.due_date).sort());
    expect(out.find((p: any) => String(p.id).startsWith(DAMON_TOLL))!.due_date).toBe("2026-12-06");
  });
  test("with no deals a legacy payment-deal tag still moves the date (the Overdue card's fallback)", () => {
    const m = rowsWithDealDue(rows, []).find((p: any) => p.id === MOVED_ROW)!;
    expect(m.due_date).toBe("2026-12-16");
  });
  test("a moved row stays off the overdue lists until the deal date ends", () => {
    const out = rowsWithDealDue(rows, deals);
    const past = (t: string) => out.filter((p: any) => String(p.due_date) < t).map((p: any) => p.id);
    expect(past("2026-12-16")).not.toContain(MOVED_ROW);
    expect(past("2026-12-17")).toContain(MOVED_ROW);
  });
});

describe("Failed Payments banner", () => {
  const failed = { id: MOVED_ROW, status: "failed", amount: 350, balance_due: 500, last_attempt_at: "2026-12-16T14:00:00Z" };
  test("a failed row a deal moved to today is not a failed payment before the deal date ends", () => {
    expect(isRecentFailure(failed, new Date("2026-12-16T17:00:00Z"), undefined, moved)).toBe(false);
    expect(isRecentFailure(failed, new Date("2026-12-16T17:00:00Z"))).toBe(true);
    expect(isRecentFailure(failed, new Date("2026-12-17T15:00:00Z"), undefined, moved)).toBe(true);
  });
});

describe("Payments method label", () => {
  test("an invoice-less week reads the renter's rent method (Schrita: Card), a renter with none reads nothing", () => {
    const m = rentalMethodLabels(C.payments);
    expect(m.get(SCHRITA)).toBe("Card");
    expect(rentalMethodLabels([{ rental_id: "x", type: "toll", payment_method: "card" }]).has("x")).toBe(false);
  });
});

describe("Schrita's two Dec 16 rows read alike on Payments (live row shape, Dec 16 2026)", () => {
  test("the deal's invoice-less Dec 16 week reads Card with no No Invoice note, like the moved Dec 9 row", () => {
    const r: any = replay(C, "2026-12-16");
    const rows = unbilledRows(r.snap.rentals, new Map()).filter((u) => u.rentalId === SCHRITA && u.kind === "rent");
    // The live list: one invoice-less $350 week due Dec 16 next to the moved row 814f5d5e (Card, $150 fees, $500).
    expect(rows.map((u) => [u.dueDate, u.amount])).toEqual([["2026-12-16", 350]]);
    const movedRow = (C.payments as any[]).find((p) => p.id === MOVED_ROW);
    expect(moved.get(MOVED_ROW)).toBe("2026-12-16");
    expect(String(movedRow.payment_method)).toBe("card");
    const keys = dealDueKeys(deals);
    expect(isDealScheduledRow(rows[0], keys)).toBe(true);
    expect(rentalMethodLabels(C.payments).get(SCHRITA)).toBe("Card");
  });

  test("an invoice-less week no deal collects keeps its No Invoice note", () => {
    const keys = dealDueKeys(deals);
    expect(isDealScheduledRow({ rentalId: SCHRITA, kind: "rent", dueDate: "2026-12-23" }, keys)).toBe(false);
    expect(isDealScheduledRow({ rentalId: DAMON, kind: "rent", dueDate: "2026-12-16" }, keys)).toBe(false);
    expect(isDealScheduledRow({ rentalId: SCHRITA, kind: "fee", dueDate: "2026-12-16" }, keys)).toBe(false);
    expect(dealDueKeys(null).size).toBe(0);
  });
});

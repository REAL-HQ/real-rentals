// Adam Waez, CZO7DA, Dec 15 2026: weekly rent skipped for Mon Dec 14 and Tue Dec 15, then $100 Wed Dec 16
// ($250 prorated Dec 16-20, less a $100 ant credit and a $50 car wash credit), then $350 from Dec 21.
// Synthetic ids; the voided credit rows are history. The $100 row carries [skip-week 2026-12-14].
// Run: bun test scripts/adam-deal.test.ts
import { describe, expect, test } from "bun:test";
import { buildRangeCalendar } from "../src/lib/week-calendar";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger, expectedInRange } from "../src/lib/rental-ledger";
import { parseSkippedWeeks, skippedRentWeeks } from "../src/lib/payment-deal";

const RID = "rental-adam";
const rentalRow = { id: RID, driver_id: "d-adam", vehicle_id: "v-1", status: "active", start_date: "2026-12-07", end_date: null, weekly_rate: "350", next_payment_due: "2026-12-21", autopay_active: false, stripe_subscription_id: "sub_x", autopay_next_charge_on: null, balance_due_cents: 0 };
const base = { rental_id: RID, driver_id: "d-adam", type: "rent", reason: "rent", late_fees: "0.00", refunded_amount: "0", stripe_invoice_id: null, stripe_payment_intent_id: null };
const rows = (tag: boolean) => [
  { ...base, id: "res", type: "reservation", reason: "reservation_fee", amount: "50.00", balance_due: "0.00", net_collected: "50.00", due_date: "2026-12-06", paid_date: "2026-12-06", status: "paid", notes: "credited_week1", created_at: "2026-12-06T21:48:00Z" },
  { ...base, id: "wk1", amount: "300.00", balance_due: "0.00", net_collected: "300.00", due_date: "2026-12-07", paid_date: "2026-12-07", status: "paid", notes: "week 1", created_at: "2026-12-07T15:34:00Z", stripe_paid_at: "2026-12-07T15:30:55Z", stripe_invoice_id: "in_1" },
  { ...base, id: "ant", amount: "100.00", balance_due: "0.00", net_collected: "0", due_date: "2026-12-16", paid_date: "2026-12-15", status: "void", payment_method: "credit", notes: "credit_ant VOIDED", created_at: "2026-12-15T20:59:00Z" },
  { ...base, id: "wash", amount: "50.00", balance_due: "0.00", net_collected: "0", due_date: "2026-12-16", paid_date: "2026-12-15", status: "void", payment_method: "credit", notes: "credit_carwash VOIDED", created_at: "2026-12-15T20:59:00Z" },
  { ...base, id: "wed", amount: "100.00", balance_due: "100.00", net_collected: "0", due_date: "2026-12-16", paid_date: null, status: "unpaid", notes: (tag ? "[skip-week 2026-12-14] " : "") + "Prorated rent Dec 16-20 less credits", created_at: "2026-12-15T20:59:00Z" },
];
const rental = ledgerRentalFromRow(rentalRow as any);
const pays = (tag: boolean) => rows(tag).map((r) => ledgerPaymentFromRow(r as any));
const charge = { id: "c1", rentalId: RID, amountCents: 10000, chargeOn: "2026-12-16", status: "scheduled", reason: "rent", forDate: "2026-12-16", paymentId: null, stripePaymentIntentId: null };
const week = (today: string, tag = true) => buildRangeCalendar({ today, from: "2026-12-13", through: "2026-12-19", rentals: [rental], payments: pays(tag) });
const day = (cal: ReturnType<typeof week>, d: string) => cal.days.find((x) => x.date === d)!;

describe("skip-week tag", () => {
  test("parses and ignores void rows", () => {
    expect(parseSkippedWeeks("a [skip-week 2026-12-14] b [skip-week 2026-12-21]")).toEqual(["2026-12-14", "2026-12-21"]);
    expect(skippedRentWeeks([{ notes: "[skip-week 2026-12-14]", status: "unpaid" }, { notes: "[skip-week 2026-12-28]", status: "void" }])).toEqual(["2026-12-14"]);
    expect(skippedRentWeeks([{ notes: "[skip-week 2026-12-14]", status: "paid" }])).toEqual(["2026-12-14"]);
  });
});

describe("Adam's deal on the week calendar", () => {
  test("without the tag the schedule invents a paid Dec 14 week and hides the Dec 16 row (the bug)", () => {
    const cal = week("2026-12-15", false);
    expect(day(cal, "2026-12-14").scheduled.map((s) => [s.amount, s.status])).toEqual([[350, "paid"]]);
    expect(day(cal, "2026-12-16").scheduled).toEqual([]);
  });
  test("Mon and Tue show nothing, Wed shows $100 Due, never autopay", () => {
    const cal = week("2026-12-15");
    expect(day(cal, "2026-12-14").scheduled).toEqual([]);
    expect(day(cal, "2026-12-15").scheduled).toEqual([]);
    const wed = day(cal, "2026-12-16");
    expect(wed.scheduled.map((s) => [s.label, s.amount, s.status, s.autopay])).toEqual([["Rent", 100, "due", false]]);
    expect(wed.projected).toBe(100);
    expect(wed.remaining).toBe(100);
    expect(cal.totals.projected).toBe(100);
    expect(cal.totals.collected).toBe(0);
    expect(cal.totals.remaining).toBe(100);
  });
  test("voided credit rows are never scheduled or collected", () => {
    const cal = week("2026-12-15");
    expect(cal.days.flatMap((d) => d.received)).toEqual([]);
    expect(cal.days.flatMap((d) => d.scheduled).some((s) => s.paymentId === "ant" || s.paymentId === "wash")).toBe(false);
  });
  test("Dec 21 is the normal $350 week", () => {
    const cal = buildRangeCalendar({ today: "2026-12-15", from: "2026-12-20", through: "2026-12-26", rentals: [rental], payments: pays(true) });
    expect(day(cal, "2026-12-21").scheduled.map((s) => [s.amount, s.status])).toEqual([[350, "due"]]);
  });
  test("Wed stays Due on the day, turns Overdue only the day after", () => {
    expect(day(week("2026-12-16"), "2026-12-16").scheduled[0]!.status).toBe("due");
    expect(day(week("2026-12-17"), "2026-12-16").scheduled[0]!.status).toBe("overdue");
  });
  test("Collected This Week expected equals the calendar", () => {
    const e = expectedInRange({ rental, payments: pays(true), from: "2026-12-13", through: "2026-12-19" });
    expect(e.total).toBe(week("2026-12-15").totals.projected);
  });
});

describe("Adam's deal in the ledger and Overview", () => {
  test("Bookings: owes nothing until Wed, next payment is Wed $100, then it is owed", () => {
    const mon = rentalLedger({ today: "2026-12-15", rental, payments: pays(true) });
    expect(mon.owedNow).toBe(0);
    expect(mon.upcoming).toEqual({ date: "2026-12-16", amount: 100 });
    expect(mon.nextDue).toEqual({ date: "2026-12-16", amount: 100 });
    const wed = rentalLedger({ today: "2026-12-16", rental, payments: pays(true) });
    expect(wed.owedNow).toBe(100);
    expect(wed.overdueNow).toBe(0);
    expect(wed.upcoming).toEqual({ date: "2026-12-21", amount: 350 });
  });
  test("Upcoming counts the $100 once, on Tue and on Wed", () => {
    for (const today of ["2026-12-15", "2026-12-16"]) {
      const o = buildEarningsOutlook({ today, rentalRows: [rentalRow], payments: pays(true), scheduledCharges: [charge] });
      expect(o.upcomingCents).toBe(80000); // $100 + $350 Dec 21 + $350 Dec 28
      expect(o.overdueCents).toBe(0);
    }
  });
  test("a paid deal row keeps Dec 14 skipped", () => {
    const paid = pays(true).map((p) => (p.id === "wed" ? { ...p, status: "paid", balanceDue: 0, paidDate: "2026-12-16", netCollected: 100 } : p));
    const cal = buildRangeCalendar({ today: "2026-12-17", from: "2026-12-13", through: "2026-12-19", rentals: [rental], payments: paid });
    expect(day(cal, "2026-12-14").scheduled).toEqual([]);
    expect(day(cal, "2026-12-16").scheduled.map((s) => [s.amount, s.status])).toEqual([[100, "paid"]]);
    expect(cal.totals.collected).toBe(100);
    expect(cal.totals.remaining).toBe(0);
  });
});

describe("Adam on Bookings (live Dec 15: Due column read Dec 21 $350)", () => {
  test("the Due column date is the $100 row on Dec 16, then Dec 21 once it is paid", () => {
    const open = rentalLedger({ today: "2026-12-15", rental, payments: pays(true) });
    expect(open.nextRentDue).toBe("2026-12-16");
    expect(open.upcoming).toEqual({ date: "2026-12-16", amount: 100 });
    expect(open.owedNow).toBe(0);
    const paid = pays(true).map((p) => (p.id === "wed" ? { ...p, status: "paid", paidDate: "2026-12-16", netCollected: 100, balanceDue: 0 } : p));
    expect(rentalLedger({ today: "2026-12-17", rental, payments: paid as any }).nextRentDue).toBe("2026-12-21");
  });
});

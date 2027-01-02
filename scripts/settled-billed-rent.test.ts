// Lisette (ED40NC), Dec 18 2026. A $50 tow credit and a $27.95 Lyft credit were
// billed onto the weekly rent invoice ($272.05 of a $350 rate), then the deal
// was marked settled. Settled deals no longer change money, so the Earnings
// Week calendar and Payments > Collected This Week expected fell back to $350
// while Bookings, Payments Due This Week and Overview still read the invoice.
// Setting the deal back to active is not the fix: Bookings would subtract the
// $77.95 a second time.
//
// Rows are the live shape (snake_case) and go through the app's mappers.
// Run: bun test scripts/settled-billed-rent.test.ts
import { describe, expect, test } from "bun:test";
import { dealsFromRows } from "../src/lib/deal-schedule";
import { snapshotWithDeals } from "../src/lib/deal-resolver";
import { revenueCentsOfCollected } from "../src/lib/pass-through";
import { buildPaymentsSummary } from "../src/lib/payments-summary";
import {
  bookingBalance,
  coveredRentIds,
  expectedInRange,
  ledgerPaymentFromRow,
  ledgerRentalFromRow,
  rentalLedger,
} from "../src/lib/rental-ledger";
import { buildWeekCalendar } from "../src/lib/week-calendar";

const TODAY = "2026-12-18";
const RENTAL_ID = "e4eeb7ca-14ac-48cc-b7cd-f8531144165a";
const DEAL_ID = "b411f2f9-29ab-4f90-a779-729dddbc864a";
const RENT_ROW = "c49355ed-b49e-4524-a253-3b9b8b9ecf75";

const rentalRow = {
  id: RENTAL_ID,
  status: "active",
  start_date: "2026-11-27",
  end_date: null,
  next_payment_due: "2026-12-18",
  weekly_rate: "350.00",
  autopay_active: true,
  stripe_subscription_id: "sub_lisette",
  balance_due_cents: 0,
};

function pay(partial: Record<string, unknown>): Record<string, unknown> {
  return {
    rental_id: RENTAL_ID,
    driver_id: "drv-lisette",
    type: "rent",
    reason: "rent",
    notes: null,
    status: "paid",
    amount: "350.00",
    balance_due: "0.00",
    late_fees: "0.00",
    net_collected: "350.00",
    refunded_amount: "0",
    due_date: "2026-12-04",
    paid_date: "2026-12-04",
    stripe_invoice_id: null,
    stripe_payment_intent_id: null,
    ...partial,
  };
}

const paymentRows = [
  pay({
    id: "68f63e8b-26ce-4b1f-8ed5-e8fd23437814",
    type: "reservation",
    reason: "reservation_fee",
    notes: `reservation_fee:fee credited_week1:${RENTAL_ID}`,
    amount: "50.00",
    net_collected: "50.00",
    due_date: "2026-11-26",
    paid_date: "2026-11-26",
  }),
  pay({
    id: "aa0851f4-c85b-4757-9103-e598ae164d6c",
    amount: "300.00",
    net_collected: "300.00",
    due_date: "2026-11-27",
    paid_date: "2026-11-27",
    reason: "Week 1 rent balance due at pickup (applied $50 reservation fee)",
  }),
  pay({
    id: "31b05281-afec-4ef5-bb83-f1ee76676ee3",
    due_date: "2026-12-04",
    paid_date: "2026-12-04",
    stripe_invoice_id: "in_dec4",
  }),
  pay({
    id: "5d339b9e-8c2e-43d9-a6c0-598fdb985e15",
    status: "void",
    amount: "350.00",
    balance_due: "0.00",
    net_collected: "0",
    due_date: "2026-12-11",
    paid_date: null,
    stripe_invoice_id: "in_void_dec11",
  }),
  pay({
    id: "d41da6e7-3dd1-4e92-a19a-49031fec973c",
    due_date: "2026-12-11",
    paid_date: "2026-12-09",
    reason: "rent week of Dec 11 (paid early)",
  }),
  pay({
    id: RENT_ROW,
    status: "failed",
    amount: "272.05",
    balance_due: "272.05",
    net_collected: "0",
    due_date: "2026-12-18",
    paid_date: null,
    stripe_invoice_id: "in_dec18",
    failure_reason: "Weekly rent charge failed",
  }),
];

const dealRows = (status: "settled" | "active") => [
  {
    id: DEAL_ID,
    rental_id: RENTAL_ID,
    title: "Credit",
    status,
    agreed_on: "2026-12-15",
    effective_from: "2026-12-18",
    effective_through: "2026-12-24",
    approved_by: "Dolmar",
    reason: "$50 tow courtesy credit and $27.95 Lyft reimbursement off the Dec 18 rent.",
    created_by_actor: "vibe",
    source: "vibe_api",
    stripe_sync: "not_needed",
  },
];

const lineRows = [
  { id: "d7bb1a52-3f80-4623-8d0c-bbad7ce2ea78", deal_id: DEAL_ID, rental_id: RENTAL_ID, kind: "credit", amount_cents: 5000, credit_reason: "Tow", due_on: "2026-12-18", sort: 0 },
  { id: "bcade151-455b-4f28-a482-71135ce8fb38", deal_id: DEAL_ID, rental_id: RENTAL_ID, kind: "credit", amount_cents: 2795, credit_reason: "Lyft", due_on: "2026-12-18", sort: 1 },
];

function mapped(status: "settled" | "active" = "settled") {
  const rental = ledgerRentalFromRow(rentalRow);
  const payments = paymentRows.map((row) => ledgerPaymentFromRow(row));
  const deals = dealsFromRows(dealRows(status), lineRows, []);
  return { rental, payments, deals };
}

function views(status: "settled" | "active" = "settled") {
  const { rental, payments, deals } = mapped(status);
  const ledger = rentalLedger({ today: TODAY, rental, payments, deals });
  const snapshot = snapshotWithDeals({ today: TODAY, rentals: [rental], payments, deals });
  const summary = buildPaymentsSummary({
    payments: paymentRows as never,
    coveredIds: coveredRentIds(payments),
    rentals: [rentalRow] as never,
    now: new Date("2026-12-18T15:00:00Z"),
    deals,
  });
  const cal = buildWeekCalendar({ today: TODAY, day: TODAY, rentals: [rental], payments, deals });
  const dec18 = cal.days.find((d) => d.date === "2026-12-18")!;
  return { rental, payments, deals, ledger, snapshot, summary, cal, dec18 };
}

describe("Lisette Dec 18: settled credit already on the invoice", () => {
  test("Bookings, Due This Week and Overview stay $272.05 due today, not overdue", () => {
    const { rental, payments, deals, ledger, snapshot, summary } = views();
    expect(bookingBalance({ today: TODAY, rental, payments, deals })).toBe(272.05);
    expect(ledger.owedNow).toBe(272.05);
    expect(ledger.rentStatus).toBe("due_today");
    expect(ledger.overdueNow).toBe(0);
    expect(snapshot.dueThisWeek.total).toBe(272.05);
    expect(summary.dueThisWeek.total).toBe(272.05);
  });

  test("Earnings Week calendar and Payments expected use the $272.05 invoice, not the $350 rate", () => {
    const { snapshot, summary, cal, dec18 } = views();
    expect(dec18.projected).toBe(272.05);
    expect(dec18.remaining).toBe(272.05);
    expect(dec18.scheduled.find((item) => item.label === "Rent")).toMatchObject({ amount: 272.05, status: "due" });
    expect(cal.totals.projected).toBe(272.05);
    expect(cal.totals.remaining).toBe(272.05);
    expect(snapshot.thisWeek.expected.rent).toBe(272.05);
    expect(snapshot.thisWeek.expected.total).toBe(272.05);
    expect(summary.collectedThisWeek.expected).toBe(272.05);
    expect(summary.collectedThisWeek.expectedByKind.rent).toBe(272.05);
  });

  test("the same invoice, once paid, still expects $272.05", () => {
    const { rental, payments, deals } = mapped();
    const paid = payments.map((p) => p.id === RENT_ROW ? { ...p, status: "paid", paidDate: "2026-12-18", netCollected: 272.05, balanceDue: 0 } : p);
    const cal = buildWeekCalendar({ today: TODAY, day: TODAY, rentals: [rental], payments: paid, deals });
    const dec18 = cal.days.find((d) => d.date === "2026-12-18")!;
    expect(dec18.projected).toBe(272.05);
    expect(dec18.remaining).toBe(0);
    expect(dec18.scheduled.find((item) => item.label === "Rent")!.status).toBe("paid");
    expect(expectedInRange({ rental, payments: paid, from: cal.from, through: cal.through }).rent).toBe(272.05);
    // Paying the invoice settles the week. The $77.95 credit is not billed again.
    expect(bookingBalance({ today: TODAY, rental, payments: paid, deals })).toBe(0);
  });

  test("an active copy of the same credit does not subtract the $77.95 twice on the calendar", () => {
    const settled = views("settled");
    const active = views("active");
    expect(settled.dec18.projected).toBe(272.05);
    expect(active.dec18.projected).toBe(272.05);
    expect(active.snapshot.thisWeek.expected.rent).toBe(272.05);
    // Bookings reads the invoice and then the still-active credit. Reactivating
    // the deal is not the fix: Owes would become $194.10.
    expect(bookingBalance({ today: TODAY, rental: active.rental, payments: active.payments, deals: active.deals })).toBe(194.1);
  });
});

describe("weeks that must keep the weekly rate", () => {
  test("week 1 stays $350: the $300 invoice is the balance after the $50 reservation credit", () => {
    const { rental, payments, deals } = mapped();
    const cal = buildWeekCalendar({ today: TODAY, day: "2026-11-27", rentals: [rental], payments, deals });
    const week1 = cal.days.find((d) => d.date === "2026-11-27")!;
    expect(week1.projected).toBe(350);
    expect(week1.scheduled.find((item) => item.label === "Rent")!.amount).toBe(350);
    expect(expectedInRange({ rental, payments, from: cal.from, through: cal.through }).rent).toBe(350);
    // A subscription invoice for that same $300 balance still keeps the weekly rate.
    const invoiced = payments.map((p) => p.dueDate === "2026-11-27" && Number(p.amount) === 300 ? { ...p, stripeInvoiceId: "in_week1" } : p);
    expect(buildWeekCalendar({ today: TODAY, day: "2026-11-27", rentals: [rental], payments: invoiced, deals }).days.find((d) => d.date === "2026-11-27")!.projected).toBe(350);
  });

  test("the next unbilled week stays $350", () => {
    const { rental, payments, deals } = mapped();
    const cal = buildWeekCalendar({ today: TODAY, day: "2026-12-25", rentals: [rental], payments, deals });
    expect(cal.days.find((d) => d.date === "2026-12-25")!.projected).toBe(350);
    expect(expectedInRange({ rental, payments, from: cal.from, through: cal.through }).rent).toBe(350);
  });

  test("partial payments do not replace the weekly rate", () => {
    const id = "bbbbbbbb-0000-4000-8000-000000000001";
    const rental = ledgerRentalFromRow({ id, status: "active", start_date: "2026-11-01", weekly_rate: 400, next_payment_due: "2026-12-02" });
    const row = (partial: Record<string, unknown>) => ledgerPaymentFromRow({
      rental_id: id, type: "rent", status: "paid", amount: 0, balance_due: 0, net_collected: 0, late_fees: 0, due_date: "2026-12-02", paid_date: "2026-12-02", ...partial,
    });
    const two = [
      row({ id: "p200", amount: 200, net_collected: 200, paid_date: "2026-12-03" }),
      row({ id: "p150", amount: 150, net_collected: 150, paid_date: "2026-12-01" }),
    ];
    const one = [row({ id: "p200", amount: 200, net_collected: 200 })];
    for (const payments of [two, one]) {
      const cal = buildWeekCalendar({ today: "2026-12-03", day: "2026-12-03", rentals: [rental], payments });
      expect(cal.days.find((d) => d.date === "2026-12-02")!.projected).toBe(400);
      expect(expectedInRange({ rental, payments, from: "2026-11-29", through: "2026-12-05" }).rent).toBe(400);
    }
  });

  test("an active credit with no reduced invoice still lowers expected rent once", () => {
    const id = "cccccccc-0000-4000-8000-000000000002";
    const rental = ledgerRentalFromRow({ id, status: "active", start_date: "2026-11-27", weekly_rate: 350, next_payment_due: "2026-12-18", autopay_active: true });
    const deals = dealsFromRows([{
      id: "deal-active", rental_id: id, title: "Credit", status: "active", agreed_on: "2026-12-15",
      effective_from: "2026-12-18", effective_through: "2026-12-24", approved_by: "Dolmar", created_by_actor: "admin", source: "admin_ui",
    }], [
      { id: "line-tow", deal_id: "deal-active", rental_id: id, kind: "credit", amount_cents: 5000, credit_reason: "Tow", due_on: "2026-12-18", sort: 0 },
      { id: "line-lyft", deal_id: "deal-active", rental_id: id, kind: "credit", amount_cents: 2795, credit_reason: "Lyft", due_on: "2026-12-18", sort: 1 },
    ], []);
    const cal = buildWeekCalendar({ today: TODAY, day: TODAY, rentals: [rental], payments: [], deals });
    expect(cal.days.find((d) => d.date === "2026-12-18")!.projected).toBe(272.05);
    expect(snapshotWithDeals({ today: TODAY, rentals: [rental], payments: [], deals }).thisWeek.expected.rent).toBe(272.05);
  });

  test("late fees stay off the rent figure, and a toll's revenue is only our fee", () => {
    const id = "dddddddd-0000-4000-8000-000000000003";
    const rental = ledgerRentalFromRow({ id, status: "active", start_date: "2026-11-06", weekly_rate: 350, next_payment_due: "2026-12-18" });
    const payments = [
      ledgerPaymentFromRow({
        id: "rent-full", rental_id: id, type: "rent", status: "failed", amount: "350.00", balance_due: "400.00", late_fees: "50.00",
        net_collected: "0", due_date: "2026-12-18", paid_date: null, stripe_invoice_id: "in_full",
      }),
      ledgerPaymentFromRow({
        id: "toll-1", rental_id: id, type: "toll", status: "unpaid", amount: "32.62", balance_due: "32.62", net_collected: "0",
        due_date: "2026-12-18", paid_date: null, notes: "Toll: agency $30.12 + $2.50 fee",
      }),
    ];
    const expected = expectedInRange({ rental, payments, from: "2026-12-13", through: "2026-12-19" });
    expect(expected.rent).toBe(350);
    expect(expected.byKind.toll).toBe(32.62);
    // The open row's $50 late fee is expected as its own Late Fee, never folded into rent (Jan 2 2027:
    // the calendar counts rent-row late fees, as Bookings and Overview already do).
    expect(expected.byKind.fee).toBe(50);
    const cal = buildWeekCalendar({ today: TODAY, day: TODAY, rentals: [rental], payments });
    const dec18 = cal.days.find((d) => d.date === "2026-12-18")!;
    expect(dec18.scheduled.find((item) => item.label === "Rent")!.amount).toBe(350);
    expect(dec18.scheduled.find((item) => item.kind === "toll")!.amount).toBe(32.62);
    expect(revenueCentsOfCollected({ id: "toll-1", type: "toll", notes: "Toll: agency $30.12 + $2.50 fee" }, 3262, 3262, null)).toBe(250);
  });
});

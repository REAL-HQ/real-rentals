// Five renters shaped on live data read Nov 29 2026 (read-only). Names are
// initials only, no phone numbers, ids keep the live 8-character prefixes so a
// row can be traced, notes are dropped. Today is Sun Nov 29 2026 (ET).
import type { LedgerPayment, LedgerRental } from "../../src/lib/rental-ledger";
import type { DailyRentPlan } from "../../src/lib/rent-standing";

export const TODAY = "2026-11-29";

const id = (prefix: string) => `${prefix}-0000-4000-8000-000000000000`;
type Row = [id8: string, type: string, reason: string | null, status: string, amount: number, balance: number, due: string, paid: string | null, stripe: boolean, created: string];
const rows = (rental: string, list: Row[]): LedgerPayment[] =>
  list.map(([id8, type, reason, status, amount, balance, due, paid, stripe, created]) => ({
    id: id(id8),
    rentalId: rental,
    driverId: `drv-${rental.slice(0, 8)}`,
    type,
    reason,
    notes: null,
    status,
    amount,
    balanceDue: balance,
    lateFees: 0,
    netCollected: status === "paid" || status === "refunded" ? amount : 0,
    refundedAmount: 0,
    dueDate: due,
    paidDate: paid,
    createdAt: `${created}T12:00:00Z`,
    stripeInvoiceId: stripe ? `in_${id8}` : null,
    stripePaymentIntentId: null,
  }));

const rental = (id8: string, startDate: string, nextPaymentDue: string): LedgerRental => ({
  id: id(id8),
  status: "active",
  startDate,
  endDate: null,
  weeklyRate: 350,
  nextPaymentDue,
  autopayActive: true,
  stripeSubscriptionId: `sub_${id8}`,
  balanceDueCents: 0,
});

export type Renter = { key: string; name: string; rental: LedgerRental; payments: LedgerPayment[]; plan: DailyRentPlan | null };

// R: daily plan Nov 16-28 ended; weekly $350 autopay resumes Mon Nov 30; $100 balance row typed Other (cf06a26c) due Nov 29.
const R = rental("d8fbb519", "2026-10-17", "2026-11-30");
const renterR: Renter = {
  key: "R",
  name: "Renter R",
  rental: R,
  plan: { dailyRate: 50, startsOn: "2026-11-16", endsOn: "2026-11-28", note: null },
  payments: rows(R.id, [
    ["cc051696", "rent", null, "paid", 350, 0, "2026-10-17", "2026-10-17", true, "2026-11-09"],
    ["1503d8cb", "rent", null, "paid", 350, 0, "2026-10-26", "2026-10-28", true, "2026-11-09"],
    ["337ce453", "rent", null, "paid", 350, 0, "2026-11-02", "2026-11-04", true, "2026-11-09"],
    ["29c4757c", "rent", "rent", "paid", 350, 0, "2026-11-09", "2026-11-14", true, "2026-11-11"],
    ["39affb68", "rent", "rent", "void", 350, 0, "2026-11-16", null, true, "2026-11-16"],
    ["9d871c26", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-16", "2026-11-16", false, "2026-11-17"],
    ["424e4d29", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-17", "2026-11-17", false, "2026-11-18"],
    ["5be946f6", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-18", "2026-11-18", false, "2026-11-19"],
    ["fdef6c0a", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-19", "2026-11-20", false, "2026-11-20"],
    ["710d0690", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-20", "2026-11-21", false, "2026-11-21"],
    ["b13b5eed", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-21", "2026-11-22", false, "2026-11-22"],
    ["d9da2d5f", "rent", "Daily rent $50", "paid", 50, 0, "2026-11-22", "2026-11-23", false, "2026-11-23"],
    ["27b6bb9a", "rent", "rent", "paid", 0, 0, "2026-11-23", "2026-11-23", true, "2026-11-23"],
    ["c70309f0", "rent", "Daily rent $50", "paid", 100, 0, "2026-11-23", "2026-11-25", false, "2026-11-25"],
    ["8517615c", "rent", "Daily rent", "paid", 100, 0, "2026-11-28", "2026-11-28", false, "2026-11-29"],
    ["cf06a26c", "other", "Rent balance: daily rent Nov 25-28", "current", 100, 100, "2026-11-29", null, false, "2026-11-29"],
  ]),
};

// S: weekly autopay, Nov 23 week paid; subscription next charge Dec 2 (not Nov 30).
const S = rental("49f6008f", "2026-11-02", "2026-12-02");
const renterS: Renter = {
  key: "S",
  name: "Renter S",
  rental: S,
  plan: null,
  payments: rows(S.id, [
    ["a2c7f168", "rent", null, "paid", 350, 0, "2026-11-02", "2026-11-02", true, "2026-11-09"],
    ["61ea73c1", "rent", null, "paid", 350, 0, "2026-11-09", "2026-11-09", true, "2026-11-09"],
    ["258e43e6", "rent", "rent", "paid", 350, 0, "2026-11-16", "2026-11-18", true, "2026-11-18"],
    ["116c25bd", "fee", "Stripe payment", "void", 350, 0, "2026-11-18", "2026-11-18", false, "2026-11-19"],
    ["442c4973", "rent", "rent", "paid", 350, 0, "2026-11-23", "2026-11-23", true, "2026-11-23"],
  ]),
};

// D: weekly autopay, next Dec 3; Nov 26 week + 2 late days paid Nov 29 ($450); open toll f7e0d59c $135.23 due Nov 30 (payment link pending).
const D = rental("83668a8d", "2026-10-15", "2026-12-03");
const renterD: Renter = {
  key: "D",
  name: "Renter D",
  rental: D,
  plan: null,
  payments: rows(D.id, [
    ["a4f270e6", "rent", null, "paid", 350, 0, "2026-10-15", "2026-10-15", true, "2026-11-09"],
    ["58123777", "rent", null, "paid", 350, 0, "2026-10-24", "2026-10-24", true, "2026-11-09"],
    ["9ded431b", "rent", null, "paid", 350, 0, "2026-10-31", "2026-10-31", true, "2026-11-09"],
    ["3fa3f400", "rent", "rent", "void", 350, 0, "2026-11-05", null, true, "2026-11-10"],
    ["e71a2a78", "rent", "rent", "paid", 1050, 0, "2026-11-05", "2026-11-22", false, "2026-11-22"],
    ["d40bab77", "rent", "rent", "void", 350, 0, "2026-11-12", null, true, "2026-11-12"],
    ["b016e6a8", "rent", "rent", "void", 350, 0, "2026-11-12", "2026-11-22", false, "2026-11-22"],
    ["98d9c2de", "rent", "rent", "void", 350, 0, "2026-11-19", "2026-11-22", false, "2026-11-22"],
    ["eba50b2a", "rent", "rent", "void", 350, 0, "2026-11-26", "2026-11-29", true, "2026-11-26"],
    ["96e76715", "rent", "rent Nov 26 + 2 late days", "paid", 450, 0, "2026-11-26", "2026-11-29", false, "2026-11-29"],
    ["f7e0d59c", "toll", "Toll: Toll-By-Plate (Oct 17-27) + $25 Processing Fee", "current", 135.23, 135.23, "2026-11-30", null, false, "2026-11-29"],
  ]),
};

// A: started Nov 27; $50 Reservation Fee credited to week 1; $300 week 1 balance paid at pickup; next Dec 4.
const A = rental("c1a5a06e", "2026-11-27", "2026-12-04");
const renterA: Renter = {
  key: "A",
  name: "Renter A",
  rental: A,
  plan: null,
  payments: rows(A.id, [
    ["5400d3da", "reservation", "reservation_fee", "paid", 50, 0, "2026-11-25", "2026-11-25", false, "2026-11-25"],
    ["60085a30", "rent", "Week 1 rent balance due at pickup (applied $50 Reservation Fee)", "paid", 300, 0, "2026-11-27", "2026-11-27", false, "2026-11-27"],
  ]),
};

// L: same shape as A, Reservation Fee paid Nov 26.
const L = rental("e4eeb7ca", "2026-11-27", "2026-12-04");
const renterL: Renter = {
  key: "L",
  name: "Renter L",
  rental: L,
  plan: null,
  payments: rows(L.id, [
    ["68f63e8b", "reservation", "reservation_fee", "paid", 50, 0, "2026-11-26", "2026-11-26", false, "2026-11-26"],
    ["aa0851f4", "rent", "Week 1 rent balance due at pickup (applied $50 Reservation Fee)", "paid", 300, 0, "2026-11-27", "2026-11-27", false, "2026-11-27"],
  ]),
};

export const RENTERS: Renter[] = [renterR, renterS, renterD, renterA, renterL];
export const ALL_PAYMENTS: LedgerPayment[] = RENTERS.flatMap((r) => r.payments);
export const ALL_RENTALS: LedgerRental[] = RENTERS.map((r) => r.rental);
export const PLANS = new Map<string, DailyRentPlan>(RENTERS.filter((r) => r.plan).map((r) => [r.rental.id, r.plan!]));

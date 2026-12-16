/**
 * Revenue and Actual Net count only OUR fee on toll and ticket money (Dolmar t1155u, Dec 15 2026).
 * Toll: only the $2.50 fee. Ticket: only the $25 fee ($125 = $100 ticket + $25 fee). No fee: $0.
 * The toll or ticket expense we pay for the renter is not a cost once repaid, so net moves by the fee alone.
 * Every page reads the same rule: Overview card, Earnings cards, By Vehicle, By Renter, Revenue ledger, vehicle profile.
 */
import { describe, expect, test } from "bun:test";
import { buildOwnerPnlMonth, type OwnerCharge, type OwnerPnlDirectory } from "../src/lib/owner-pnl";
import { assembleLedger } from "../src/lib/accounting-expense-ledger";
import { earningsInRange } from "../src/lib/earnings-range";
import { buildVehicleLifetimePl, vehicleLifetimeRevenue } from "../src/lib/vehicle-lifetime-pl";
import { buildVehicleCardStats } from "../src/lib/vehicle-card-stats";
import { vehicleEarningsInPeriod } from "../src/lib/partner-payouts";
import { partnerMonths } from "../src/lib/partner-portal";
import { passThroughByPayment, refundRevenueCents, reimbursedExpenseCents, revenueCentsOfCollected, splitPassThrough, type TollChargeLink } from "../src/lib/pass-through";

const links: TollChargeLink[] = [
  { id: "t-ticket", paymentId: "p-ticket", vehicleId: "v1", chargeType: "citation", amount: "100", adminFee: "25", notes: "$100 ticket + $25 admin fee = $125", status: "paid" },
  { id: "t-sch", paymentId: "p-sch", vehicleId: "v2", chargeType: "toll", amount: "30.12", adminFee: "2.50", notes: "FDOT tolls", status: "paid" },
  { id: "t-reg", paymentId: "p-reg", vehicleId: "v3", chargeType: "toll", amount: "3.36", adminFee: "0", notes: "FDOT toll: $0.86 toll + $2.50 FDOT fee = $3.36", status: "paid" },
  { id: "t-open", paymentId: "p-open", vehicleId: "v2", chargeType: "toll", amount: "30.12", adminFee: "2.50", notes: null, status: "unpaid" },
];
const pay = (id: string, vehicleId: string, type: string, amount: number, day: string, extra: Record<string, unknown> = {}) => ({
  id, vehicleId, rentalId: null, driverId: null, type, status: "paid", paymentMethod: "zelle", amount: amount.toFixed(2), paidDate: day,
  netCollected: amount.toFixed(2), refundedAmount: "0", paymentIntentId: null, invoiceId: null, subscriptionId: null, notes: null, ...extra,
});
const payments = [
  pay("p-rent1", "v1", "rent", 350, "2026-12-03"),
  pay("p-ticket", "v1", "fee", 125, "2026-12-08"),
  pay("p-sch", "v2", "toll", 32.62, "2026-12-10"),
  pay("p-reg", "v3", "toll", 3.36, "2026-12-03"),
  pay("p-adam", "v4", "toll", 40.87, "2026-12-03"), // CZO7DA: no toll record, no fee note
  pay("p-key", "v1", "fee", 150, "2026-12-05"), // a replacement key fee: a real fee, not pass-through
  pay("p-open", "v2", "toll", 32.62, "2026-12-16", { status: "unpaid", netCollected: "0", paidDate: null }),
];
const directory = (withLinks = true): OwnerPnlDirectory => ({
  payments: payments as never, rentals: [], expenses: [], maintenance: [], refunds: [], vehicles: [
    { id: "v1", year: 2020, make: "A", model: "A", licensePlate: "A1" }, { id: "v2", year: 2020, make: "B", model: "B", licensePlate: "B1" },
    { id: "v3", year: 2020, make: "C", model: "C", licensePlate: "C1" }, { id: "v4", year: 2020, make: "D", model: "D", licensePlate: "D1" },
  ],
  tollLinks: withLinks ? links : undefined,
});
const pnl = (dir: OwnerPnlDirectory, charges: OwnerCharge[] = []) => buildOwnerPnlMonth({ ...dir, month: "2026-12", charges, fees: { ok: true, feesCents: 0 } })!;

describe("the fee-only rule", () => {
  const index = passThroughByPayment(links, payments as never);
  test("a $125 ticket payment counts $25, a $32.62 toll counts $2.50, no fee counts $0", () => {
    expect(revenueCentsOfCollected({ id: "p-ticket", type: "fee" }, 12500, 12500, index)).toBe(2500);
    expect(revenueCentsOfCollected({ id: "p-sch", type: "toll" }, 3262, 3262, index)).toBe(250);
    expect(revenueCentsOfCollected({ id: "p-reg", type: "toll" }, 336, 336, index)).toBe(250);
    expect(revenueCentsOfCollected({ id: "p-adam", type: "toll" }, 4087, 4087, index)).toBe(0);
  });
  test("a fee on a payment with no toll record is read from its own note", () => {
    expect(revenueCentsOfCollected({ id: "x", type: "toll", notes: "$30.12 tolls + $2.50 FDOT fee = $32.62" }, 3262, 3262, index)).toBe(250);
  });
  test("other fees and rent are untouched", () => {
    expect(revenueCentsOfCollected({ id: "p-key", type: "fee" }, 15000, 15000, index)).toBe(15000);
    expect(revenueCentsOfCollected({ id: "p-rent1", type: "rent" }, 35000, 35000, index)).toBe(35000);
  });
  test("a part payment counts its share of the fee, nothing collected counts nothing", () => {
    expect(revenueCentsOfCollected({ id: "p-ticket", type: "fee" }, 12500, 6250, index)).toBe(1250);
    expect(revenueCentsOfCollected({ id: "p-ticket", type: "fee" }, 12500, 0, index)).toBe(0);
  });
  test("a refund of toll or ticket money gives back only the fee part", () => {
    expect(refundRevenueCents(12500, [{ payment: { id: "p-ticket", type: "fee" }, amountCents: 12500 }], index)).toBe(2500);
    expect(refundRevenueCents(35000, [{ payment: { id: "p-rent1", type: "rent" }, amountCents: 35000 }], index)).toBe(35000);
  });
  test("the expense repaid: all of it once the bill is paid, its share on a part payment", () => {
    const split = splitPassThrough({ chargeType: "toll", amount: "30.12", adminFee: "2.50", notes: null });
    expect(reimbursedExpenseCents(split, 3262)).toBe(3012);
    expect(reimbursedExpenseCents(split, 0)).toBe(0);
    expect(reimbursedExpenseCents(split, 1631)).toBe(1506);
  });
});

describe("Revenue, By Vehicle and By Renter", () => {
  const m = pnl(directory());
  test("Dec revenue counts rent, the key fee and only our fee on the three toll and ticket payments", () => {
    // 350 rent + 150 key + 25 ticket fee + 2.50 + 2.50 + 0
    expect(m.revenueCents).toBe(35000 + 15000 + 2500 + 250 + 250);
  });
  test("By Vehicle adds up to the Revenue total", () => {
    expect(m.vehicles.reduce((s, v) => s + v.incomeCents, 0)).toBe(m.revenueCents!);
    expect(m.vehicles.find((v) => v.id === "v4")?.incomeCents ?? 0).toBe(0);
  });
  test("a note says toll and ticket money is not revenue", () => {
    expect(m.notes.join(" ")).toContain("$171.85 of toll and ticket money is not revenue");
  });
  test("without the toll records, toll payments with no fee note count $0 and the ticket (type fee) counts in full", () => {
    expect(pnl(directory(false)).revenueCents).toBe(35000 + 15000 + 12500);
  });
  test("the Revenue ledger lines add up to Revenue and leave out zero-fee toll money", () => {
    const lines: { id: string; amountCents: number }[] = [];
    const built = buildOwnerPnlMonth({ ...directory(), month: "2026-12", charges: [], fees: { ok: true, feesCents: 0 }, onLine: (l) => lines.push(l) })!;
    expect(lines.reduce((s, l) => s + l.amountCents, 0)).toBe(built.revenueCents!);
    expect(lines.some((l) => l.id === "p-adam")).toBe(false);
  });
  test("a Stripe charge that paid a toll counts only the fee", () => {
    const stripePay = pay("p-st", "v2", "toll", 32.62, "2026-12-10", { paymentMethod: "link", paymentIntentId: "pi_st" });
    const dir = { ...directory(), payments: [stripePay as never], tollLinks: [{ ...links[1]!, paymentId: "p-st" }] };
    const charge: OwnerCharge = { id: "ch_st", customerId: null, paymentIntentId: "pi_st", invoiceId: null, subscriptionId: null, amountCents: 3262, currency: "usd", succeeded: true, created: Date.UTC(2026, 11, 10, 17) / 1000, paymentIds: ["p-st"] };
    expect(pnl(dir, [charge]).revenueCents).toBe(250);
  });
});

describe("Overview card and Earnings show the same Revenue", () => {
  test("the Overview range total equals the P&L revenue for the same recorded payments", () => {
    const rows = payments.map((p) => ({ id: p.id, status: p.status, type: p.type, notes: p.notes, paid_date: p.paidDate, net_collected: p.netCollected, amount: p.amount, refunded_amount: "0" }));
    const card = earningsInRange(rows as never, "2026-12-01", "2026-12-31", passThroughByPayment(links, payments as never));
    expect(card.totalCents).toBe(pnl(directory()).revenueCents!);
    expect(card.passThroughCents).toBe(17185);
  });
  test("vehicle profile and vehicle card agree too", () => {
    const index = passThroughByPayment(links, payments as never);
    const v1 = payments.filter((p) => p.vehicleId === "v1").map((p) => ({ ...p, vehicle_id: p.vehicleId, paid_date: p.paidDate, net_collected: p.netCollected, refunded_amount: "0" }));
    expect(vehicleLifetimeRevenue("v1", [], v1 as never, index)).toBe(350 + 150 + 25);
    expect(buildVehicleLifetimePl({ vehicleId: "v1", rentalIds: [], payments: v1 as never, plRow: null, linked: null, passThrough: index })?.revenue).toBe(525);
    const stat = buildVehicleCardStats({ today: "2026-12-15", vehicleIds: ["v1"], payments: v1 as never, rentals: [], showMoney: true, passThrough: index });
    expect(stat[0]?.earnedYearCents).toBe(52500);
  });
  test("owner payouts and the owner portal already count rent only", () => {
    const rows = payments.map((p) => ({ ...p, vehicle_id: p.vehicleId, net_collected: p.netCollected, paid_date: p.paidDate }));
    expect(vehicleEarningsInPeriod(rows as never, [{ id: "v1", label: "A" }, { id: "v2", label: "B" }], "2026-12-01", "2026-12-31", 50).map((r) => r.grossRent)).toEqual([350]);
    expect(partnerMonths(rows as never, [], 50, 1, new Date("2026-12-15T12:00:00Z"))[0]?.grossRent).toBe(350);
  });
});

describe("Actual Net: the repaid toll expense is not a cost", () => {
  const tolls = [
    { id: "t-sch", vehicle_id: "v2", charge_type: "toll", amount: "30.12", admin_fee: "2.50", payment_id: "p-sch", agency: "FDOT", agency_due_date: "2026-12-10", created_at: "2026-12-01T12:00:00Z", status: "paid", reference_number: "r1", notes: null },
    { id: "t-open", vehicle_id: "v2", charge_type: "toll", amount: "30.12", admin_fee: "2.50", payment_id: "p-open", agency: "FDOT", agency_due_date: "2026-12-16", created_at: "2026-12-02T12:00:00Z", status: "unpaid", reference_number: "r2", notes: null },
    { id: "t-ticket", vehicle_id: "v1", charge_type: "citation", amount: "100", admin_fee: "25", payment_id: "p-ticket", agency: "City", agency_due_date: "2026-12-05", created_at: "2026-12-01T12:00:00Z", status: "paid", reference_number: "r3", notes: null },
  ];
  const tollPayments = payments.map((p) => ({ id: p.id, status: p.status, amount: p.amount, net_collected: p.netCollected, refunded_amount: "0", notes: p.notes }));
  const ledger = assembleLedger({ expenses: [], tolls, tollPayments, feeTxns: [], feeWindow: null, filters: { from: "2026-12-01", through: "2026-12-31" } });
  test("repaid bills stay on the list tagged Repaid and do not count; the open bill counts in full", () => {
    expect(ledger.rows.map((r) => r.id).sort()).toEqual(["t-open", "t-sch", "t-ticket"]);
    expect(ledger.rows.find((r) => r.id === "t-sch")?.statusNote).toBe("Repaid");
    expect(ledger.rows.find((r) => r.id === "t-ticket")?.statusNote).toBe("Repaid");
    expect(ledger.repaidTollIds.sort()).toEqual(["t-sch", "t-ticket"]);
    expect(ledger.tollsCents).toBe(3012);
    expect(ledger.tollsByMonth).toEqual({ "2026-12": 3012 });
    expect(ledger.repaidTollsCents).toBe(3012 + 10000);
  });
  test("net impact of a paid toll is exactly our fee", () => {
    const revenue = revenueCentsOfCollected({ id: "p-sch", type: "toll" }, 3262, 3262, passThroughByPayment(links, payments as never));
    const expense = ledger.rows.find((r) => r.id === "t-sch")!;
    const counted = Math.round(expense.amount * 100) - (expense.repaidCents ?? 0);
    expect(revenue - counted).toBe(250);
  });
  test("a part payment keeps the unpaid share as a cost", () => {
    const part = assembleLedger({ expenses: [], tolls: [tolls[0]!], tollPayments: [{ ...tollPayments.find((p) => p.id === "p-sch")!, net_collected: "16.31", status: "paid" }], feeTxns: [], feeWindow: null });
    expect(part.rows[0]?.statusNote).toBe("Part Repaid");
    expect(part.tollsCents).toBe(3012 - 1506);
  });
});

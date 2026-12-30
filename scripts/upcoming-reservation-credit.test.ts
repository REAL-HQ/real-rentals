/**
 * Payments Upcoming: a paid Reservation Fee credited to week 1 counts toward that week's rent, once.
 * Shelbi Kennedy (ED40NC): $485 week, $435 paid at pickup, $50 reservation credited -> $0 remaining.
 * A week-1 bill already written net of the fee ($335 on a $385 week) already has the credit: no second subtraction.
 * Run: bun test scripts/upcoming-reservation-credit.test.ts
 */
import { describe, expect, test } from "bun:test";
import { buildPaymentsCashflowSummary } from "../src/lib/payments-cashflow";

const shelbi = (status: string | null = "applied") => ({
  id: "r-shelbi", status: "active", driver_id: "d-shelbi", vehicle_id: "car-ed40nc",
  start_date: "2026-12-29", end_date: null, weekly_rate: 485, next_payment_due: "2027-01-05",
  autopay_active: false, stripe_subscription_id: null, reservation_deposit_amount: 50, reservation_deposit_status: status,
});
const fee = { id: "fee-shelbi", rental_id: "r-shelbi", driver_id: "d-shelbi", type: "reservation", reason: "reservation_fee", notes: "reservation_fee:be795a21", status: "paid", amount: 50, balance_due: 0, net_collected: 50, due_date: "2026-12-26", paid_date: "2026-12-26" };
const week1Paid = { id: "wk1-shelbi", rental_id: "r-shelbi", driver_id: "d-shelbi", type: "rent", reason: "Week 1 rent balance due at pickup - Shelbi Kennedy (ED40NC), $485 less $50 reservation fee", notes: null, status: "paid", amount: 435, balance_due: 0, net_collected: 435, due_date: "2026-12-29", paid_date: "2026-12-29", stripe_invoice_id: null };

const nicole = {
  id: "r-nicole", status: "active", driver_id: "d-nicole", vehicle_id: "car-sivz89",
  start_date: "2026-12-29", end_date: null, weekly_rate: 385, next_payment_due: "2027-01-05",
  autopay_active: false, stripe_subscription_id: null, reservation_deposit_amount: 50, reservation_deposit_status: "applied",
};
const nicoleFee = { ...fee, id: "fee-nicole", rental_id: "r-nicole", driver_id: "d-nicole" };
const nicoleWeek1Open = { id: "wk1-nicole", rental_id: "r-nicole", driver_id: "d-nicole", type: "rent", reason: "Week 1 rent balance due at pickup (applied $50 reservation fee)", notes: null, status: "pending", amount: 335, balance_due: 335, due_date: "2026-12-29", paid_date: null };

describe("Payments Upcoming and the week-1 Reservation Fee credit", () => {
  test("Shelbi: $485 week, $435 paid, $50 reservation credited leaves $0 remaining", () => {
    const s = buildPaymentsCashflowSummary({ today: "2026-12-29", payments: [fee, week1Paid] as never, rentals: [shelbi()] as never });
    expect(s.upcoming).toBe(0);
  });
  test("Shelbi before paying week 1: $485 week less the $50 credited fee leaves $435", () => {
    const s = buildPaymentsCashflowSummary({ today: "2026-12-29", payments: [fee] as never, rentals: [shelbi()] as never });
    expect(s.upcoming).toBe(435);
  });
  test("a reservation fee not credited to week 1 is not subtracted", () => {
    const s = buildPaymentsCashflowSummary({ today: "2026-12-29", payments: [fee, week1Paid] as never, rentals: [shelbi("paid")] as never });
    expect(s.upcoming).toBe(50);
  });
  test("a week-1 bill already net of the fee is not reduced again", () => {
    const s = buildPaymentsCashflowSummary({ today: "2026-12-29", payments: [nicoleFee, nicoleWeek1Open] as never, rentals: [nicole] as never });
    expect(s.upcoming).toBe(335);
  });
});

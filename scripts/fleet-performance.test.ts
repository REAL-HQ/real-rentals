import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildFleetPerformance, performanceWindow, sortPerformance } from "../src/lib/fleet-performance";
import { accountingViewsFor, resolveAccountingState } from "../src/lib/accounting-nav";
import { filtersFor } from "../src/lib/accounting-filters";

const today = "2026-12-04";
const rentals = [
  { id: "r1", vehicle_id: "a", status: "active", start_date: "2026-11-05", end_date: null },
  { id: "r2", vehicle_id: "b", status: "closed", start_date: "2026-11-25", end_date: "2026-11-29" },
  { id: "r3", vehicle_id: "b", status: "reserved", start_date: "2026-12-01", end_date: "2026-12-20" },
  { id: "r4", vehicle_id: "c", status: "cancelled", start_date: "2026-11-10", end_date: "2026-11-20" },
];
const rent = (o: Record<string, unknown>) => ({ type: "rent", status: "paid", refunded_amount: 0, ...o });
const payments = [
  rent({ rental_id: "r1", due_date: "2026-11-12", paid_date: "2026-11-12", net_collected: 350, amount: 350 }),
  rent({ rental_id: "r1", due_date: "2026-11-19", paid_date: "2026-11-21", net_collected: 350, amount: 350 }),
  rent({ vehicle_id: "a", rental_id: "r1", due_date: "2026-11-26", status: "late", amount: 350 }),
  rent({ vehicle_id: "b", rental_id: "r2", due_date: "2026-11-25", paid_date: "2026-11-24", net_collected: 250, amount: 250 }),
  { type: "reservation", vehicle_id: "b", rental_id: "r3", status: "paid", paid_date: "2026-11-30", net_collected: 100, amount: 100 },
  rent({ vehicle_id: "a", rental_id: "r1", due_date: "2026-12-10", status: "pending", amount: 350 }),
];

describe("Fleet Performance (plan step 8)", () => {
  const perf = buildFleetPerformance({ today, period: "last_30", vehicleIds: ["a", "b", "c"], rentals, payments });
  const row = (id: string) => perf.rows.find((r) => r.vehicleId === id)!;

  test("window is 30 days ending today", () => {
    expect(performanceWindow(today, "last_30")).toEqual({ from: "2026-11-05", through: today, days: 30 });
    expect(performanceWindow(today, "year").from).toBe("2026-01-01");
  });
  test("days rented count active through today and skip reservations and cancellations", () => {
    expect(row("a").daysRented).toBe(30);
    expect(row("b").daysRented).toBe(5);
    expect(row("c").daysRented).toBe(0);
    expect(row("a").utilizationPct).toBe(100);
  });
  test("daily rate is rent collected over days rented, Reservations excluded", () => {
    expect(row("a").rentCollected).toBe(700);
    expect(row("a").avgDailyRate).toBeCloseTo(23.33, 2);
    expect(row("b").avgDailyRate).toBe(50);
    expect(row("c").avgDailyRate).toBeNull();
  });
  test("on time counts paid by due date; late and overdue rows count against; not yet due is skipped", () => {
    expect(row("a")).toMatchObject({ rentDue: 3, paidOnTime: 1, onTimePct: 33 });
    expect(row("b")).toMatchObject({ rentDue: 1, paidOnTime: 1, onTimePct: 100 });
    expect(row("c").onTimePct).toBeNull();
  });
  test("fleet totals add up", () => {
    expect(perf.fleet.daysRented).toBe(35);
    expect(perf.fleet.rentDue).toBe(4);
    expect(perf.fleet.onTimePct).toBe(50);
    expect(sortPerformance(perf.rows, "utilizationPct")[0]!.vehicleId).toBe("a");
  });
  test("Performance is an Accounting tab for Managers and Owners, with no P&L filters", () => {
    expect(accountingViewsFor("owner").map((v) => v.id)).toContain("performance");
    expect(accountingViewsFor("manager").map((v) => v.id)).toContain("performance");
    expect(accountingViewsFor("coordinator")).toEqual([]);
    expect(resolveAccountingState({ view: "performance" }, "manager").view).toBe("performance");
    expect(filtersFor({ view: "performance", sub: null }, "owner_pnl")).toEqual([]);
  });
  test("server read is manager tier and read only", () => {
    const src = readFileSync(new URL("../src/lib/fleet-performance.functions.ts", import.meta.url), "utf8");
    expect(src).toContain("requireManager");
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(src).not.toMatch(/phone/i);
  });
});

describe("On Time audit fixes (Dec 15 2026): one due per rent week, nothing hidden", () => {
  const T = "2026-12-15";
  const rentalsX = ["z", "late", "ontime", "deal", "void"].map((v) => ({ id: "r-" + v, vehicle_id: v, status: "active", start_date: "2026-11-20", end_date: null }));
  const row = (perf: ReturnType<typeof buildFleetPerformance>, id: string) => perf.rows.find((r) => r.vehicleId === id)!;
  const pay = (v: string, o: Record<string, unknown>) => ({ type: "rent", reason: "rent", notes: null, refunded_amount: 0, balance_due: 0, late_fees: 0, vehicle_id: v, rental_id: "r-" + v, ...o });
  const payments = [
    // A $0 record is not a due.
    pay("z", { id: "z0", status: "paid", amount: 0, net_collected: 0, due_date: "2026-11-23", paid_date: "2026-11-23" }),
    // Stale overdue Dec 3 week paid Dec 7 by another row: one due, late (Damon's Dec 10 week shape).
    pay("late", { id: "l-stale", status: "overdue", amount: 350, balance_due: 350, due_date: "2026-12-03", paid_date: null, net_collected: 0 }),
    pay("late", { id: "l-pay", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-07", paid_date: "2026-12-07" }),
    // Stale failed Dec 3 week paid the same day on a Payment Link row: one due, on time.
    pay("ontime", { id: "o-stale", status: "failed", amount: 350, balance_due: 350, due_date: "2026-12-03", paid_date: null, net_collected: 0 }),
    pay("ontime", { id: "o-pay", status: "paid", amount: 350, net_collected: 350, due_date: "2026-12-03", paid_date: "2026-12-03" }),
    // Dec 9 row moved by a deal to Dec 16: not due yet on Dec 15.
    pay("deal", { id: "d1", status: "overdue", amount: 350, balance_due: 500, late_fees: 150, due_date: "2026-12-09", paid_date: null, net_collected: 0, notes: "[payment-deal due=2026-12-16 rent=700.00 fees=150.00 total=850.00]" }),
    // A row whose Stripe invoice was voided owes nothing.
    pay("void", { id: "v1", status: "failed", amount: 350, balance_due: 350, due_date: "2026-12-01", paid_date: null, net_collected: 0, notes: "Stripe invoice voided Dec 2 (replaced by a Payment Link)." }),
  ];
  const perf = buildFleetPerformance({ today: T, period: "last_30", vehicleIds: ["z", "late", "ontime", "deal", "void"], rentals: rentalsX, payments });
  test("a $0 row is not counted", () => expect(row(perf, "z").rentDue).toBe(0));
  test("a stale row covered by a LATER payment is one due and counts late; the paying row is not counted again", () =>
    expect(row(perf, "late")).toMatchObject({ rentDue: 1, paidOnTime: 0, onTimePct: 0 }));
  test("a stale row covered on or before its due date is one due and counts on time", () =>
    expect(row(perf, "ontime")).toMatchObject({ rentDue: 1, paidOnTime: 1, onTimePct: 100 }));
  test("a deal-moved row is due on the deal date, not overdue before it", () => {
    expect(row(perf, "deal").rentDue).toBe(0);
    const after = buildFleetPerformance({ today: "2026-12-17", period: "last_30", vehicleIds: ["deal"], rentals: rentalsX, payments });
    expect(row(after, "deal")).toMatchObject({ rentDue: 1, paidOnTime: 0 });
  });
  test("a row whose Stripe invoice was voided is not a due", () => expect(row(perf, "void").rentDue).toBe(0));
});

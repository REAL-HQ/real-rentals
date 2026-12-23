/**
 * Earnings cards: the cars behind Actual Net, Upcoming and Projected Net (Dolmar, Dec 13 2026).
 *   Actual    cars out on a rental on any day of the period through today.
 *   Upcoming  cars with Upcoming or Overdue rent in the period (active rentals only, the outlook's own rule).
 *   Projected Actual plus Upcoming, each car once.
 */
import { describe, expect, test } from "bun:test";
import { buildEarningsOutlook } from "../src/lib/earnings-outlook";
import { ledgerPaymentFromRow } from "../src/lib/rental-ledger";
import { carCounts, metricsScope, scopedOutlook } from "../src/lib/earnings-metrics";
import { rentedInRange } from "../src/lib/owner-pnl-range";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EarningsHubView, ACTUAL_CARS_HELP, PROJECTED_CARS_HELP, UPCOMING_CARS_HELP, carsLabel, kpisFromStatement } from "../src/components/admin/accounting/EarningsHubHeader";
import { KPI_CARD_TONES } from "../src/components/admin/KpiCard";
import { buildEarningsHub } from "../src/lib/earnings-hub";
import { earningsMetrics, ZERO_PARTS } from "../src/lib/earnings-metrics";
import type { OwnerRentalLink } from "../src/lib/owner-pnl";

const TODAY = "2026-12-13";
const FROM = "2026-12-01";
const link = (id: string, vehicleId: string, extra: Partial<OwnerRentalLink> = {}): OwnerRentalLink => ({
  id, vehicleId, customerId: null, subscriptionId: null, driverId: "d-" + id, startDate: "2026-10-01", endDate: null, status: "active", ...extra,
});
const rows = (rentals: OwnerRentalLink[], driverId?: string) =>
  [...new Set(rentals.map((r) => r.vehicleId!))].map((id) => ({ id, rentedInRange: rentedInRange(rentals, id, FROM, TODAY, driverId) }));

const row = (id: string, vehicle: string, extra: Record<string, unknown> = {}) => ({
  id, status: "active", driver_id: "d-" + id, application_id: null, vehicle_id: vehicle, start_date: "2026-10-01", end_date: null,
  weekly_rate: 350, next_payment_due: "2026-12-16", autopay_active: true, stripe_subscription_id: "sub_x", autopay_next_charge_on: "2026-12-16", balance_due_cents: null, ...extra,
});
const unpaid = (id: string, rentalId: string, extra: Record<string, unknown> = {}) => ledgerPaymentFromRow({
  id, rental_id: rentalId, driver_id: "d-" + rentalId, type: "rent", reason: null, notes: null, status: "overdue", amount: 350, balance_due: 350,
  late_fees: 0, net_collected: 0, refunded_amount: 0, due_date: "2026-12-02", paid_date: null, stripe_paid_at: null, created_at: "2026-11-25T12:00:00Z",
  stripe_invoice_id: null, stripe_payment_intent_id: null, ...extra,
});
const scope = (extra: Record<string, string> = {}) => metricsScope({ year: 2026, month: 12, today: TODAY, ...extra });
const outlookOf = (rentalRows: Record<string, unknown>[], payments: ReturnType<typeof unpaid>[] = []) => buildEarningsOutlook({ today: TODAY, rentalRows, payments });

describe("Actual cars: out on a rental in the period", () => {
  test("counts each car once, however many rentals it had", () => {
    const rentals = [link("r1", "A"), link("r2", "A", { status: "closed", startDate: "2026-09-01", endDate: "2026-12-05" }), link("r3", "B")];
    expect(carCounts(rows(rentals), null).actual).toBe(2);
  });
  test("a swap in the period counts both the old and the new car", () => {
    const rentals = [
      link("r1", "A", { status: "closed", driverId: "d1", startDate: "2026-10-01", endDate: "2026-12-06" }),
      link("r2", "B", { status: "active", driverId: "d1", startDate: "2026-12-06" }),
    ];
    expect(carCounts(rows(rentals), null).actual).toBe(2);
  });
  test("a rental that ended before the period does not count", () => {
    expect(carCounts(rows([link("r1", "A", { status: "closed", endDate: "2026-11-30" })]), null).actual).toBe(0);
  });
  test("a rental that starts after today does not count", () => {
    expect(carCounts(rows([link("r1", "A", { startDate: "2026-12-14" })]), null).actual).toBe(0);
  });
  test("reservation-only cars do not count until pickup", () => {
    const rentals = [link("r1", "A", { status: "pending_reservation", startDate: "2026-12-15" }), link("r2", "B", { status: "reserved", startDate: "2026-12-10" }), link("r3", "C", { status: "cancelled" }), link("r4", "D", { status: "draft" })];
    expect(carCounts(rows(rentals), null).actual).toBe(0);
  });
  test("a closed rental that ran in the period still counts the car", () => {
    expect(carCounts(rows([link("r1", "A", { status: "closed", startDate: "2026-11-01", endDate: "2026-12-04" })]), null).actual).toBe(1);
  });
  test("an open-ended active rental counts through today", () => {
    expect(rentedInRange([link("r1", "A", { startDate: "2026-12-13" })], "A", FROM, TODAY)).toBe(true);
    const swapped = [link("r-swap", "B", { startDate: "2026-12-01" })];
    const swaps = [{ rentalId: "r-swap", fromVehicleId: "A", toVehicleId: "B", completedAt: "2026-12-10T15:00:00Z" }];
    expect(rentedInRange(swapped, "A", FROM, TODAY, null, swaps)).toBe(true);
    expect(rentedInRange(swapped, "B", FROM, TODAY, null, swaps)).toBe(true);
  });
  test("Renter filter: only that renter's rentals count", () => {
    const rentals = [link("r1", "A", { driverId: "d1" }), link("r2", "B", { driverId: "d2" })];
    expect(carCounts(rows(rentals, "d1"), null).actual).toBe(1);
    expect(rows(rentals, "d1").filter((r) => r.rentedInRange).map((r) => r.id)).toEqual(["A"]);
  });
  test("unknown when no car row carries the figure", () => {
    expect(carCounts([{ id: "A" }], null).actual).toBeNull();
    expect(carCounts([], null).actual).toBe(0);
  });
});

describe("Upcoming cars: rent still due in the period", () => {
  test("active rentals with upcoming rent, and active rentals with overdue rent", () => {
    const o = outlookOf([row("r1", "A"), row("r2", "B", { next_payment_due: "2026-12-02", autopay_next_charge_on: null })], [unpaid("p2", "r2")]);
    const scoped = scopedOutlook(o, scope());
    expect(carCounts([], scoped).upcoming).toBe(2);
  });
  test("an overdue balance on a closed rental never adds a car", () => {
    const o = outlookOf([row("r1", "A"), row("r9", "Z", { status: "closed", end_date: "2026-12-04" })], [unpaid("p9", "r9")]);
    expect(o.entries.some((e) => e.vehicleId === "Z" && e.closed)).toBe(true);
    const scoped = scopedOutlook(o, scope());
    expect(scoped!.byCar.has("Z")).toBe(false);
    expect(carCounts([], scoped).upcoming).toBe(1);
  });
  test("a reservation that has not started has no schedule and adds no car", () => {
    const o = outlookOf([row("r1", "A"), row("r2", "B", { status: "pending_reservation", start_date: "2026-12-15" })]);
    expect(carCounts([], scopedOutlook(o, scope())).upcoming).toBe(1);
  });
  test("Vehicle filter narrows to that car", () => {
    const o = outlookOf([row("r1", "A"), row("r2", "B")]);
    expect(carCounts([], scopedOutlook(o, scope({ vehicleId: "B" }))).upcoming).toBe(1);
  });
  test("Renter filter narrows to that renter's cars", () => {
    const o = outlookOf([row("r1", "A"), row("r2", "B")]);
    expect(carCounts([], scopedOutlook(o, scope({ driverId: "d-r1" }))).upcoming).toBe(1);
  });
  test("a Source or Category filter turns the receivables off, so no upcoming cars", () => {
    const o = outlookOf([row("r1", "A")]);
    expect(carCounts([], scopedOutlook(o, scope({ source: "stripe" }))).upcoming).toBe(0);
    expect(carCounts([], scopedOutlook(o, scope({ category: "rent" }))).upcoming).toBe(0);
  });
  test("unknown while the outlook has not arrived", () => {
    expect(carCounts([{ id: "A", rentedInRange: true }], null)).toEqual({ actual: 1, upcoming: null, projected: null });
  });
  test("amounts tied to no car add no car", () => {
    const scoped = scopedOutlook({ entries: [{ month: "2026-12", vehicleId: null, upcomingCents: 0, overdueCents: 5000, unassigned: true }] }, scope());
    expect(carCounts([], scoped).upcoming).toBe(0);
  });
});

describe("Projected cars: Actual plus Upcoming, each car once", () => {
  test("a car that is rented and owes counts once; a car only owing adds one", () => {
    const o = outlookOf([row("r1", "A"), row("r3", "C", { start_date: "2026-12-14" })]);
    const cars = [{ id: "A", rentedInRange: true }, { id: "B", rentedInRange: true }, { id: "C", rentedInRange: false }];
    const counts = carCounts(cars, scopedOutlook(o, scope()));
    expect(counts).toEqual({ actual: 2, upcoming: 2, projected: 3 });
  });
  test("Projected is never below Actual or Upcoming", () => {
    const o = outlookOf([row("r1", "A")]);
    const c = carCounts([{ id: "B", rentedInRange: true }], scopedOutlook(o, scope()));
    expect(c.projected!).toBeGreaterThanOrEqual(c.actual!);
    expect(c.projected!).toBeGreaterThanOrEqual(c.upcoming!);
  });
  test("Source filter: Projected falls back to Actual", () => {
    const o = outlookOf([row("r1", "A"), row("r2", "B")]);
    const c = carCounts([{ id: "A", rentedInRange: true }], scopedOutlook(o, scope({ source: "stripe" })));
    expect(c).toEqual({ actual: 1, upcoming: 0, projected: 1 });
  });
});

describe("The pills on the cards", () => {
  const hub = buildEarningsHub({ year: 2026, lines: [] });
  const html = (kpis: Record<string, unknown>, loading = false) => renderToStaticMarkup(createElement(EarningsHubView, {
    hub, loading: false, problem: null, incomplete: false, year: 2026, month: 12, day: TODAY, onBar: () => {}, outlook: null, outlookFailed: false,
    period: { upcomingCents: 650000, overdueCents: 100000, known: true }, kpis: kpis as never, kpisLoading: loading, reserve: null, onHistory: () => {},
  }));
  const kpis = { revenueCents: 366923, expensesCents: 200219, profitCents: 166704, refundsCents: 0, projectedNetCents: 916704, actualCars: 7, upcomingCars: 7, projectedCars: 8 };
  // One card's markup: the pieces between the card roots, picked by its own data-testid.
  const card = (out: string, id: string) => out.split('<div class="relative flex flex-col min-w-0').find((part) => part.includes('data-testid="earnings-kpi-' + id + '"'))!;

  test("Actual Net, Upcoming and Projected Net each carry a pill in the title row; Revenue and Expenses do not", () => {
    const out = html(kpis);
    expect(card(out, "profit")).toContain('data-testid="earnings-kpi-cars-title"');
    expect(card(out, "projected")).toContain('data-testid="earnings-kpi-cars-title"');
    expect(card(out, "projected-net")).toContain('data-testid="earnings-kpi-cars-title"');
    expect(card(out, "revenue")).not.toContain("earnings-kpi-cars");
    expect(card(out, "expenses")).not.toContain("earnings-kpi-cars");
    expect(card(out, "profit")).toContain(">7 Cars<");
    expect(card(out, "projected-net")).toContain(">8 Cars<");
  });
  test("Upcoming and Projected Net car pills use each card's own tint, darker text and border", () => {
    const out = html(kpis);
    const slice = (id: string, next?: string) => {
      const start = out.indexOf(`data-testid="earnings-kpi-${id}"`);
      const end = next ? out.indexOf(`data-testid="earnings-kpi-${next}"`) : out.length;
      return out.slice(start, end);
    };
    const upcoming = slice("projected", "projected-net");
    const projected = slice("projected-net");
    expect(upcoming).toContain(`background:${KPI_CARD_TONES.yellow.iconBg}`);
    expect(upcoming).toContain(`color:${KPI_CARD_TONES.yellow.title}`);
    expect(upcoming).toContain(`border-color:${KPI_CARD_TONES.yellow.border}`);
    expect(projected).toContain(`background:${KPI_CARD_TONES.blue.iconBg}`);
    expect(projected).toContain(`color:${KPI_CARD_TONES.blue.title}`);
    expect(projected).toContain(`border-color:${KPI_CARD_TONES.blue.border}`);
    expect(upcoming).not.toContain("background:#F4F4F6");
    expect(projected).not.toContain("background:#F4F4F6");
  });
  test("the pill is hidden until the row is wide, and the count moves under the number when it is narrow", () => {
    const c = card(html(kpis), "profit");
    expect(c).toContain("hidden shrink-0 @[1120px]:block");
    expect(c).toContain("@[1120px]:hidden");
    expect(c).toContain('data-testid="earnings-kpi-cars-line"');
  });
  test("no counts while loading or unknown", () => {
    expect(html(null as never, true)).not.toContain("earnings-kpi-cars");
    expect(html({ ...kpis, actualCars: null, upcomingCars: null, projectedCars: null })).not.toContain("earnings-kpi-cars");
  });
  test("one car reads 1 Car", () => {
    expect(carsLabel(1)).toBe("1 Car");
    expect(carsLabel(0)).toBe("0 Cars");
    expect(carsLabel(12)).toBe("12 Cars");
  });
  test("help text: one short plain sentence, no dollar figures, no em dash", () => {
    expect(ACTUAL_CARS_HELP).toBe("Cars rented so far this period.");
    expect(UPCOMING_CARS_HELP).toBe("Cars with rent still due this period, including reservations.");
    expect(PROJECTED_CARS_HELP).toBe("Cars rented this period, plus cars with rent still due, including reservations.");
    for (const text of [ACTUAL_CARS_HELP, UPCOMING_CARS_HELP, PROJECTED_CARS_HELP]) expect(text).not.toMatch(/\$|\u2014|--/);
  });
  test("kpisFromStatement passes the three counts through", () => {
    const period = earningsMetrics({ ...ZERO_PARTS });
    const k = kpisFromStatement(period, { refundsCents: 0, cars: { actual: 3, upcoming: 4, projected: 5 } });
    expect([k.actualCars, k.upcomingCars, k.projectedCars]).toEqual([3, 4, 5]);
    const none = kpisFromStatement(period, { refundsCents: 0 });
    expect([none.actualCars, none.upcomingCars, none.projectedCars]).toEqual([null, null, null]);
  });
});

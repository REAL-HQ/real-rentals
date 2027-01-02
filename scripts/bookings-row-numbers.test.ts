/**
 * Bookings row numbers (Dolmar, Jan 1 2027): every Bookings tab (Reserved, Active,
 * Completed, Cancelled) starts with a narrow "#" column, and each row shows 1, 2, 3...
 * in the order shown, so the last number equals the rows on screen.
 * Run: bun test scripts/bookings-row-numbers.test.ts
 */
import { mock } from "bun:test";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as realRouter from "@tanstack/react-router";
import * as realStart from "@tanstack/react-start";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ActiveRentalRow } from "../src/lib/active-rentals";
import type { BookingRow } from "../src/lib/bookings-list";
import type { AwaitingReservationFee, ReservationRow } from "../src/lib/reservations";

mock.module("@tanstack/react-router", () => ({
  ...realRouter,
  useNavigate: () => () => {},
  Link: ({ children, className }: { children?: ReactNode; className?: string }) =>
    createElement("a", { className }, children),
}));
mock.module("@tanstack/react-start", () => ({
  ...realStart,
  useServerFn: () => async () => ({}),
}));

const { ReservationsPanel } = await import("../src/components/admin/ReservationsPanel.tsx");
const { ActiveRentalsPanel } = await import("../src/components/admin/ActiveRentalsPanel.tsx");
const { BookingsPanel } = await import("../src/components/admin/BookingsPanel.tsx");

const names = ["Dana Rivers", "Omar Cole", "Pia Shah", "Lee Park"];

function reservation(i: number): ReservationRow {
  return {
    id: `r${i}`, applicationId: `a${i}`, driverUserId: `u${i}`, driverName: names[i], vehicleId: `v${i}`,
    vehicleLabel: "2013 Ford Fusion", unitNumber: "RR-001", plate: "ABC1234", vinLast6: "004352",
    pickupDate: "2026-05-01", pickupTime: "09:30", pickupLocation: "Shop", note: null, bookedBy: null,
    createdAt: `2026-04-2${i}T15:00:00Z`, status: "reserved", depositRequired: true, depositAmount: 50,
    depositStatus: "paid", depositPaymentId: `p${i}`, weeklyRate: 350,
  };
}

function activeRow(i: number, overdueDays = 0): ActiveRentalRow {
  return {
    id: `a${i}`, driverId: `u${i}`, driverName: names[i], applicationId: `a${i}`, vehicleId: `v${i}`,
    vehicleLabel: "2013 Ford Fusion", vehicleVinLast6: "004352", vehicleUnit: "RR-001",
    startDate: `2026-05-0${i + 1}`, weeksIn: 4, weeklyRate: 350, nextPaymentDue: "2026-05-29", overdueDays,
    lastPaymentStatus: "paid", lastPaymentViaStripe: true, paymentsLoaded: true, openIssues: 0, openIncidents: 0,
    documentsExpiring: false, rentOwed: 0, driverRevenue: 4200,
  } as ActiveRentalRow;
}

function booking(i: number, phase: BookingRow["phase"]): BookingRow {
  return {
    id: `b${i}`, source: "rental", status: phase, phase, openEnded: false, applicationId: `b${i}`, driverUserId: `b${i}`,
    vehicleId: `b${i}`, unitNumber: "RR-001", plate: "ABC1234", vinLast6: "004352", balanceDue: 0, driverRevenue: 1234.5,
    driverName: names[i], driverEmail: `${i}@example.com`, vehicleLabel: "2013 Ford Fusion",
    startDate: "2026-03-01", endDate: "2026-04-01", weeklyRate: 350, lengthLabel: null,
  } as BookingRow;
}

const client = new QueryClient();
const html = (node: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client }, node));

function tableOf(markup: string): string {
  const start = markup.indexOf("<table");
  return markup.slice(start, markup.indexOf("</table>", start));
}
function headers(markup: string): string[] {
  const t = tableOf(markup);
  const head = t.slice(t.indexOf("<thead"), t.indexOf("</thead>"));
  return [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
}
function numbers(markup: string): string[] {
  return [...tableOf(markup).matchAll(/<td\b[^>]*data-testid="booking-row-number"[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
}
function bodyRows(markup: string): number {
  const t = tableOf(markup);
  return (t.slice(t.indexOf("<tbody")).match(/<tr\b/g) ?? []).length;
}
function firstBodyCellsAreNumbers(markup: string): boolean {
  const t = tableOf(markup);
  const body = t.slice(t.indexOf("<tbody"));
  return body.split(/<tr\b/).slice(1).every((row) => /^[^>]*>(?:\s*)<td\b[^>]*data-testid="booking-row-number"/.test(row));
}

describe("Bookings row numbers", () => {
  it("Active: # is the first column and rows read 1..n", () => {
    const out = html(createElement(ActiveRentalsPanel, { previewRows: [0, 1, 2, 3].map((i) => activeRow(i)) }));
    assert.equal(headers(out)[0], "#");
    assert.match(tableOf(out), /<th[^>]*aria-label="Row Number"[^>]*>#<\/th>/);
    assert.deepEqual(numbers(out), ["1", "2", "3", "4"]);
    assert.equal(numbers(out).length, bodyRows(out));
    assert.ok(firstBodyCellsAreNumbers(out));
  });

  it("Active: the Overdue filter renumbers from 1, and the last number equals the rows shown", () => {
    const rows = [activeRow(0), activeRow(1, 3), activeRow(2), activeRow(3, 5)];
    const out = html(createElement(ActiveRentalsPanel, { previewRows: rows, initialFilter: "overdue" }));
    assert.deepEqual(numbers(out), ["1", "2"]);
    assert.equal(numbers(out).length, bodyRows(out));
  });

  it("Reserved: # is the first column, and rows waiting on the fee continue the count", () => {
    const awaiting: AwaitingReservationFee[] = [
      { paymentId: "f1", applicationId: "a9", driverName: "Nia Ford", amount: 50, dueDate: "2027-01-03", vehicleId: null, vehicleLabel: null },
    ];
    const out = html(createElement(ReservationsPanel, { canManage: true, previewRows: [0, 1, 2].map(reservation), previewAwaitingFees: awaiting }));
    assert.equal(headers(out)[0], "#");
    assert.deepEqual(numbers(out), ["1", "2", "3", "4"]);
    assert.equal(numbers(out).length, bodyRows(out));
  });

  for (const scope of ["completed", "cancelled"] as const) {
    it(`${scope}: # is the first column and rows read 1..n`, () => {
      const out = html(createElement(QueryClientProvider, { client }, createElement(BookingsPanel, { scope, previewRows: [0, 1, 2].map((i) => booking(i, scope)) })));
      assert.equal(headers(out)[0], "#");
      assert.deepEqual(numbers(out), ["1", "2", "3"]);
      assert.equal(numbers(out).length, bodyRows(out));
      assert.ok(firstBodyCellsAreNumbers(out));
    });
  }
});

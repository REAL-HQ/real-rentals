/**
 * Closing a booking record returns to the Bookings tab it was opened from.
 * Before: Reserved and Active rows opened ?view=past (the old name for
 * Completed), so closing the record always landed on Completed.
 * Run: bun test scripts/booking-modal-return-tab.test.ts
 */
import { mock } from "bun:test";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as realRouter from "@tanstack/react-router";
import * as realStart from "@tanstack/react-start";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ActiveRentalRow } from "../src/lib/active-rentals";
import type { ReservationRow } from "../src/lib/reservations";

mock.module("@tanstack/react-router", () => ({
  ...realRouter,
  useNavigate: () => () => {},
  useRouter: () => ({ history: { back: () => {} } }),
  useRouterState: () => false,
  useSearch: () => ({}),
  Link: ({ children, className }: { children?: ReactNode; className?: string }) => createElement("a", { className }, children),
}));
mock.module("@tanstack/react-start", () => ({ ...realStart, useServerFn: () => async () => ({}) }));

const ws = await import("../src/lib/bookings-workspace.ts");
const { ActiveRentalsPanel } = await import("../src/components/admin/ActiveRentalsPanel.tsx");
const { ReservationsPanel } = await import("../src/components/admin/ReservationsPanel.tsx");
const { BookingsWorkspace } = await import("../src/components/admin/BookingsWorkspace.tsx");

const client = new QueryClient();
const render = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(QueryClientProvider, { client }, node));

const active: ActiveRentalRow[] = [
  { id: "r1", driverId: "u1", driverName: "Sample Driver", applicationId: "a1", vehicleId: "v1", vehicleLabel: "2013 Ford Fusion · TEST001", startDate: "2026-05-01", weeksIn: 4, weeklyRate: 350, nextPaymentDue: "2026-12-05", overdueDays: 0, lastPaymentStatus: "paid", lastPaymentViaStripe: true, paymentsLoaded: true, openIssues: 0, openIncidents: 0, documentsExpiring: false, rentOwed: 0, driverRevenue: 100 } as ActiveRentalRow,
];
const reserved: ReservationRow[] = [
  { id: "res1", applicationId: "a2", driverUserId: "u2", driverName: "Sample Renter", vehicleId: "v2", vehicleLabel: "2015 Nissan Altima", unitNumber: "RR-002", plate: "TEST002", vinLast6: "123456", pickupDate: "2026-05-01", pickupTime: "09:30", pickupLocation: "Shop", note: null, bookedBy: null, createdAt: "2026-04-20T15:00:00Z", status: "reserved", depositRequired: true, depositAmount: 50, depositStatus: "paid", depositPaymentId: "p1", weeklyRate: 350 } as ReservationRow,
];

describe("rows open the record over their own tab", () => {
  it("an Active row links to view=active, not view=past (Completed)", () => {
    const html = render(createElement(ActiveRentalsPanel, { previewRows: active }));
    assert.match(html, /data-row-href="\/admin\?tab=bookings&amp;view=active&amp;id=r1&amp;detail=open"/);
    assert.doesNotMatch(html, /view=past/);
  });

  it("a Reserved row links to view=reserved, not view=past (Completed)", () => {
    const html = render(createElement(ReservationsPanel, { previewRows: reserved, canManage: false }));
    assert.match(html, /data-row-href="\/admin\?tab=bookings&amp;view=reserved&amp;id=res1&amp;detail=open"/);
    assert.doesNotMatch(html, /view=past/);
  });

  it("rows push a history entry the close can step back over", () => {
    for (const file of ["ActiveRentalsPanel", "ReservationsPanel"]) {
      const src = readFileSync(new URL("../src/components/admin/" + file + ".tsx", import.meta.url), "utf8");
      assert.match(src, /state: BOOKING_FROM_LIST_STATE/);
    }
  });
});

describe("the workspace keeps the origin tab under the record", () => {
  const tabs = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>([A-Za-z]+)/g)].map((m) => m[1]);

  it("view=active with a record: Active stays selected and the record shows over it", () => {
    const html = render(createElement(BookingsWorkspace, { view: "active", detail: "open", openId: "r1", canViewBoard: true, canManageReservations: true }));
    assert.deepEqual(tabs(html), ["Active"]);
    assert.match(html, /aria-label="Close"/);
  });

  it("view=reserved with detail=open: Reserved stays selected and the record shows over it", () => {
    const html = render(createElement(BookingsWorkspace, { view: "reserved", detail: "open", openId: "res1", canViewBoard: true, canManageReservations: true }));
    assert.deepEqual(tabs(html), ["Reserved"]);
    assert.match(html, /aria-label="Close"/);
  });

  it("a bare view=reserved&id (Driver links) still only focuses the row, no record", () => {
    const html = render(createElement(BookingsWorkspace, { view: "reserved", openId: "res1", canViewBoard: true, canManageReservations: true }));
    assert.deepEqual(tabs(html), ["Reserved"]);
    assert.doesNotMatch(html, /aria-label="Close"/);
  });
});

describe("where a record closes to", () => {
  it("record host by tab", () => {
    assert.equal(ws.bookingRecordHost({ view: "active", openId: "x" }), "overlay");
    assert.equal(ws.bookingRecordHost({ view: "reserved", openId: "x", detail: "open" }), "overlay");
    assert.equal(ws.bookingRecordHost({ view: "reserved", openId: "x" }), "none");
    assert.equal(ws.bookingRecordHost({ view: "completed", openId: "x" }), "list");
    assert.equal(ws.bookingRecordHost({ view: "cancelled", openId: "x" }), "list");
    assert.equal(ws.bookingRecordHost({ view: "active", openId: null }), "none");
  });

  it("closing over a tab returns that tab's URL; Active is the default and stays out", () => {
    assert.deepEqual(ws.bookingsTabSearch("active"), { tab: "bookings" });
    assert.deepEqual(ws.bookingsTabSearch("reserved"), { tab: "bookings", view: "reserved" });
    assert.deepEqual(ws.bookingRowSearch("active", "r1"), { tab: "bookings", view: "active", id: "r1", detail: "open" });
  });

  it("a tab-neutral deep link (?view=past&id=) closes to the booking's own tab", () => {
    assert.equal(ws.isTabNeutralRecordLink("past"), true);
    assert.equal(ws.isTabNeutralRecordLink(undefined), true);
    assert.equal(ws.isTabNeutralRecordLink("all"), true);
    assert.equal(ws.isTabNeutralRecordLink("completed"), false);
    assert.equal(ws.isTabNeutralRecordLink("cancelled"), false);
    const board = { canViewBoard: true };
    assert.equal(ws.bookingsViewForPhase("active", board), "active");
    assert.equal(ws.bookingsViewForPhase("reserved", board), "reserved");
    assert.equal(ws.bookingsViewForPhase("completed", board), "completed");
    assert.equal(ws.bookingsViewForPhase("cancelled", board), "cancelled");
    assert.equal(ws.bookingsViewForPhase("swap", board), "cancelled");
    assert.equal(ws.bookingsViewForPhase(undefined, board), "completed");
    assert.equal(ws.bookingsViewForPhase("active", { canViewBoard: false }), "completed");
  });

  it("old deep links still open the record over Completed", () => {
    assert.equal(ws.parseBookingsView("past", { canViewBoard: true, openId: "x" }), "completed");
    assert.equal(ws.parseBookingsView(undefined, { canViewBoard: true, openId: "x" }), "completed");
  });
});

/**
 * Bookings Driver column (after the "#" row number): clicking the renter name opens that renter's profile
 * (/admin?tab=drivers&id=<application id>), the same place the underlined name in the
 * Vehicle cell opens, without also opening the booking row. Covers Reserved, Active,
 * Completed and Cancelled. Also checks the Active Due column shows one Owes line
 * when tolls are owed.
 *
 * Portable: renders with react-dom/server (renderToStaticMarkup) like the other
 * scripts/*.test.tsx files, and captures each rendered button's props through
 * react/jsx-runtime so the real onClick handlers can be invoked without a DOM.
 * Run: bun test scripts/bookings-driver-click.test.tsx
 */
import { mock } from "bun:test";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as realRouter from "@tanstack/react-router";
import * as realStart from "@tanstack/react-start";
import * as jsxRuntime from "react/jsx-runtime";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const navigations: any[] = [];
mock.module("@tanstack/react-router", () => ({
  ...realRouter,
  useNavigate: () => (opts: any) => {
    navigations.push(opts);
  },
  Link: ({ children, className }: { children?: ReactNode; className?: string }) =>
    createElement("a", { className }, children),
}));
mock.module("@tanstack/react-start", () => ({ ...realStart, useServerFn: () => async () => ({ rows: [] }) }));

type Captured = { type: unknown; props: any };
const captured: Captured[] = [];
const wrap = (fn: any) => (type: any, props: any, key: any) => {
  if (type === "button" && props) captured.push({ type, props });
  return fn(type, props, key);
};
mock.module("react/jsx-runtime", () => ({ ...jsxRuntime, jsx: wrap(jsxRuntime.jsx), jsxs: wrap(jsxRuntime.jsxs) }));

const { ReservationsPanel } = await import("../src/components/admin/ReservationsPanel.tsx");
const { ActiveRentalsPanel } = await import("../src/components/admin/ActiveRentalsPanel.tsx");
const { BookingsPanel } = await import("../src/components/admin/BookingsPanel.tsx");
const { DriverProfileName } = await import("../src/components/admin/VehicleRenterCell.tsx");

const reserved: any[] = [{ id: "r1", applicationId: "app-res", driverUserId: "u1", driverName: "Dana Rivers", vehicleId: "v1", vehicleLabel: "2013 Ford Fusion", unitNumber: "RR-001", plate: "ABC1234", vinLast6: "004352", pickupDate: "2026-05-01", pickupTime: "09:30", pickupLocation: "Shop", note: null, bookedBy: null, createdAt: "2026-04-20T15:00:00Z", status: "reserved", depositRequired: true, depositAmount: 50, depositStatus: "paid", depositPaymentId: "p1", weeklyRate: 350 }];
const baseActive = { driverId: "u1", vehicleId: "v1", vehicleLabel: "2014 Ford Taurus", vehicleVinLast6: "004352", vehicleUnit: "RR-001", startDate: "2026-10-15", weeksIn: 10, weeklyRate: 350, nextPaymentDue: "2026-12-31", overdueDays: 0, lastPaymentStatus: "paid", lastPaymentViaStripe: false, paymentsLoaded: true, openIssues: 0, openIncidents: 0, documentsExpiring: false, driverRevenue: 4278 };
const active: any[] = [
  { ...baseActive, id: "a1", driverName: "Damon T Sykes", applicationId: "app-damon", rentOwed: 403.02, owedNow: 403.02, owedByKind: { rent: 0, fee: 0, toll: 403.02, other: 0 }, owedBreakdown: "Tolls $403.02" },
  { ...baseActive, id: "a2", driverName: "Adam Waez", applicationId: "app-adam", rentOwed: 0, owedNow: 0, renterTags: { rentalNumber: 2, swaps: [], pastRentals: [] } },
  { ...baseActive, id: "a3", driverName: "Mixed Renter", applicationId: "app-mixed", rentOwed: 553.02, owedNow: 553.02, owedByKind: { rent: 150, fee: 0, toll: 403.02, other: 0 }, owedBreakdown: "Rent $150 · Tolls $403.02" },
];
function booking(id: string, name: string, phase: string): any {
  return { id, source: "rental", status: phase, openEnded: false, applicationId: `app-${id}`, driverUserId: id, vehicleId: id, unitNumber: "RR-001", plate: "ABC1234", vinLast6: "004352", balanceDue: 0, driverRevenue: 1234.5, driverName: name, driverEmail: `${id}@example.com`, vehicleLabel: "2013 Ford Fusion", phase, startDate: "2026-05-01", endDate: "2026-08-01", weeklyRate: 350, lengthLabel: "13 Weeks" };
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function render(node: any): string {
  captured.length = 0;
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, node));
}

/** Invoke a captured button's real onClick and report whether it stopped propagation. */
function click(props: any): { stopped: boolean } {
  assert.equal(typeof props.onClick, "function", "button has an onClick handler");
  let stopped = false;
  props.onClick({ stopPropagation() { stopped = true; }, preventDefault() {}, target: null, currentTarget: null });
  return { stopped };
}

function driverNameButtons(name: string): any[] {
  return captured
    .filter((c) => c.props["data-testid"] === "bookings-driver-name" && c.props.children === name)
    .map((c) => c.props);
}

function profileNavs() {
  return navigations.filter((n) => n?.search?.tab === "drivers");
}

/** The <tr ...marker...> ... </tr> slice of the markup. */
function rowHtml(html: string, marker: string): string {
  const at = html.indexOf(marker);
  assert.ok(at >= 0, `row ${marker} rendered`);
  const start = html.lastIndexOf("<tr", at);
  const end = html.indexOf("</tr>", at);
  return html.slice(start, end);
}

/** Driver <td> of a row slice: the first cell after the "#" row-number cell. */
function firstCell(row: string): string {
  let start = row.indexOf("<td");
  const first = row.slice(start, row.indexOf("</td>", start));
  if (first.includes('data-testid="booking-row-number"')) start = row.indexOf("<td", start + 3);
  return row.slice(start, row.indexOf("</td>", start));
}

function assertNameButton(cell: string, name: string, id: string) {
  const re = new RegExp(`<button type="button" data-no-row-click="true" data-testid="bookings-driver-name" data-driver-id="${id}"[^>]*>${name}</button>`);
  assert.match(cell, re, `${name} in the Driver column is a profile button`);
}

function assertOpensProfile(props: any, id: string) {
  navigations.length = 0;
  const { stopped } = click(props);
  assert.equal(stopped, true, "click stops propagation so the row does not also open");
  assert.deepEqual(profileNavs(), [{ to: "/admin", search: { tab: "drivers", id } }]);
  assert.equal(navigations.length, 1, "only the profile navigation happened");
}

beforeEach(() => {
  navigations.length = 0;
});

describe("DriverProfileName", () => {
  it("renders a button that stops propagation and opens /admin?tab=drivers&id=...", () => {
    const html = render(createElement(DriverProfileName, { name: "Dana Rivers", renterId: "app-res" }));
    assertNameButton(html, "Dana Rivers", "app-res");
    const [btn] = driverNameButtons("Dana Rivers");
    assert.ok(btn, "button props captured");
    assertOpensProfile(btn, "app-res");
  });

  it("renders plain text when there is no renter id", () => {
    const html = render(createElement(DriverProfileName, { name: "No Link", renterId: null }));
    assert.doesNotMatch(html, /<button/);
    assert.match(html, /No Link/);
  });
});

describe("Bookings Driver column name opens the renter profile", () => {
  it("Reserved", () => {
    const html = render(createElement(ReservationsPanel, { canManage: true, previewRows: reserved } as any));
    assertNameButton(firstCell(rowHtml(html, 'data-testid="reserved-row"')), "Dana Rivers", "app-res");
    const buttons = driverNameButtons("Dana Rivers");
    assert.ok(buttons.length >= 1);
    for (const b of buttons) assertOpensProfile(b, "app-res");
  });

  it("Active, and the 2nd Rental badge stays unlinked", () => {
    const html = render(createElement(ActiveRentalsPanel, { previewRows: active } as any));
    const rows = html.split('data-testid="active-rental-row"').slice(1).map((part) => part.slice(0, part.indexOf("</tr>")));
    assert.equal(rows.length, 3);
    assertNameButton(firstCell("<tr " + rows[0]), "Damon T Sykes", "app-damon");
    assertNameButton(firstCell("<tr " + rows[1]), "Adam Waez", "app-adam");
    const adamButton = firstCell("<tr " + rows[1]).match(/<button[^>]*data-testid="bookings-driver-name"[\s\S]*?<\/button>/)?.[0] ?? "";
    assert.doesNotMatch(adamButton, /renter-tags/, "badges are not inside the name button");
    for (const b of driverNameButtons("Damon T Sykes")) assertOpensProfile(b, "app-damon");
    const adam = driverNameButtons("Adam Waez");
    assert.ok(adam.length >= 1);
    for (const b of adam) assertOpensProfile(b, "app-adam");
  });

  for (const [scope, id, name] of [["completed", "c1", "Cora Done"], ["cancelled", "x1", "Jordan Hale"]] as const) {
    it(`${scope} table and mobile card`, () => {
      const html = render(createElement(BookingsPanel, { scope, previewRows: [booking(id, name, scope)] } as any));
      assertNameButton(firstCell(rowHtml(html, `data-booking="${id}"`)), name, `app-${id}`);
      const cardAt = html.indexOf(`data-booking-card="${id}"`);
      assert.ok(cardAt >= 0, "mobile card rendered");
      assert.match(html.slice(cardAt), new RegExp(`data-testid="bookings-driver-name" data-driver-id="app-${id}"[^>]*>${name}</button>`), "mobile card name is a profile button");
      const buttons = driverNameButtons(name);
      assert.equal(buttons.length, 2, "table row and mobile card both render the name button");
      for (const b of buttons) assertOpensProfile(b, `app-${id}`);
    });
  }

  it("matches the Vehicle cell renter link destination", () => {
    render(createElement(ActiveRentalsPanel, { previewRows: active } as any));
    const vehicleButtons = captured.filter(
      (c) => !c.props["data-testid"] && typeof c.props.className === "string" && c.props.className.includes("underline") && c.props.children === "Damon T Sykes",
    );
    assert.ok(vehicleButtons.length >= 1, "Vehicle cell renter link rendered");
    navigations.length = 0;
    click(vehicleButtons[0].props);
    const fromVehicle = profileNavs();
    assert.equal(fromVehicle.length, 1);
    const [driverBtn] = driverNameButtons("Damon T Sykes");
    navigations.length = 0;
    click(driverBtn);
    assert.deepEqual(profileNavs(), fromVehicle);
    assert.deepEqual(fromVehicle[0], { to: "/admin", search: { tab: "drivers", id: "app-damon" } });
  });
});

describe("Active Due column shows one Owes line when tolls are owed", () => {
  it("tolls only and mixed balances do not repeat the amount on a second line", () => {
    const html = render(createElement(ActiveRentalsPanel, { previewRows: active } as any));
    const rows = html.split('data-testid="active-rental-row"').slice(1).map((part) => part.slice(0, part.indexOf("</tr>")));
    const owed = (row: string) => row.match(/data-testid="rent-owed"[^>]*>([^<]*)</)?.[1];
    assert.equal(owed(rows[0]), "Owes $403.02 (Tolls)");
    assert.doesNotMatch(rows[0], /data-testid="owed-breakdown"/);
    assert.equal(owed(rows[2]), "Owes $553.02 ($403.02 tolls)");
    assert.doesNotMatch(rows[2], /data-testid="owed-breakdown"/);
  });
});

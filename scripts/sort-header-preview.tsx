/**
 * Fixture-only markup for the sortable header screenshots.
 * No hosted reads. Writes HTML only when SORT_PREVIEW_DIR is set:
 * SORT_PREVIEW_DIR=/tmp/sort-headers bun test ./scripts/sort-header-preview.tsx
 */
import { describe, expect, mock, test } from "bun:test";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdirSync, writeFileSync } from "node:fs";
import * as realRouter from "@tanstack/react-router";
import * as realStart from "@tanstack/react-start";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { etDateISO, weeksIn, type ActiveRentalRow } from "../src/lib/active-rentals";
import type { BookingRow } from "../src/lib/bookings-list";
import type { ReservationRow } from "../src/lib/reservations";
import { rentalLengthLabel } from "../src/lib/swap-ended-rental";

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
const { DriversPanel } = await import("../src/components/admin/DriversPanel.tsx");

const today = etDateISO();

function reserved(partial: {
  id: string;
  driverName: string;
  createdAt: string;
  pickupDate: string;
  pickupTime: string | null;
  unitNumber: string;
  vehicleLabel: string;
  plate: string;
  weeklyRate: number;
}): ReservationRow {
  return {
    applicationId: partial.id,
    driverUserId: partial.id,
    vehicleId: partial.id,
    vinLast6: "004352",
    pickupLocation: "Shop",
    note: null,
    bookedBy: null,
    status: "reserved",
    depositRequired: true,
    depositAmount: 50,
    depositStatus: "paid",
    depositPaymentId: partial.id,
    ...partial,
  };
}

const reservedRows: ReservationRow[] = [
  reserved({ id: "bea", driverName: "Bea Nguyen", createdAt: "2026-11-20T16:00:00Z", pickupDate: "2026-11-28", pickupTime: "11:00", unitNumber: "14", vehicleLabel: "2018 Nissan Altima", plate: "ALT4418", weeklyRate: 325 }),
  reserved({ id: "amina", driverName: "Amina Cole", createdAt: "2026-06-01T15:00:00Z", pickupDate: "2026-12-04", pickupTime: "09:30", unitNumber: "3", vehicleLabel: "2016 Toyota Camry", plate: "CAM1603", weeklyRate: 350 }),
  reserved({ id: "jordan", driverName: "Jordan Hale", createdAt: "2026-10-01T15:00:00Z", pickupDate: "2026-11-30", pickupTime: null, unitNumber: "21", vehicleLabel: "2015 Honda Accord", plate: "ACC1521", weeklyRate: 300 }),
  reserved({ id: "luis", driverName: "Luis Ortega", createdAt: "2026-09-15T15:00:00Z", pickupDate: "2026-12-12", pickupTime: "14:00", unitNumber: "8", vehicleLabel: "2017 Hyundai Elantra", plate: "ELN1708", weeklyRate: 280 }),
];

function active(partial: { id: string; driverName: string; startDate: string; unit: string; vehicleLabel: string; weeklyRate: number; overdueDays?: number }): ActiveRentalRow {
  return {
    id: partial.id,
    driverId: partial.id,
    driverName: partial.driverName,
    applicationId: partial.id,
    vehicleId: partial.id,
    vehicleLabel: partial.vehicleLabel,
    vehicleVinLast6: "118204",
    vehicleUnit: partial.unit,
    startDate: partial.startDate,
    weeksIn: weeksIn(partial.startDate, today),
    weeklyRate: partial.weeklyRate,
    nextPaymentDue: "2026-12-01",
    overdueDays: partial.overdueDays ?? 0,
    lastPaymentStatus: "paid",
    lastPaymentViaStripe: false,
    paymentsLoaded: true,
    openIssues: 0,
    openIncidents: 0,
    documentsExpiring: false,
    rentOwed: 0,
  };
}

const activeRows: ActiveRentalRow[] = [
  active({ id: "bea", driverName: "Bea Nguyen", startDate: "2026-11-10", unit: "14", vehicleLabel: "2018 Nissan Altima", weeklyRate: 325 }),
  active({ id: "amina", driverName: "Amina Cole", startDate: "2026-03-02", unit: "3", vehicleLabel: "2016 Toyota Camry", weeklyRate: 350, overdueDays: 9 }),
  active({ id: "luis", driverName: "Luis Ortega", startDate: "2026-07-20", unit: "8", vehicleLabel: "2017 Hyundai Elantra", weeklyRate: 280 }),
];

function booking(partial: { id: string; driverName: string; startDate: string; endDate: string; unitNumber: string; vehicleLabel: string; weeklyRate: number }): BookingRow {
  return {
    source: "rental",
    status: "completed",
    phase: "completed",
    openEnded: false,
    applicationId: partial.id,
    driverUserId: partial.id,
    driverEmail: `${partial.id}@example.com`,
    vehicleId: partial.id,
    plate: "ABC1234",
    vinLast6: "004352",
    balanceDue: 0,
    lengthLabel: rentalLengthLabel(partial.startDate, partial.endDate),
    ...partial,
  };
}

const bookingRows: BookingRow[] = [
  booking({ id: "bea", driverName: "Bea Nguyen", startDate: "2026-11-01", endDate: "2026-11-02", unitNumber: "14", vehicleLabel: "2018 Nissan Altima", weeklyRate: 325 }),
  booking({ id: "amina", driverName: "Amina Cole", startDate: "2026-01-01", endDate: "2026-04-01", unitNumber: "3", vehicleLabel: "2016 Toyota Camry", weeklyRate: 350 }),
  booking({ id: "luis", driverName: "Luis Ortega", startDate: "2026-06-01", endDate: "2026-06-15", unitNumber: "8", vehicleLabel: "2017 Hyundai Elantra", weeklyRate: 280 }),
];

const drivers = [
  { id: "a1", full_name: "Dana Rivers", email: "dana@example.com", phone: "5551230001", status: "active", created_at: "2026-11-01T12:00:00Z", primary_application_id: null, city: "Newark", state: "NJ" },
  { id: "a2", full_name: "Sam Lee", email: "sam@example.com", phone: "5551230002", status: "approved", created_at: "2026-11-10T12:00:00Z", primary_application_id: null, city: "Jersey City", state: "NJ" },
  { id: "a3", full_name: "Amina Cole", email: "amina@example.com", phone: "5551230003", status: "submitted", created_at: "2026-10-02T12:00:00Z", primary_application_id: null, city: "Elizabeth", state: "NJ" },
];

const client = new QueryClient();
const wrap = (node: ReactElement) => createElement(QueryClientProvider, { client }, node);

const pages: Record<string, ReactElement> = {
  reservations: wrap(createElement(ReservationsPanel, { canManage: true, previewRows: reservedRows })),
  "reservations-sorted": wrap(createElement(ReservationsPanel, { canManage: true, previewRows: reservedRows, previewColumnSort: { key: "driver", dir: "asc" } })),
  "active-rentals": wrap(createElement(ActiveRentalsPanel, { previewRows: activeRows })),
  bookings: wrap(createElement(BookingsPanel, { scope: "completed", previewRows: bookingRows })),
  drivers: wrap(createElement(DriversPanel, { previewDrivers: drivers as never, isManager: true })),
};

const css = process.env.SORT_PREVIEW_CSS ?? "";
const rendered = Object.fromEntries(Object.entries(pages).map(([name, node]) => [name, renderToStaticMarkup(node)]));

describe("sortable header fixtures", () => {
  test("real panels render an up/down header, and one column starts sorted", () => {
    for (const [name, body] of Object.entries(rendered)) {
      expect(body).toContain("<button");
      expect(body).toContain("aria-sort=");
      if (name === "reservations-sorted") expect(body).toContain('aria-sort="ascending"');
      else expect(body).not.toContain('aria-sort="ascending"');
    }
    expect(rendered.reservations.indexOf("Bea Nguyen")).toBeLessThan(rendered.reservations.indexOf("Amina Cole"));
    expect(rendered["reservations-sorted"].indexOf("Amina Cole")).toBeLessThan(rendered["reservations-sorted"].indexOf("Bea Nguyen"));
    expect(rendered["reservations-sorted"].indexOf("Amina Cole")).toBeLessThan(rendered["reservations-sorted"].indexOf("Jordan Hale"));
    expect(rendered["reservations-sorted"].indexOf("Jordan Hale")).toBeLessThan(rendered["reservations-sorted"].indexOf("Luis Ortega"));
  });
});

if (process.env.SORT_PREVIEW_DIR) {
  const outDir = process.env.SORT_PREVIEW_DIR;
  mkdirSync(outDir, { recursive: true });
  for (const [name, body] of Object.entries(rendered)) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>${css ? `<link rel="stylesheet" href="${css}">` : ""}</head><body class="bg-[#F6F6F7]"><div class="mx-auto max-w-6xl p-6">${body}</div></body></html>`;
    writeFileSync(`${outDir}/${name}.html`, html);
  }
}

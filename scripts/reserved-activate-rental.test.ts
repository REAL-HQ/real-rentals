// Bookings > Reserved: the row menu offers Activate Rental (Dec 7, 2026).
// It opens the profile's existing dialog; nothing new is decided or written.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { reservationCanActivate } from "../src/lib/reservations";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const panel = read("src/components/admin/ReservationsPanel.tsx");
const wrapper = read("src/components/admin/ReservationActivateDialog.tsx");

describe("who sees Activate Rental on a Reserved row", () => {
  const row = (status?: string, applicationId: string | null = "app-1") => ({ applicationId, status });

  test("Manager and Owner see it on Reserved and Pending Reservation rows", () => {
    expect(reservationCanActivate(row("reserved"), true)).toBe(true);
    expect(reservationCanActivate(row("pending_reservation"), true)).toBe(true);
    // A row loaded without a status is a plain reservation.
    expect(reservationCanActivate(row(undefined), true)).toBe(true);
  });

  test("a Coordinator never sees it", () => {
    expect(reservationCanActivate(row("reserved"), false)).toBe(false);
    expect(reservationCanActivate(row("pending_reservation"), false)).toBe(false);
  });

  test("not on a row On Hold, and not without the renter's application", () => {
    expect(reservationCanActivate(row("on_hold"), true)).toBe(false);
    expect(reservationCanActivate(row("cancelled"), true)).toBe(false);
    expect(reservationCanActivate(row("reserved", null), true)).toBe(false);
  });
});

describe("wiring", () => {
  test("the menu item uses the rule and opens the dialog for that row", () => {
    expect(panel).toContain("{reservationCanActivate(row, canManage) ? (");
    expect(panel).toContain("<DropdownMenuItem onSelect={() => setActivateRow(row)}>Activate Rental</DropdownMenuItem>");
    // The menu itself is Manager+ only, and the dialog re-checks the rule.
    expect(panel.indexOf("{canManage ? (\n                      <td")).toBeGreaterThan(-1);
    expect(panel).toContain("reservationCanActivate(activateRow, canManage) ? (");
  });

  test("it is the existing dialog on the renter's application and reserved car: no new start path", () => {
    expect(wrapper).toContain('import { ActivateRentalDialog } from "./ActivateRentalDialog";');
    expect(wrapper).toContain("driver={{ id: row.applicationId, full_name: row.driverName, vehicle_id: row.vehicleId }}");
    expect(wrapper).not.toMatch(/activateRental|createServerFn|useServerFn|\.rpc\(|\.insert\(|\.update\(|\.delete\(/);
    expect(panel).not.toMatch(/activateRental\b|activate_rental/);
  });

  test("the Owner flag comes from the staff tier, not from the row", () => {
    expect(read("src/routes/admin.tsx")).toContain('isOwner={tier === "owner"}\n                view={search?.view}');
    expect(read("src/components/admin/BookingsWorkspace.tsx")).toContain('<ReservationsPanel canManage={canManageReservations} isOwner={isOwner} focusRentalId={recordHost === "overlay" ? null : openId} />');
  });
});

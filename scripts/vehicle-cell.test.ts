import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isVehicleUuid, linkedVehicleDisplay, vehicleCardsFromResponse, vehicleCellParts } from "../src/lib/vehicle-cell";

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

describe("vehicleCellParts", () => {
  test("full record", () => {
    const p = vehicleCellParts({ year: 2013, make: "Ford", model: "Fusion", plate: "xlk331", vin: "1FADP3F2XDL123456", unitNumber: "RR-004" });
    expect(p.title).toBe("2013 Ford Fusion");
    expect(p.detailLine).toBe("XLK331 · VIN …123456");
  });
  test("pre-joined label drops unit and plate from the title", () => {
    const p = vehicleCellParts({ label: "Unit RR-004 · 2013 Ford Fusion · XLK331", unitNumber: "RR-004", plate: "XLK331", vinLast6: "123456" });
    expect(p.title).toBe("2013 Ford Fusion");
    expect(p.detailLine).toBe("XLK331 · VIN …123456");
  });
  test("missing plate, VIN and photo never show undefined or stray separators", () => {
    const p = vehicleCellParts({ year: 2020, make: "Kia", model: "Soul" });
    expect(p.detailLine).toBe("—");
    expect(p.plate).toBeNull();
    expect(p.vinLast6).toBeNull();
    expect(vehicleCellParts(null).title).toBe("Vehicle Not Listed");
    expect(vehicleCellParts({ unitNumber: "RR-9" }).title).toBe("Unit RR-9");
    expect(vehicleCellParts({ unitNumber: "RR-9" }).detailLine).toBe("—");
  });
  test("short VIN is kept whole, full VIN never leaves", () => {
    expect(vehicleCellParts({ vin: "ABC" }).vinLast6).toBe("ABC");
    expect(vehicleCellParts({ vin: "1FADP3F2XDL123456" }).detailLine).not.toContain("1FADP3");
  });
});

describe("shared cell is used in every list", () => {
  const users: Array<[string, string]> = [
    ["BookingsPanel (Past/All)", "components/admin/BookingsPanel.tsx"],
    ["ReservationsPanel (Reserved)", "components/admin/ReservationsPanel.tsx"],
    ["ActiveRentalsPanel", "components/admin/ActiveRentalsPanel.tsx"],
    ["DriversPanel profile card", "components/admin/DriversPanel.tsx"],
    ["PaymentsPanel", "components/admin/PaymentsPanel.tsx"],
    ["ExpensesPanel", "components/admin/ExpensesPanel.tsx"],
    ["DriverIssuesPanel", "components/admin/DriverIssuesPanel.tsx"],
    ["FleetServiceCenter", "components/admin/FleetServiceCenter.tsx"],
    ["FleetInboxPanel", "components/admin/FleetInboxPanel.tsx"],
    ["OverviewPanel", "components/admin/OverviewPanel.tsx"],
    ["ChargesPanel", "components/admin/ChargesPanel.tsx"],
    ["IncidentsPanel", "components/admin/IncidentsPanel.tsx"],
    ["FleetAvailability", "components/admin/FleetAvailability.tsx"],
    ["RenterReimbursements", "components/admin/RenterReimbursements.tsx"],
    ["RenewalsDue", "components/admin/RenewalsDue.tsx"],
    ["MaintenanceDue", "components/admin/MaintenanceDue.tsx"],
    ["MaintenanceSchedules", "components/admin/MaintenanceSchedules.tsx"],
    ["OwnerPnlPanel By Vehicle", "components/admin/OwnerPnlPanel.tsx"],
    ["VehiclesPanel", "components/admin/VehiclesPanel.tsx"],
    ["IncidentBoard", "components/admin/IncidentBoard.tsx"],
    ["PhotoStudioFleet", "components/admin/PhotoStudioFleet.tsx"],
    ["MaintenancePanel", "components/admin/MaintenancePanel.tsx"],
    ["InspectionsPanel", "components/admin/InspectionsPanel.tsx"],
    ["AdminGlobalSearch", "components/admin/AdminGlobalSearch.tsx"],
    ["RevenueLedger", "components/admin/accounting/RevenueLedger.tsx"],
    ["ExpenseLedger", "components/admin/accounting/ExpenseLedger.tsx"],
    ["FleetPerformancePanel", "components/admin/accounting/FleetPerformancePanel.tsx"],
    ["PricingPanel", "components/admin/accounting/PricingPanel.tsx"],
    ["VehiclesCalendar", "components/admin/VehiclesCalendar.tsx"],
    ["VehicleTurnaround", "components/admin/VehicleTurnaround.tsx"],
    ["TollsTickets", "components/admin/TollsTickets.tsx"],
    ["DepositLedgerPanel", "components/admin/DepositLedgerPanel.tsx"],
    ["DepositsLedgerPanel", "components/admin/DepositsLedgerPanel.tsx"],
    ["Driver My Rentals", "routes/portal.tsx"],
    ["Driver Staff Photos", "components/portal/DriverStaffPhotos.tsx"],
  ];
  for (const [name, file] of users) test(name, () => expect(src(file)).toMatch(/(Linked)?VehicleCell/));

  test("bookings list query carries VIN and photo", () => {
    const f = src("lib/bookings.functions.ts");
    expect(f).toContain('"id,unit_number,year,make,model,license_plate,vin"');
    expect(f).toContain("loadVehicleThumbnailPaths");
  });
  test("active rentals query carries VIN", () => {
    expect(src("lib/active-rentals.functions.ts")).toContain("license_plate,vin,plate_expires_on");
  });
  test("thumbnail click does not open the row", () => {
    expect(src("components/admin/VehicleCell.tsx")).toContain("e.stopPropagation()");
  });
  test("the enlarged photo title and plate open the vehicle and close the popup", () => {
    const cell = src("components/admin/VehicleCell.tsx");
    expect(cell).toContain('data-testid="vehicle-photo-title"');
    expect(cell).toContain('data-testid="vehicle-photo-plate"');
    expect(cell).toContain('tab: "vehicles"');
    expect(cell).toContain("setOpen(false)");
    expect(src("components/admin/ReservationsPanel.tsx")).toContain("vehicleId={row.vehicleId}");
  });
  test("Owner P&L uses the shared two-line Vehicle cell, not a one-line label", () => {
    const panel = src("components/admin/OwnerPnlPanel.tsx");
    expect(panel).toContain("LinkedVehicleCell");
    expect(panel).toContain("plate: row.plate");
    expect(panel).toContain("vinLast6: row.vinLast6");
    expect(panel).toContain("thumbnailPath={row.thumbnailPath ?? null}");
    expect(panel).not.toContain("thumbOnly");
    expect(panel).not.toContain("<span>{row.label}</span>");
    expect(panel).toContain('<SortHead label="Vehicle"');
    expect(panel).toContain('label: "By Vehicle"');
    expect(panel).not.toContain('label: "By Car"');
  });
  test("accounting and list sources carry plate, VIN and photo onto the cell", () => {
    expect(src("lib/owner-pnl.server.ts")).toContain('"id,year,make,model,license_plate,vin"');
    expect(src("lib/owner-pnl.server.ts")).toContain("loadVehicleThumbnailPaths");
    expect(src("lib/owner-pnl-range.ts")).toContain("vinLast6: vinLast6(vehicle?.vin) || null");
    expect(src("components/admin/ExpensesPanel.tsx")).toContain("plate: r.license_plate");
    expect(src("components/admin/PhotoStudioFleet.tsx")).toContain("plate: row.plate");
    expect(src("components/admin/AdminGlobalSearch.tsx")).toContain("vinLast6: result.vinLast6");
    expect(src("components/admin/InspectionsPanel.tsx")).toContain("plate: v.license_plate");
    expect(src("components/admin/accounting/ExpenseLedger.tsx")).toContain("plate: r.vehicle_plate");
    expect(src("components/admin/accounting/ExpenseDetailsModal.tsx")).toContain("vin: row.vehicle_vin");
  });
  test("a failed card read does not reject the whole list batch", () => {
    const cell = src("components/admin/VehicleCell.tsx");
    expect(cell).toContain("w.resolve(null)");
    expect(cell).toContain("isVehicleUuid(vehicleId)");
    expect(cell).toContain("linkedVehicleDisplay(fallback, q.data, thumbnailPath)");
  });
  test("a missing VIN shows only the plate", () => {
    expect(vehicleCellParts({ year: 2018, make: "Ford", model: "Fusion", plate: "CZO8DA" }).detailLine).toBe("CZO8DA");
  });
  test("Vehicles list, manager P&L and pickers share the same cell parts", () => {
    const vehicles = src("components/admin/VehiclesPanel.tsx");
    expect(vehicles).toContain("<VehicleListCell");
    expect(vehicles).toContain("<VehicleCell");
    expect(vehicles).not.toContain('<th className="px-3 py-2 font-medium">Photo</th>');
    expect(src("components/admin/ExpensesPanel.tsx")).toContain("<LinkedVehicleCell vehicleId={r.vehicle_id}");
    expect(src("components/admin/VehicleCombobox.tsx")).toContain("vehicleCellParts");
    expect(src("lib/accounting-nav.ts")).toContain('label: "By Vehicle"');
    expect(src("components/admin/accounting/AccountingPanel.tsx")).toContain('recordCount(');
    expect(src("components/admin/accounting/AccountingPanel.tsx")).toContain(', "Vehicle", "Vehicles")');
    expect(src("components/admin/accounting/AccountingFiltersForm.tsx")).toContain('noneLabel="All Vehicles"');
    expect(src("components/admin/accounting/RevenueLedger.tsx")).toContain("No Vehicle");
    expect(src("components/admin/accounting/labels.ts")).toContain('label: "No Vehicle"');
  });
  test("the shared cell is the 4:3 rounded thumbnail, regular title, muted plate and VIN", () => {
    const cell = src("components/admin/VehicleCell.tsx");
    const thumb = src("components/Thumbnail.tsx");
    expect(cell).toContain("THUMBNAIL_FRAME_CLASS");
    expect(cell).toContain("THUMBNAIL_IMAGE_CLASS");
    expect(thumb).toContain("aspect-[4/3]");
    expect(thumb).toContain("rounded-lg");
    expect(thumb).toContain("object-cover");
    expect(cell).not.toContain("rounded-full");
    expect(cell).toContain('text-[16px] font-normal leading-tight text-[#111114]');
    expect(cell).toContain('text-[13px] leading-tight text-[#8A8A93]');
    expect(cell).not.toContain("h-8 w-11");
    expect(cell).not.toContain("font-medium leading-tight");
  });
  test("a joined unit label still titles the year make model", () => {
    expect(vehicleCellParts({ label: "Unit RR-004 · 2013 Ford Fusion · XLK331" }).title).toBe("2013 Ford Fusion");
    expect(vehicleCellParts({ label: "Unit RR-004 · 2013 Ford Fusion · XLK331" }).detailLine).toBe("XLK331");
  });
  test("card endpoint is staff only and returns no full VIN", () => {
    const f = src("lib/vehicle-cards.functions.ts");
    expect(f).toContain("requireStaff");
    expect(f).not.toMatch(/vin:\s/);
  });
});

describe("a known plate, VIN and photo never collapse to a dash", () => {
  const row = {
    year: 2018,
    make: "Ford",
    model: "Fusion",
    plate: "CZO8DA",
    vinLast6: "171975",
    thumbnailPath: "vehicles/x/front.jpg",
    label: "2018 Ford Fusion · CZO8DA",
  };
  test("vehicleCellParts keeps plate and VIN when the row already has them", () => {
    const parts = vehicleCellParts(row);
    expect(parts.detailLine).not.toBe("—");
    expect(parts.detailLine).toBe("CZO8DA · VIN …171975");
    expect(parts.title).toBe("2018 Ford Fusion");
  });
  test("a pending or failed card fetch still shows plate, VIN and the photo path", () => {
    const shown = linkedVehicleDisplay(row, null, row.thumbnailPath);
    expect(shown.parts.detailLine).not.toBe("—");
    expect(shown.parts.detailLine).toBe("CZO8DA · VIN …171975");
    expect(shown.thumbnailPath).toBe("vehicles/x/front.jpg");
  });
  test("a joined P&L label still yields the plate when fields were omitted", () => {
    const parts = vehicleCellParts({ label: "2018 Ford Fusion · CZO8DA" });
    expect(parts.title).toBe("2018 Ford Fusion");
    expect(parts.detailLine).not.toBe("—");
    expect(parts.detailLine).toBe("CZO8DA");
  });
  test("card responses unwrap whether they are an array or { data }", () => {
    expect(vehicleCardsFromResponse([{ id: "a" }])).toEqual([{ id: "a" }]);
    expect(vehicleCardsFromResponse({ data: [{ id: "b" }] })).toEqual([{ id: "b" }]);
    expect(vehicleCardsFromResponse(null)).toEqual([]);
    expect(isVehicleUuid("none")).toBe(false);
    expect(isVehicleUuid("080c42a1-6e06-4bfd-91c6-9606ebfca659")).toBe(true);
  });
});

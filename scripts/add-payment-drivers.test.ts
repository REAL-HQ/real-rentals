// Add Payment Driver/Renter picker: Title Case names and live search. Display only.
// Run: bun test scripts/add-payment-drivers.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  driverMatchesQuery,
  filterAddPaymentDrivers,
  noneMatchesDriverQuery,
  sortAddPaymentDrivers,
  titleCaseDriverName,
} from "../src/lib/add-payment-drivers";
import { enumDisplayLabel, formatStatusLabel } from "../src/lib/ui-display-labels";
import { STATUS_MENU_OPTIONS } from "../src/lib/payment-status-rules";

const drivers = [
  { id: "d-richard", full_name: "RICHARD LANE" },
  { id: "d-mary", full_name: "mary Schneider" },
  { id: "d-amy", full_name: "Amy Chen" },
  { id: "d-blank", full_name: "  " },
];

describe("titleCaseDriverName", () => {
  test("ALL CAPS and lowercase names read in Title Case", () => {
    expect(titleCaseDriverName("RICHARD LANE")).toBe("Richard Lane");
    expect(titleCaseDriverName("mary Schneider")).toBe("Mary Schneider");
    expect(titleCaseDriverName("amy chen")).toBe("Amy Chen");
  });
  test("None stays None and mixed-case words are left alone", () => {
    expect(titleCaseDriverName("None")).toBe("None");
    expect(titleCaseDriverName("none")).toBe("None");
    expect(titleCaseDriverName("McDonald")).toBe("McDonald");
    expect(titleCaseDriverName("Mary Schneider")).toBe("Mary Schneider");
  });
  test("blank names read Unnamed Driver", () => {
    expect(titleCaseDriverName("")).toBe("Unnamed Driver");
    expect(titleCaseDriverName(null)).toBe("Unnamed Driver");
  });
});

describe("Add Payment driver search", () => {
  test("sorts Title Cased names alphabetically and keeps stored ids", () => {
    const sorted = sortAddPaymentDrivers(drivers);
    expect(sorted.map((d) => d.id)).toEqual(["d-amy", "d-mary", "d-richard", "d-blank"]);
    expect(sorted.map((d) => titleCaseDriverName(d.full_name))).toEqual([
      "Amy Chen",
      "Mary Schneider",
      "Richard Lane",
      "Unnamed Driver",
    ]);
    expect(drivers[0]?.id).toBe("d-richard");
    expect(drivers[0]?.full_name).toBe("RICHARD LANE");
  });
  test("filters with a case-insensitive substring match", () => {
    expect(filterAddPaymentDrivers(drivers, "lane").map((d) => d.id)).toEqual(["d-richard"]);
    expect(filterAddPaymentDrivers(drivers, "MARY").map((d) => d.id)).toEqual(["d-mary"]);
    expect(filterAddPaymentDrivers(drivers, "schneider").map((d) => d.id)).toEqual(["d-mary"]);
    expect(driverMatchesQuery(drivers[0]!, "RICHARD")).toBe(true);
    expect(filterAddPaymentDrivers(drivers, "zzz")).toEqual([]);
  });
  test("None stays available until the query no longer matches it", () => {
    expect(noneMatchesDriverQuery("")).toBe(true);
    expect(noneMatchesDriverQuery("No")).toBe(true);
    expect(noneMatchesDriverQuery("lane")).toBe(false);
  });
});

describe("Add Payment status labels", () => {
  test("Upcoming is Title Cased while the stored value stays upcoming", () => {
    expect(STATUS_MENU_OPTIONS).toContain("upcoming");
    expect(enumDisplayLabel("upcoming")).toBe("Upcoming");
    expect(formatStatusLabel("upcoming")).toBe("Upcoming");
    for (const status of STATUS_MENU_OPTIONS) {
      const label = formatStatusLabel(status);
      expect(label.charAt(0)).toBe(label.charAt(0).toUpperCase());
      expect(label).not.toBe(status);
    }
  });
});

describe("the Add Payment modal copy", () => {
  const panel = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
  const picker = readFileSync(new URL("../src/components/admin/AddPaymentDriverSelect.tsx", import.meta.url), "utf8");
  test("placeholders, search, and driver names are Title Cased in the modal", () => {
    const form = panel.slice(panel.indexOf("function AddPayment("));
    expect(form).toContain('placeholder="Excessive Cleaning"');
    expect(form).toContain('placeholder="Payment Method (e.g. Card, ACH)"');
    expect(form).toContain("AddPaymentDriverSelect");
    expect(form).toContain("formatStatusLabel(s)");
    expect(form).not.toContain("Excessive cleaning");
    expect(form).not.toContain("Payment method (e.g. Card, ACH)");
    expect(picker).toContain('placeholder="Search Drivers..."');
    expect(picker).toContain("titleCaseDriverName");
    expect(form).not.toContain("<select");
  });
});

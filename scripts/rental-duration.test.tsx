import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { formatRentalDuration, formatRentalDurationDays, formatRentalDurationForRental } from "../src/lib/rental-duration";
import { rentalDurationLabel } from "../src/lib/payments-cashflow";
import { rentalTenureLabel } from "../src/lib/active-rentals";
import { RenterDurationLine } from "../src/components/admin/VehicleRenterCell";

describe("shared rental duration", () => {
  test("days, weeks, half-month parentheses, and years use one vocabulary", () => {
    expect(formatRentalDurationDays(5)).toBe("5 days");
    expect(formatRentalDurationDays(21)).toBe("3 wks");
    expect(formatRentalDurationDays(35)).toBe("5 wks (1 mo)");
    expect(formatRentalDurationDays(42)).toBe("6 wks (1.5 mos)");
    expect(formatRentalDurationDays(63)).toBe("9 wks (2 mos)");
    expect(formatRentalDurationDays(77)).toBe("11 wks (2.5 mos)");
    expect(formatRentalDurationDays(245)).toBe("35 wks (8 mos)");
    expect(formatRentalDurationDays(364 + 63)).toBe("1 yr 2 mos");
  });

  test("Payments and Earnings use the same helper", () => {
    expect(formatRentalDuration("2026-10-16", null, "2026-12-18")).toBe("9 wks (2 mos)");
    expect(rentalDurationLabel("2026-10-16", null, "2026-12-18")).toBe("9 wks (2 mos)");
    expect(rentalTenureLabel("2026-10-16", "2026-12-18")).toBe("9 wks (2 mos)");
    expect(rentalDurationLabel("2026-10-16", null, "2026-12-18")).not.toBe("2 mos");
  });

  test("ended rentals freeze at the return date while active rentals keep counting to today", () => {
    expect(formatRentalDurationForRental({ status: "active", start_date: "2026-10-18", end_date: "2027-01-15" }, "2026-12-20")).toBe("9 wks (2 mos)");
    expect(formatRentalDurationForRental({ status: "closed", start_date: "2026-11-01", end_date: "2026-12-13" }, "2026-12-20")).toBe("6 wks (1.5 mos)");
    expect(formatRentalDurationForRental({ status: "closed", start_date: "2026-11-01", end_date: "2026-12-13" }, "2027-02-01")).toBe("6 wks (1.5 mos)");
  });
});

describe("renter link underline", () => {
  test("only the renter name is underlined", () => {
    const html = renderToStaticMarkup(
      <RenterDurationLine name="Regina Littles" renterId="app-1" duration="6 wks (1.5 mos)" />,
    );
    expect(html).toContain(">Regina Littles</button>");
    expect(html).toContain("underline");
    expect(html).toContain('class="no-underline text-muted-foreground"> · 6 wks (1.5 mos)</span>');
    expect(html).not.toMatch(/<button[^>]*>Regina Littles · 6 wks \(1\.5 mos\)<\/button>/);
  });
});

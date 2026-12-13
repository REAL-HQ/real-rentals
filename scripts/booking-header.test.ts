// Booking popup header: no empty Booking # chip, and dates read like "Dec 15, 2026".
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bookingHeaderDates, showBookingNumberTag } from "@/lib/bookings-list";

describe("booking header dates", () => {
  test("a range reads Dec 15, 2026 \u2013 Dec 22, 2026 with no arrow", () => {
    const s = bookingHeaderDates("2026-12-15", "2026-12-22", "reserved");
    expect(s).toBe("Dec 15, 2026 \u2013 Dec 22, 2026");
    expect(s).not.toContain("\u2192");
  });
  test("no end date shows only the start date, never 'End date not recorded'", () => {
    expect(bookingHeaderDates("2026-12-15", null, "reserved")).toBe("Dec 15, 2026");
    expect(bookingHeaderDates("2026-12-15", null, "completed")).toBe("Dec 15, 2026");
  });
  test("an active open-ended rental still says Open-ended", () => {
    expect(bookingHeaderDates("2026-12-15", null, "active")).toBe("Dec 15, 2026 \u2013 Open-ended");
  });
  test("date-only strings stay on the stored day (no timezone shift)", () => {
    expect(bookingHeaderDates("2026-01-01", "2026-12-31", "reserved")).toBe("Jan 1, 2026 \u2013 Dec 31, 2026");
  });
  test("no em dash in the copy", () => {
    expect(bookingHeaderDates("2026-12-15", "2026-12-22", "reserved")).not.toContain("\u2014");
  });
});

describe("booking number tag", () => {
  test("hidden until the database assigns a number", () => {
    expect(showBookingNumberTag(null)).toBe(false);
    expect(showBookingNumberTag(undefined)).toBe(false);
    expect(showBookingNumberTag(0)).toBe(false);
    expect(showBookingNumberTag(42)).toBe(true);
  });
  test("the header uses both helpers", () => {
    const src = readFileSync("src/components/admin/BookingDetails.tsx", "utf8");
    expect(src).toContain("showBookingNumberTag(persistedNumber(b, \"bookingNumber\"))");
    expect(src).toContain("bookingHeaderDates(b.startDate, b.endDate, b.phase)");
    expect(src).not.toContain("bookingDates(b.startDate");
  });
});

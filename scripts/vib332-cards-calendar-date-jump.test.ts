import { describe, expect, test } from "bun:test";
import { nextPaymentTone, chooseAiListingPhotos } from "../src/lib/vehicle-ai-photo";
import { parseTypedDate } from "../src/components/admin/DateNav";
import { rentDueState, buildRentDueMarkers, buildSegmentDetails } from "../src/lib/vehicles-calendar-details";
import { calendarWindow, buildFleetCalendar } from "../src/lib/vehicles-calendar";
import { readFileSync } from "node:fs";

describe("Next Payment color rule", () => {
  const today = "2027-01-02";
  test("a date before today is overdue (red)", () => {
    expect(nextPaymentTone("2027-01-01", today)).toBe("overdue");
    expect(nextPaymentTone("2026-12-31", today)).toBe("overdue");
  });
  test("a payment due today is not overdue", () => {
    expect(nextPaymentTone(today, today)).toBe("upcoming");
  });
  test("a future date is upcoming (green)", () => {
    expect(nextPaymentTone("2027-01-08", today)).toBe("upcoming");
  });
  test("missing date has no tone", () => {
    expect(nextPaymentTone(null, today)).toBe("none");
  });
});

describe("Rent Due marker state", () => {
  const today = "2027-01-02";
  test("paid is gray regardless of date", () => {
    expect(rentDueState("2026-12-20", today, true)).toBe("paid");
  });
  test("unpaid before today is overdue; today and later are upcoming", () => {
    expect(rentDueState("2027-01-01", today, false)).toBe("overdue");
    expect(rentDueState(today, today, false)).toBe("upcoming");
    expect(rentDueState("2027-01-05", today, false)).toBe("upcoming");
  });
  test("markers include past paid weeks and flag unpaid past weeks", () => {
    const days = Array.from({ length: 28 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 11, 26 + i));
      return d.toISOString().slice(0, 10);
    });
    const rentals = [{ id: "r1", vehicle_id: "v1", status: "active", start_date: "2026-11-27", end_date: null, next_payment_due: "2027-01-08", weekly_rate: 350 }];
    const out = buildRentDueMarkers({ today, days, rentals, payments: [{ rental_id: "r1", type: "rent", status: "paid", due_date: "2027-01-01" }] });
    const byDay = Object.fromEntries(out.map((e) => [days[e.day], e.state]));
    expect(byDay["2027-01-01"]).toBe("paid");
    expect(byDay["2027-01-08"]).toBe("upcoming");
  });
});

describe("AI listing photo choice", () => {
  test("picks the first photo that is AI generated, never an uploaded original", () => {
    const vehicles = [
      { id: "a", photos: ["a/orig.jpg", "a/studio/front.png", "a/studio/side.png"] },
      { id: "b", photos: ["b/orig1.png", "b/orig2.png"] },
    ];
    const media = [
      { vehicle_id: "a", storage_path: "a/orig.jpg", provenance: "uploaded" },
      { vehicle_id: "a", storage_path: "a/studio/front.png", provenance: "ai_generated" },
      { vehicle_id: "b", storage_path: "b/orig1.png", provenance: "uploaded" },
    ];
    const m = chooseAiListingPhotos(vehicles, media);
    expect(m.get("a")).toBe("a/studio/front.png");
    expect(m.has("b")).toBe(false);
  });
});

describe("Fleet calendar bar labels", () => {
  test("booked bar shows renter first name and weekly rate", () => {
    const days = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 11, 26 + i)).toISOString().slice(0, 10));
    const rentals = [{ id: "r1", vehicle_id: "v1", status: "active", start_date: "2026-11-27", end_date: null, weekly_rate: 350, driver_name: "Lisette Ponce" }];
    const cal = buildFleetCalendar({ today: "2027-01-02", from: days[0]!, dayCount: 28, vehicleIds: ["v1"], rentals, downtime: [] });
    const d = buildSegmentDetails({ days, rows: cal.rows, rentals, downtime: [], vehicles: [], fmtDate: (x) => x });
    const seg = d.get("v1")![0]!;
    expect(seg.label).toBe("Lisette · $350/wk");
    expect(seg.title).toContain("Lisette Ponce");
    expect(seg.title).toContain(" – ");
  });
});

describe("Date jump", () => {
  test("parses typed dates", () => {
    expect(parseTypedDate("2027-03-04")).toBe("2027-03-04");
    expect(parseTypedDate("3/4/2027")).toBe("2027-03-04");
    expect(parseTypedDate("3/4/27")).toBe("2027-03-04");
    expect(parseTypedDate("Mar 4 2027")).toBe("2027-03-04");
    expect(parseTypedDate("January 5, 2027")).toBe("2027-01-05");
    expect(parseTypedDate("3/4", 2028)).toBe("2028-03-04");
    expect(parseTypedDate("2/30/2027")).toBeNull();
    expect(parseTypedDate("hello")).toBeNull();
  });
  test("zoom presets size the fleet calendar window", () => {
    expect(calendarWindow("2027-01-02", 0, "2w").dayCount).toBe(14);
    expect(calendarWindow("2027-01-02", 0, "month")).toEqual({ from: "2026-12-26", dayCount: 28 });
    expect(calendarWindow("2027-01-02", 0, "quarter").dayCount).toBe(91);
    expect(calendarWindow("2027-01-02").dayCount).toBe(28);
  });
  test("shared navigation has year arrows, month grid, Go To Date, Today and keyboard", () => {
    const src = readFileSync(new URL("../src/components/admin/DateNav.tsx", import.meta.url), "utf8");
    for (const s of ["Previous Year", "Next Year", "grid-cols-4", "Go To Date", "ArrowLeft", "ArrowRight", "\"2 Weeks\"", "\"Quarter\""]) expect(src).toContain(s);
  });
  test("dialog date fields keep a native date input and add the dropdown calendar", () => {
    const src = readFileSync(new URL("../src/components/ui/date-picker-input.tsx", import.meta.url), "utf8");
    expect(src).toContain('type="date"');
    expect(src).toContain('captionLayout="dropdown"');
  });
});

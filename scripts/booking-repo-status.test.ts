// A closed rental that ended in a repo shows "Repo" (red) instead of Completed (Dolmar, Dec 14 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BOOKING_PHASE_LABEL, REPO_LABEL, bookingStatusLabel, bookingStatusTone, isRepoRental, type BookingPhase } from "../src/lib/bookings-list";

const TONE: Record<BookingPhase, "green" | "neutral" | "red" | "amber"> = { active: "green", completed: "neutral", cancelled: "red", reserved: "amber", swap: "amber" };

describe("isRepoRental", () => {
  test("closed with close_reason repossessed, or with a repo date, is a repo", () => {
    expect(isRepoRental({ status: "closed", close_reason: "repossessed", repossessed_on: "2026-11-19" })).toBe(true);
    expect(isRepoRental({ status: "closed", close_reason: null, repossessed_on: "2026-11-19" })).toBe(true);
    expect(isRepoRental({ status: "ended", close_reason: "Repossessed" })).toBe(true);
  });
  test("returned, other, or unmarked closed rentals are not", () => {
    expect(isRepoRental({ status: "closed", close_reason: "returned" })).toBe(false);
    expect(isRepoRental({ status: "closed", close_reason: "other" })).toBe(false);
    expect(isRepoRental({ status: "closed", close_reason: null, repossessed_on: null })).toBe(false);
    expect(isRepoRental(null)).toBe(false);
  });
  test("an active or reserved rental is never a repo", () => {
    expect(isRepoRental({ status: "active", close_reason: "repossessed", repossessed_on: "2026-11-19" })).toBe(false);
    expect(isRepoRental({ status: "reserved", repossessed_on: "2026-11-19" })).toBe(false);
  });
});

describe("status label and tone", () => {
  test("Repo: one word, Title Case, red", () => {
    expect(REPO_LABEL).toBe("Repo");
    expect(bookingStatusLabel({ phase: "completed", repo: true })).toBe("Repo");
    expect(bookingStatusTone({ phase: "completed", repo: true }, TONE)).toBe("red");
  });
  test("everything else keeps its phase label and tone", () => {
    for (const phase of Object.keys(BOOKING_PHASE_LABEL) as BookingPhase[]) {
      expect(bookingStatusLabel({ phase })).toBe(BOOKING_PHASE_LABEL[phase]);
      expect(bookingStatusTone({ phase, repo: false }, TONE)).toBe(TONE[phase]);
    }
    expect(bookingStatusLabel({ phase: "active", repo: true })).toBe("Active");
  });
});

describe("screens use it (source checks)", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  test("Bookings list (table, mobile card, sort) and the booking header", () => {
    const panel = read("src/components/admin/BookingsPanel.tsx");
    expect(panel.match(/bookingStatusLabel\(b\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(panel.match(/bookingStatusTone\(b, PHASE_TONE\)/g)?.length).toBe(2);
    const details = read("src/components/admin/BookingDetails.tsx");
    expect(details).toContain("bookingStatusLabel(b)");
    expect(details).toContain("bookingStatusTone(b, HEADER_PHASE_TONE)");
  });
  test("the server reads the Collections repo columns and sets repo", () => {
    const fns = read("src/lib/bookings.functions.ts");
    expect(fns.match(/close_reason,repossessed_on/g)?.length).toBe(2);
    expect(fns.match(/isRepoRental\(/g)?.length).toBe(2);
  });
  test("the renter portal does not show Repo", () => {
    expect(read("src/lib/portal.functions.ts")).not.toContain("REPO_LABEL");
  });
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { rentalContextLine, rentalStatusLabel } from "../src/lib/inbox-rental-context";

describe("Inbox rental context (plan upgrade 12)", () => {
  test("active rental shows Since, the start date and the weekly rate", () => {
    expect(rentalContextLine({ status: "active", start: "2026-11-05", end: "2026-12-24", weeklyRate: 350 })).toBe("Active Rental · Since Nov 5, 2026 · $350 / Week");
  });
  test("returned rental shows both dates", () => {
    expect(rentalContextLine({ status: "closed", start: "2026-09-10", end: "2026-10-28", weeklyRate: 325 })).toBe("Returned · Sep 10, 2026 to Oct 28, 2026 · $325 / Week");
  });
  test("reservation without a rate", () => {
    expect(rentalContextLine({ status: "pending_reservation", start: "2026-12-09", end: null, weeklyRate: null })).toBe("Reserved · Starts Dec 9, 2026");
  });
  test("labels are Title Case and unknown statuses read cleanly", () => {
    expect(rentalStatusLabel("on_hold")).toBe("On Hold");
    expect(rentalStatusLabel("past_due_review")).toBe("Past Due Review");
  });
  test("the thread header renders the strip with the shared vehicle cell", () => {
    const ui = readFileSync(new URL("../src/components/admin/MessagesOverlay.tsx", import.meta.url), "utf8");
    expect(ui).toContain("<RentalContextStrip rental={thread.rental} />");
    expect(ui).toContain("LinkedVehicleCell vehicleId={rental.vehicleId}");
    const fn = readFileSync(new URL("../src/lib/messages.functions.ts", import.meta.url), "utf8");
    expect(fn).toContain("vehicleId: rentalRow.vehicle_id ?? null");
  });
});

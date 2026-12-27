// Bookings > Active > Due column: one Owes line when tolls are owed (Dolmar, Dec 26 2026).
// Run: bun test scripts/owes-due-line.test.ts
import { describe, expect, test } from "bun:test";
import { owesDueLine } from "../src/lib/owes-due-line";
import { formatWeeklyRate } from "../src/lib/active-rentals";

const line = (owed: number, byKind: Record<string, number> | null) => owesDueLine(owed, byKind as never, formatWeeklyRate);

describe("owesDueLine", () => {
  test("tolls only: one line, amount not repeated", () => {
    expect(line(403.02, { rent: 0, fee: 0, toll: 403.02, other: 0 })).toEqual({ text: "Owes $403.02 (Tolls)", showBreakdown: false });
    expect(line(62.85, { rent: 0, fee: 0, toll: 62.85, other: 0 })).toEqual({ text: "Owes $62.85 (Tolls)", showBreakdown: false });
  });
  test("rent plus tolls: compact single line naming the toll part", () => {
    expect(line(553.02, { rent: 150, fee: 0, toll: 403.02, other: 0 })).toEqual({ text: "Owes $553.02 ($403.02 tolls)", showBreakdown: false });
  });
  test("tolls plus fees/other stay on the same single line", () => {
    expect(line(478.02, { rent: 0, fee: 75, toll: 403.02, other: 0 })).toEqual({ text: "Owes $478.02 ($75.00 fees · $403.02 tolls)", showBreakdown: false });
  });
  test("no tolls: unchanged Owes line and breakdown behavior", () => {
    expect(line(50, { rent: 50, fee: 0, toll: 0, other: 0 })).toEqual({ text: "Owes $50.00", showBreakdown: false });
    expect(line(75, { rent: 50, fee: 25, toll: 0, other: 0 })).toEqual({ text: "Owes $75.00", showBreakdown: true });
    expect(line(50, null)).toEqual({ text: "Owes $50.00", showBreakdown: false });
  });
});

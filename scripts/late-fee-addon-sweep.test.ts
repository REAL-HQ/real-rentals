import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { computeLateFee, settledAddonLateFees } from "../src/lib/late-fees.server";

const policy: any = { enabled: true, flat_fee: 0, daily_fee: 50, max_fee: 350, grace_days: 0, rent_only: true };
const paidAddon = { rental_id: "r1", due_date: "2027-01-01", type: "late_fee", status: "paid", amount: "50.00", notes: "Late fees paid on their own by Stripe invoice C6WCE3BE-0007. late_fee_addon:in_x" };

describe("sweep counts paid late-fee add-ons (Arielle, Jan 2 2027)", () => {
  test("only paid add-on late_fee rows count, per rental and rent week", () => {
    const m = settledAddonLateFees([
      paidAddon,
      { ...paidAddon, status: "overdue" },
      { ...paidAddon, notes: "manual late fee" },
      { ...paidAddon, type: "rent" },
      { ...paidAddon, due_date: "2027-01-08", amount: 100 },
    ]);
    expect(m.get("r1|2027-01-01")).toBe(50);
    expect(m.get("r1|2027-01-08")).toBe(100);
    expect(m.size).toBe(2);
  });
  test("day 2: the paid $50 is not billed again, only the new day", () => {
    const rowLateFees = 0; // the webhook took the paid $50 off the rent row
    const addon = settledAddonLateFees([paidAddon]).get("r1|2027-01-01") ?? 0;
    const r = computeLateFee({ policy, dueDate: "2027-01-01", today: "2027-01-03", alreadyCharged: rowLateFees + addon, appliedThrough: "2027-01-02" });
    expect(r.addition).toBe(50);
    const without = computeLateFee({ policy, dueDate: "2027-01-01", today: "2027-01-03", alreadyCharged: rowLateFees, appliedThrough: "2027-01-02" });
    expect(without.addition).toBe(100);
  });
  test("the sweep passes paid add-ons into alreadyCharged", () => {
    const src = readFileSync("src/lib/late-fees.server.ts", "utf8");
    expect(src).toContain("addonPaidBy = settledAddonLateFees(");
    expect(src).toContain("alreadyCharged: round2(Number(p.late_fees ?? 0) + (p.rental_id ? addonPaidBy.get(");
  });
});

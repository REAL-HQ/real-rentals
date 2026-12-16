// The mismatch check (deal-consistency.ts) over the live snapshot of Dec 15 2026.
import { describe, expect, test } from "bun:test";
import snap from "./fixtures/deal-live-snapshot-2026-12-15.json";
import { ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { readDailyPlans } from "@/lib/rent-standing";
import { checkDealConsistency, mismatchChipLabel } from "@/lib/deal-consistency";
import { legacyDealsFromPayments, legacyDealsFromScheduled } from "@/lib/deal-legacy";
import { readFileSync } from "node:fs";

const S: any = snap;
const ADAM = "adbf1eed-e57b-4ec1-adbd-ecc6ff5cfb72";
const run = (payments: any[]) =>
  checkDealConsistency({
    today: "2026-12-15",
    rentals: S.rentals.map(ledgerRentalFromRow),
    payments: payments.map(ledgerPaymentFromRow),
    dailyPlans: readDailyPlans(S.plans),
    legacy: [...legacyDealsFromPayments(payments), ...legacyDealsFromScheduled(S.scheduled)],
  });

describe("mismatch check", () => {
  test("catches the Adam bug Dolmar found: ledger says $100 on Dec 16, calendar says $350 on Dec 21", () => {
    const res = run(S.payments);
    expect(res.checked).toBe(8);
    expect(res.mismatches).toEqual([
      { rentalId: ADAM, view: "Calendar", field: "Next Due", expected: "$100 on Dec 16, 2026", shown: "$350 on Dec 21, 2026", fix: "The calendar shows the next payment on a different day than the ledger." },
    ]);
    expect(mismatchChipLabel(res)).toBe("1 Mismatch");
  });
  test("with the skipped-week deal on Adam's $100 row (PR 783), every view agrees", () => {
    const fixed = S.payments.map((p: any) => (p.id.startsWith("4096ec4c") ? { ...p, notes: "[skip-week 2026-12-14] " + (p.notes ?? "") } : p));
    expect(run(fixed).mismatches).toEqual([]);
  });
  test("deals kept outside the record are listed to move onto it", () => {
    const res = run(S.payments);
    const labels = res.notes.map((n) => n.label + ": " + n.detail);
    expect(labels).toContain("Not Recorded: Payment Deal $850 on Dec 16, 2026 lives outside the deal record, so a new view may miss it.");
    expect(labels).toContain("Not Recorded: Scheduled Charge $200 on Dec 19, 2026 lives outside the deal record, so a new view may miss it.");
    expect(mismatchChipLabel({ mismatches: [], notes: res.notes })).toBe(res.notes.length + " To Record");
  });
  test("copy rules: no em dashes, no autopay words", () => {
    const res = run(S.payments);
    const text = JSON.stringify(res) + readFileSync("src/components/admin/DealMismatchBanner.tsx", "utf8");
    expect(text).not.toMatch(/\u2014|autopay|automatic charge|card on file|deposit/i);
  });
});

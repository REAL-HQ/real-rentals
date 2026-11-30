// Daily plan rates and Due This Week (Regina, Nov 30 2026: $50/day from Nov 30).
// Every card and column that shows her rent reads the same daily plan:
// Due This Week lists each unpaid day ($350 for 7 days, not $100), autopay days
// count as Autopay once the daily subscription is linked, the Rate cells say
// $50/day, and Overview's Weekly Rent counts a daily renter as 7 days.
//
// Run: bun test scripts/daily-plan-rates.test.ts
import { describe, expect, test } from "bun:test";
import { buildLedgerSnapshot, dueInWindow, ledgerPaymentFromRow, ledgerRentalFromRow, rentalLedger } from "../src/lib/rental-ledger";
import { rentRateText } from "../src/lib/bookings-list";
import { summarizeActiveRenters } from "../src/lib/overview-active-renters";

const usd = (n: number | null | undefined) => (n == null ? "—" : `$${Number(n).toLocaleString()}`);
const rental = (over: Record<string, unknown> = {}) => ledgerRentalFromRow({ id: "R", status: "active", weekly_rate: "350", next_payment_due: "2026-11-30", autopay_active: false, stripe_subscription_id: null, start_date: "2026-10-17", end_date: null, balance_due_cents: 0, ...over });
const paid = (id: string, amount: number, due: string) => ledgerPaymentFromRow({ id, rental_id: "R", type: "rent", reason: "Daily rent", status: "paid", amount, balance_due: 0, net_collected: amount, due_date: due, paid_date: due });
const plan = (over: Record<string, unknown> = {}) => ({ dailyRate: 50, startsOn: "2026-11-30", endsOn: null, note: "", ...over }) as any;
const history = [paid("g", 100, "2026-11-29"), paid("e", 100, "2026-11-28")];

describe("daily plan ledger", () => {
  test("Nov 30, nothing paid since the plan began: owes $50 today, Due, next due Nov 30", () => {
    const l = rentalLedger({ today: "2026-11-30", rental: rental(), payments: history, dailyPlan: plan() });
    expect(l.cadence).toBe("daily");
    expect(l.owedNow).toBe(50);
    expect(l.nextRentDue).toBe("2026-11-30");
    expect(l.rentStatus).toBe("due");
    expect(l.dailyRate).toBe(50);
  });

  test("Due This Week lists every unpaid day: 7 x $50 = $350, Link/Manual while autopay is off", () => {
    const s = buildLedgerSnapshot({ today: "2026-11-30", rentals: [rental()], payments: history, dailyPlans: new Map([["R", plan()]]) });
    expect(s.dueThisWeek.total).toBe(350);
    expect(s.dueThisWeek.items.map((i) => i.dueDate)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(s.dueThisWeek.autopay).toBe(0);
    expect(s.dueThisWeek.manual).toBe(350);
    // This week is Sun Nov 29 - Sat Dec 5 (money-rules.ts): the $100 balance due and paid
    // Sun Nov 29, plus 6 daily days Nov 30 - Dec 5. Collected so far: that $100.
    expect(s.thisWeek.from).toBe("2026-11-29");
    expect(s.thisWeek.expected.total).toBe(400);
    expect(s.thisWeek.comparable.total).toBe(100);
  });

  test("daily autopay linked and today paid: 6 upcoming days, all Autopay", () => {
    const r = rental({ autopay_active: true, stripe_subscription_id: "sub_daily" });
    const s = buildLedgerSnapshot({ today: "2026-11-30", rentals: [r], payments: [...history, paid("t", 50, "2026-11-30")], dailyPlans: new Map([["R", plan()]]) });
    expect(s.dueThisWeek.total).toBe(300);
    expect(s.dueThisWeek.autopay).toBe(300);
    expect(s.dueThisWeek.items[0].dueDate).toBe("2026-12-01");
    expect(s.rentals[0].nextRentDue).toBe("2026-12-01");
    expect(s.rentals[0].rentStatus).toBe("upcoming");
  });

  test("paid ahead through Dec 2: due days start Dec 3", () => {
    const l = rentalLedger({ today: "2026-11-30", rental: rental(), payments: [...history, paid("t", 150, "2026-11-30")], dailyPlan: plan() });
    expect(dueInWindow(l, "2026-11-30", "2026-12-06").map((i) => i.dueDate)).toEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  });

  test("a plan ending Dec 2 stops the daily days there", () => {
    const l = rentalLedger({ today: "2026-11-30", rental: rental(), payments: history, dailyPlan: plan({ endsOn: "2026-12-02" }) });
    const days = dueInWindow(l, "2026-11-30", "2026-12-06").filter((i) => i.label === "Daily Rent").map((i) => i.dueDate);
    expect(days).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });

  test("weekly renters keep one upcoming rent row", () => {
    const l = rentalLedger({ today: "2026-11-30", rental: rental({ next_payment_due: "2026-12-03" }), payments: [], dailyPlan: null });
    const items = dueInWindow(l, "2026-11-30", "2026-12-06");
    expect(items).toHaveLength(1);
    expect(items[0].amount).toBe(350);
  });
});

describe("rate cells", () => {
  test("Bookings Rate says $/day for a daily plan and $/wk otherwise", () => {
    expect(rentRateText({ weeklyRate: 350, dailyRate: 50 }, usd)).toBe("$50/Day");
    expect(rentRateText({ weeklyRate: 350, dailyRate: null }, usd)).toBe("$350/wk");
  });

  test("Overview Weekly Rent counts a daily renter as 7 days", () => {
    const base = { id: "R", name: "Regina", plate: null, vinLast6: null, autopayOn: false, endDate: null, nextDue: "2026-11-30", overdueDays: 0 };
    const s = summarizeActiveRenters({ today: "2026-11-30", renters: [{ ...base, weeklyRate: 400, dailyRate: 50 }], paymentsLoaded: true, openSwaps: 0 });
    expect(s.weeklyRent).toBe(350);
  });
});

describe("driver profile rental details", () => {
  test("a daily plan adds the daily rate; weekly renters keep the same facts", async () => {
    const { driverRentalFacts } = await import("../src/components/admin/driver-rental-details");
    const detail = (dailyRate: number | null) => ({ canSeeMoney: true, booking: { applicationId: "a", status: "active", startDate: "2026-10-17", endDate: null, phase: "active", openEnded: true, weeklyRate: 350, dailyRate }, mileage: { pickup: null, return: null }, money: { deposit: { amount: 0 } } }) as any;
    expect(driverRentalFacts(detail(50), "a")?.money).toEqual({ weeklyRate: 350, dailyRate: 50, deposit: 0 });
    expect(driverRentalFacts(detail(null), "a")?.money).toEqual({ weeklyRate: 350, deposit: 0 });
  });
});

describe("Bookings Active rate cell", () => {
  test("a daily plan shows only $50/Day, no weekly line", async () => {
    const src = await Bun.file(new URL("../src/components/admin/ActiveRentalsPanel.tsx", import.meta.url)).text();
    const cell = src.slice(src.indexOf('data-testid="rate-cell"'), src.indexOf("</td>", src.indexOf('data-testid="rate-cell"')));
    expect(cell).toContain("dailyRateLabel(row.dailyRate)");
    expect(cell).not.toContain("Weekly {formatWeeklyRate");
  });
});

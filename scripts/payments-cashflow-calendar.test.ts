// Cash-flow calendar: paid_date placement, Projected/Collected/Remaining, compact badges.
// Run: bun test scripts/payments-cashflow-calendar.test.ts
import { describe, expect, test } from "bun:test";
import type { LedgerPayment, LedgerRental } from "../src/lib/rental-ledger";
import { readFileSync } from "node:fs";
import { buildWeekCalendar, compactCalendarMoney, dayCashBadges, periodProgress } from "../src/lib/week-calendar";
import { buildPaymentsCashflowSummary, rentalDurationLabel } from "../src/lib/payments-cashflow";

const RID = "dddddddd-0000-4000-8000-0000000000d1";
const rental: LedgerRental = {
  id: RID, status: "active", startDate: "2026-11-01", endDate: null, weeklyRate: 350,
  nextPaymentDue: "2026-12-24", autopayActive: false, stripeSubscriptionId: null, balanceDueCents: 0,
};

function pay(partial: Partial<LedgerPayment> & { id: string }): LedgerPayment {
  return {
    rentalId: RID, driverId: "drv", type: "rent", reason: null, notes: null, status: "paid",
    amount: 350, balanceDue: 0, lateFees: 0, netCollected: 350, refundedAmount: 0,
    dueDate: "2026-12-24", paidDate: "2026-12-26", createdAt: "2026-12-26T15:00:00Z",
    stripeInvoiceId: null, stripePaymentIntentId: null, ...partial,
  };
}

describe("paid_date placement", () => {
  test("Damon Saturday payment for a Thursday due appears on Saturday", () => {
    const cal = buildWeekCalendar({
      today: "2026-12-26",
      day: "2026-12-20",
      rentals: [rental],
      payments: [pay({ id: "damon-sat" })],
      dailyPlans: new Map(),
    });
    const thu = cal.days.find((d) => d.date === "2026-12-24")!;
    const sat = cal.days.find((d) => d.date === "2026-12-26")!;
    expect(thu.scheduled.some((s) => s.status === "paid")).toBe(true);
    expect(thu.collected).toBe(350);
    expect(thu.received[0]).toMatchObject({ paymentId: "damon-sat", paidDay: "2026-12-26", dueDate: "2026-12-24" });
    expect(sat.collected).toBe(0);
    expect(sat.received).toEqual([]);
    expect(cal.totals.collected).toBe(350);
    expect(cal.days.reduce((s, d) => s + d.collected, 0)).toBe(cal.totals.collected);
  });
});

describe("Projected / Collected / Remaining", () => {
  test("period totals add day collected once and remaining is unpaid scheduled", () => {
    const payments = [
      pay({ id: "paid-sat" }),
      pay({ id: "due-fri", status: "pending", amount: 50, netCollected: 0, balanceDue: 50, dueDate: "2026-12-25", paidDate: null, type: "fee", reason: "Key" }),
    ];
    const cal = buildWeekCalendar({ today: "2026-12-26", day: "2026-12-20", rentals: [rental], payments, dailyPlans: new Map() });
    expect(cal.totals.projected).toBeGreaterThan(0);
    expect(cal.totals.collected).toBe(350);
    expect(cal.totals.remaining).toBe(50);
    const progress = periodProgress(cal.totals.projected, cal.totals.collected);
    expect(progress.pct).toBe(Math.round((350 / cal.totals.projected) * 100));
    expect(cal.days.reduce((s, d) => s + d.collected, 0)).toBe(cal.totals.collected);
  });
});

describe("compact badge formatting", () => {
  test("6- and 7-figure amounts compact, with exact dollars kept", () => {
    expect(compactCalendarMoney(350)).toEqual({ compact: "$350", exact: "$350.00" });
    expect(compactCalendarMoney(248500).compact).toBe("$248.5k");
    expect(compactCalendarMoney(248500).exact).toBe("$248,500.00");
    expect(compactCalendarMoney(1_250_000).compact).toBe("$1.25M");
    expect(compactCalendarMoney(1_250_000).exact).toBe("$1,250,000.00");
  });

  test("day badges put Due or Overdue first, then Paid, or No Payments", () => {
    const paid = dayCashBadges({ collected: 350, remaining: 50, scheduled: [{ status: "due", amount: 50, applied: [] } as never], received: [{} as never] });
    expect(paid.map((b) => b.label)).toEqual(["$50 Due", "+$350 Paid"]);
    expect(paid[0]).toMatchObject({ kind: "due", amount: "$50" });
    const overdue = dayCashBadges({ collected: 0, remaining: 50, scheduled: [{ status: "overdue", amount: 50, applied: [] } as never], received: [] });
    expect(overdue[0]).toMatchObject({ kind: "overdue", label: "$50 Overdue", amount: "$50" });
    const failedPast = dayCashBadges({ collected: 0, remaining: 50, scheduled: [{ status: "overdue", amount: 50, applied: [], chargeFailed: true } as never], received: [] });
    expect(failedPast[0]).toMatchObject({ kind: "overdue", label: "$50 Overdue", amount: "$50" });
    expect(failedPast.some((b) => b.kind === "failed")).toBe(false);
    const failedToday = dayCashBadges({ collected: 0, remaining: 50, scheduled: [{ status: "due", amount: 50, applied: [], chargeFailed: true } as never], received: [] });
    expect(failedToday[0]).toMatchObject({ kind: "due", label: "$50 Due", amount: "$50" });
    expect(failedToday[1]).toMatchObject({ kind: "failed", label: "Failed" });
    const paidOnly = dayCashBadges({ collected: 350, remaining: 0, scheduled: [], received: [{} as never] });
    expect(paidOnly.map((b) => b.label)).toEqual(["+$350 Paid"]);
    expect(dayCashBadges({ collected: 0, remaining: 0, scheduled: [], received: [] })[0]!.label).toBe("No Payments");
    const calendar = readFileSync(new URL("../src/components/admin/accounting/WeekCalendar.tsx", import.meta.url), "utf8");
    expect(calendar).toContain("flex flex-col items-start gap-1");
    expect(calendar).toContain('data-badge-role="primary"');
    expect(calendar).toContain('data-badge-role="secondary"');
    expect(calendar).toContain("paidPrimary");
    expect(calendar).toContain("bg-[#DCFCE7]");
    expect(calendar).toContain('color: "#A16207"');
    expect(calendar).toContain("bg-[#EAB308]");
    expect(calendar).toContain("COLLECTION_FILL");
    expect(calendar).toContain("payments-collected-legend-dot");
    expect(calendar).not.toContain('rounded-full bg-[#1F7F36]" /> Collected');
    expect(calendar).toContain("bg-[#FEF9C3]");
    expect(calendar).not.toContain("#C93400");
    expect(calendar).not.toContain("#FFF4E5");
    const cashflowCard = readFileSync(new URL("../src/components/admin/PaymentsCashflowCard.tsx", import.meta.url), "utf8");
    const kpiCard = readFileSync(new URL("../src/components/admin/KpiCard.tsx", import.meta.url), "utf8");
    expect(cashflowCard).not.toContain("Monthly Status");
    expect(cashflowCard).not.toContain("payments-month-status");
    expect(cashflowCard).toContain("<KpiCard");
    expect(cashflowCard).toContain('tone: "yellow"');
    expect(kpiCard).toContain("#FEF9C3");
    expect(kpiCard).toContain("#A16207");
    expect(kpiCard).toContain("KPI_CARD_TITLE_ROW_CLASS");
    expect(kpiCard).toContain("rounded-xl border p-5");
    expect(kpiCard).not.toContain("overflow-hidden");
    expect(kpiCard).not.toContain("px-4 py-3.5");
    expect(kpiCard).not.toContain("border-t-[3px]");
    expect(kpiCard).not.toContain("#C93400");
    expect(kpiCard).not.toContain("#FFF4E5");
    expect(calendar).toContain("week-day-add-");
    expect(calendar).toContain("opacity-0");
    expect(calendar).toContain("group-hover:opacity-100");
    expect(calendar).toContain('title="Add Payment"');
    const panel = readFileSync(new URL("../src/components/admin/PaymentsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("onAddPayment={(date) => { setAddDueDate(date); setShowAdd(true); }}");
    expect(panel).toContain("due_date: initialDueDate || etToday()");
  });
});

describe("cashflow summary", () => {
  test("duration labels and month strip stay Title Case ready", () => {
    expect(rentalDurationLabel("2026-12-16", "2026-12-20", "2026-12-20")).toBe("4 days");
    expect(rentalDurationLabel("2026-12-01", "2026-12-10", "2026-12-20")).toBe("1 wk");
    expect(rentalDurationLabel("2026-11-01", null, "2026-12-20")).toBe("7 wks (1.5 mos)");
    expect(rentalDurationLabel("2026-10-16", null, "2026-12-18")).toBe("9 wks (2 mos)");
    expect(rentalDurationLabel("2026-09-21", null, "2026-12-20")).toBe("12 wks (3 mos)");
    expect(rentalDurationLabel("2025-12-20", null, "2026-12-20")).toBe("1 yr");
    const summary = buildPaymentsCashflowSummary({
      today: "2026-12-20",
      payments: [],
      rentals: [],
      collectionItems: [{ amount: 850, amount_paid: 0, status: "open", application_id: "a1" }],
    });
    expect(summary.monthName).toBe("December");
    expect(summary.recovery).toBe(850);
    expect(summary.months).toHaveLength(12);
    expect(summary.months.find((m) => m.label === "Dec")?.kind).toBe("collected");
  });
});

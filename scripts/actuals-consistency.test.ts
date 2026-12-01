// Actuals stay in sync on every page (Dolmar t909u, t910u, t911u, Dec 1 2026).
// One fixture, every surface that shows collected money: the totals must be identical.
// Plus the Eastern Time month and week boundaries every period helper must agree on.
// Synthetic data only.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectedOn, etToday, etYmdOf, monthRange, previousMonthRange, quarterRange, businessWeek } from "../src/lib/money-rules";
import { resolveRange, priorRange } from "../src/lib/date-range";
import { resolvePnlRange, trendSpan, TREND_MIN_MONTHS } from "../src/lib/owner-pnl-range";
import { periodDays, actualsThrough, compactRange } from "../src/lib/accounting-filters";
import { buildLedgerSnapshot, collectedInRange, ledgerPaymentFromRow, ledgerToday } from "../src/lib/rental-ledger";
import { collectedItemsInRange } from "../src/lib/week-calendar";
import { buildWeeklyBilledCollected } from "../src/lib/overview-weekly-revenue";
import { collectedRentCents, monthRange as projectedMonthRange, weekRange } from "../src/lib/projected-revenue";
import { partnerMonths, etYearMonth } from "../src/lib/partner-portal";
import { easternToday as paymentsToday } from "../src/lib/payments-summary";
import { easternDay } from "../src/hooks/use-eastern-day";
import { readFor, readKey } from "../src/lib/keyed-read";
import { kpiCardStatus } from "../src/lib/accounting-kpi-scope";
import { etYmd as ownerEtYmd } from "../src/lib/owner-pnl";
import { etYmd as weeklyEtYmd } from "../src/lib/weekly-cash-flow";
import { etYmd as statementEtYmd } from "../src/lib/driver-statement";
import { etYmd as partnerEtYmd } from "../src/lib/partner-statement";
import { etYmd as depositsEtYmd } from "../src/lib/deposits-ledger";
import { etYmd as financeDepositEtYmd } from "../src/lib/finance-deposit-ledger";
import { etYmd as rentAgingEtYmd } from "../src/lib/rent-aging";
import { etYmd as collectionsEtYmd } from "../src/lib/collections-watch";
import { etYmd as expenseEtYmd } from "../src/lib/expense-categories";
import { etToday as forecastToday } from "../src/lib/revenue-forecast";
import { etToday as receivablesToday } from "../src/lib/receivables-aging";
import { etToday as depositToday } from "../src/lib/deposit-ledger";

// Dec 1 2026 00:30 ET is 05:30 UTC: December in ET. Nov 30 23:30 ET is 04:30 UTC Dec 1: still November.
const DEC1_0030_ET = new Date("2026-12-01T05:30:00Z");
const NOV30_2330_ET = new Date("2026-12-01T04:30:00Z");
const DEC1_0456_ET = new Date("2026-12-01T09:56:00Z");

const DAY_HELPERS: [string, (d: Date) => string | null][] = [
  ["money-rules etToday", etToday],
  ["money-rules etYmdOf", etYmdOf],
  ["useEasternDay", easternDay],
  ["Payments", paymentsToday],
  ["Ledger snapshot", ledgerToday],
  ["Owner P&L", ownerEtYmd],
  ["Weekly cash flow", weeklyEtYmd],
  ["Driver statement", statementEtYmd],
  ["Partner statement", partnerEtYmd],
  ["Deposits", depositsEtYmd],
  ["Finance deposits", financeDepositEtYmd],
  ["Rent aging", rentAgingEtYmd],
  ["Collections watch", collectionsEtYmd],
  ["Expense categories", expenseEtYmd],
  ["Revenue forecast", forecastToday],
  ["Receivables aging", receivablesToday],
  ["Deposit ledger", depositToday],
];

describe("Eastern Time day: one answer from every helper", () => {
  for (const [instant, want] of [[DEC1_0030_ET, "2026-12-01"], [NOV30_2330_ET, "2026-11-30"], [DEC1_0456_ET, "2026-12-01"]] as const) {
    test(`${instant.toISOString()} is ${want} everywhere`, () => {
      for (const [name, fn] of DAY_HELPERS) expect([name, fn(instant)]).toEqual([name, want]);
    });
  }
  test("partner portal month is the ET month", () => {
    expect(etYearMonth(DEC1_0030_ET)).toBe("2026-12");
    expect(etYearMonth(NOV30_2330_ET)).toBe("2026-11");
  });
});

describe("This Month and This Week agree on every surface", () => {
  test("Dec 1 00:30 ET: This Month is December on Overview, Accounting and the projected cards", () => {
    expect(resolveRange("this_month", DEC1_0030_ET)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(resolvePnlRange({ preset: "this_month", now: DEC1_0030_ET })!.current).toMatchObject({ from: "2026-12-01", through: "2026-12-31" });
    expect(periodDays({ period: "this_month", from: "", through: "" }, DEC1_0030_ET)).toEqual({ from: "2026-12-01", through: "2026-12-31" });
    expect(projectedMonthRange(etToday(DEC1_0030_ET))).toEqual({ from: "2026-12-01", through: "2026-12-31" });
    expect(actualsThrough({ period: "this_month", from: "", through: "" }, DEC1_0030_ET)).toBe("Actuals Through Dec 1, 2026");
  });
  test("Nov 30 23:30 ET (already Dec 1 in UTC): This Month is still November everywhere", () => {
    expect(resolveRange("this_month", NOV30_2330_ET)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(resolvePnlRange({ preset: "this_month", now: NOV30_2330_ET })!.current).toMatchObject({ from: "2026-11-01", through: "2026-11-30" });
    expect(periodDays({ period: "this_month", from: "", through: "" }, NOV30_2330_ET)).toEqual({ from: "2026-11-01", through: "2026-11-30" });
    expect(projectedMonthRange(etToday(NOV30_2330_ET))).toEqual({ from: "2026-11-01", through: "2026-11-30" });
  });
  test("This Week is Sunday Nov 29 through Saturday Dec 5 on every surface", () => {
    const want = { from: "2026-11-29", through: "2026-12-05" };
    expect(businessWeek(etToday(DEC1_0456_ET))).toEqual(want);
    expect(weekRange(etToday(DEC1_0456_ET))).toEqual(want);
    expect(resolvePnlRange({ preset: "this_week", now: DEC1_0456_ET })!.current).toMatchObject(want);
    expect(periodDays({ period: "this_week", from: "", through: "" }, DEC1_0456_ET)).toEqual(want);
    expect(resolveRange("this_week", DEC1_0456_ET)).toEqual({ from: "2026-11-29", to: "2026-12-01" });
    // Saturday 23:30 ET (Sunday 04:30 UTC) is still the old week.
    expect(businessWeek(etToday(new Date("2026-11-29T04:30:00Z")))).toEqual({ from: "2026-11-22", through: "2026-11-28" });
  });
  test("month helpers", () => {
    expect(monthRange("2026-02-14")).toEqual({ from: "2026-02-01", through: "2026-02-28" });
    expect(monthRange("2028-02-14")).toEqual({ from: "2028-02-01", through: "2028-02-29" });
    expect(previousMonthRange("2026-01-05")).toEqual({ from: "2025-12-01", through: "2025-12-31" });
    expect(quarterRange("2026-12-01")).toEqual({ from: "2026-10-01", through: "2026-12-31" });
    expect(resolveRange("this_quarter", DEC1_0030_ET).from).toBe("2026-10-01");
    expect(resolveRange("this_year", DEC1_0030_ET).from).toBe("2026-01-01");
    expect(priorRange({ from: "2026-12-01", to: "2026-12-01" })).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(priorRange({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2026-10-02", to: "2026-10-31" });
  });
});

// One fixture of payments rows (snake_case, as the database returns them).
const ROWS: Record<string, unknown>[] = [
  { id: "p1", rental_id: "r1", driver_id: "a1", type: "rent", status: "paid", amount: 350, net_collected: 350, paid_date: "2026-11-29" },
  { id: "p2", rental_id: "r2", driver_id: "a2", type: "toll", status: "paid", amount: 135.23, net_collected: 135.23, paid_date: "2026-11-30" },
  { id: "p3", rental_id: "r3", driver_id: "a3", type: "rent", status: "refunded", amount: 500, refunded_amount: 100, net_collected: 400, paid_date: "2026-12-01" },
  { id: "p4", rental_id: "r1", driver_id: "a1", type: "reservation", status: "paid", amount: 50, net_collected: null, refunded_amount: 0, paid_date: "2026-12-01" },
  { id: "p5", rental_id: "r1", driver_id: "a1", type: "deposit", status: "paid", amount: 250, net_collected: 250, paid_date: "2026-11-30" },
  { id: "p6", rental_id: "r2", driver_id: "a2", type: "rent", status: "pending", amount: 350, net_collected: null, paid_date: null, due_date: "2026-12-01" },
  { id: "p7", rental_id: "r2", driver_id: "a2", type: "rent", status: "void", amount: 350, net_collected: 350, paid_date: "2026-11-30" },
  { id: "p8", rental_id: "r3", driver_id: "a3", type: "rent", status: "paid", amount: 375, net_collected: 375, paid_date: "2026-11-19" },
  { id: "p9", rental_id: "r3", driver_id: "a3", type: "late_fee", status: "paid", amount: 25, net_collected: 25, paid_date: "2026-11-28" },
];
const LEDGER = ROWS.map(ledgerPaymentFromRow);
const WEEK = { from: "2026-11-29", through: "2026-12-05" };
// Collected Nov 29..Dec 5: 350 + 135.23 + 400 + 50 = 935.23 (deposit, pending and void rows never count).
const WEEK_TOTAL = 935.23;
const NOV = { from: "2026-11-01", through: "2026-11-30" };
// November: 350 + 135.23 + 375 + 25 = 885.23.
const NOV_TOTAL = 885.23;

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

describe("Collected: the same fixture gives the same total on every surface", () => {
  test("shared rule", () => {
    expect(collectedOn(ROWS[3]!)).toEqual({ day: "2026-12-01", net: 50 });
    expect(collectedOn(ROWS[5]!)).toBeNull();
    expect(collectedOn(ROWS[6]!)).toBeNull();
    expect(collectedOn(LEDGER[2]!)).toEqual({ day: "2026-12-01", net: 400 });
  });

  test("This Week Nov 29 to Dec 5", () => {
    const overviewCard = collectedInRange(LEDGER, WEEK.from, WEEK.through).total;
    const paymentsCard = buildLedgerSnapshot({ today: "2026-12-01", rentals: [], payments: LEDGER }).thisWeek.collected.total;
    const weekCalendar = sum(collectedItemsInRange(LEDGER, WEEK.from, WEEK.through).map((i) => i.amount));
    const chart = buildWeeklyBilledCollected({ now: DEC1_0456_ET, collected: ROWS.filter((r) => r.type !== "deposit" && ["paid", "refunded"].includes(String(r.status))) as never, billed: [], label: () => "" });
    const chartWeek = chart.find((w) => w.current)!.collected;
    expect({ overviewCard, paymentsCard, weekCalendar, chartWeek }).toEqual({ overviewCard: WEEK_TOTAL, paymentsCard: WEEK_TOTAL, weekCalendar: WEEK_TOTAL, chartWeek: WEEK_TOTAL });
  });

  test("rent collected agrees between the projected cards and the ledger", () => {
    const projected = collectedRentCents(ROWS.map((r) => ({ paidDate: r.paid_date as string | null, netCollected: r.net_collected as number | null, type: r.type as string, status: r.status as string, amount: r.amount as number, refundedAmount: (r.refunded_amount as number) ?? null })), WEEK.from, WEEK.through) / 100;
    const ledger = collectedInRange(LEDGER, WEEK.from, WEEK.through).byKind;
    expect(projected).toBe(Math.round((ledger.rent + ledger.reservation) * 100) / 100);
    expect(projected).toBe(800);
  });

  test("November full month: Overview, partner portal rent and the ledger", () => {
    const overviewCard = collectedInRange(LEDGER, NOV.from, NOV.through);
    expect(overviewCard.total).toBe(NOV_TOTAL);
    const partner = partnerMonths(ROWS, [], 50, 2, DEC1_0456_ET);
    expect(partner.find((m) => m.month === "2026-11")!.grossRent).toBe(overviewCard.byKind.rent);
    expect(partner.find((m) => m.month === "2026-12")!.grossRent).toBe(400);
  });
});

describe("Pages never keep last month's numbers on an open page", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  test("Accounting reads by Eastern day and the Fixed tab has no actuals cards", () => {
    const src = read("src/components/admin/accounting/AccountingPanel.tsx");
    expect(src).toContain("useEasternDay()");
    expect(src).toMatch(/\{!fixedView && <KpiCards/);
    expect(src).toContain("periodWithBasis(filters, dayNow)");
    const hook = read("src/components/admin/OwnerPnlPanel.tsx");
    expect(hook).toContain("readFor(stored, key)");
    expect(hook).toMatch(/const key = readKey\(\{ preset,[^)]*day \}\)/);
  });
  test("Overview, Payments and the shared ledger snapshot re-read on a new Eastern day", () => {
    expect(read("src/components/admin/OverviewPanel.tsx")).toContain("useEasternDay()");
    expect(read("src/components/admin/PaymentsPanel.tsx")).toContain("useEasternDay()");
    expect(read("src/lib/use-ledger-snapshot.ts")).toContain("state.data.today !== day");
  });
  test("no money module carries its own Eastern day formatter", () => {
    for (const f of ["owner-pnl", "weekly-cash-flow", "driver-statement", "partner-statement", "deposits-ledger", "finance-deposit-ledger", "rent-aging", "collections-watch", "expense-categories", "revenue-forecast", "receivables-aging", "deposit-ledger", "payments-summary", "rental-ledger", "fixed-costs-util", "partner-portal", "date-range"]) {
      const src = read(`src/lib/${f}.ts`);
      // A YYYY-MM-DD day formatter: an ET DateTimeFormat with 2-digit day and no hour (offset math and display labels are fine).
      const dayFormatters = [...src.matchAll(/DateTimeFormat\([^)]*?\{([^}]*)\}/gs)].filter((m) => /timeZone/.test(m[1]!) && /day: "2-digit"/.test(m[1]!) && !/hour/.test(m[1]!));
      expect([f, dayFormatters.length]).toEqual([f, 0]);
    }
  });
});

describe("A period switch never shows the last period's numbers (Last Month after This Month)", () => {
  const dec = readKey({ preset: "this_month", vehicleId: "", driverId: "", source: "", category: "", day: "2026-12-01" });
  const nov = readKey({ preset: "last_month", vehicleId: "", driverId: "", source: "", category: "", day: "2026-12-01" });
  const decemberRead = { key: dec, value: { revenueCents: 0, from: "2026-12-01", through: "2026-12-31" } };

  test("a December read is never returned for Last Month, and comes back for This Month", () => {
    expect(dec).not.toBe(nov);
    expect(readFor(decemberRead, nov)).toBeNull();
    expect(readFor(decemberRead, dec)).toEqual(decemberRead.value);
    expect(readFor(null, dec)).toBeNull();
  });

  test("equal params give equal keys: order and empty filters do not matter", () => {
    expect(readKey({ b: "x", a: 1, c: "" })).toBe(readKey({ a: 1, b: "x", d: undefined, e: null }));
    expect(readKey({ preset: "custom", from: "2026-11-01", through: "2026-11-15" })).not.toBe(readKey({ preset: "custom", from: "2026-11-01", through: "2026-11-30" }));
    expect(readKey({ day: "2026-11-30", preset: "this_month" })).not.toBe(readKey({ day: "2026-12-01", preset: "this_month" }));
  });

  test("while the new period loads (or after it fails) the cards say Loading or Error, never ready with old totals", () => {
    const base = readFor(decemberRead, nov) as never;
    expect(kpiCardStatus({ base, baseLoading: true, baseProblem: null, listOnly: false, listSection: false, list: null })).toBe("loading");
    expect(kpiCardStatus({ base, baseLoading: false, baseProblem: "Timed Out", listOnly: false, listSection: false, list: null })).toBe("error");
  });

  const read = (p: string) => readFileSync(p, "utf8");
  test("every period-filtered read shows only the result read for its exact params", () => {
    const pnl = read("src/components/admin/OwnerPnlPanel.tsx");
    expect(pnl).not.toContain("setResponse(");
    expect(pnl).toContain("}, [read, enabled, key, expensesTick]);");
    const vpl = read("src/components/admin/ExpensesPanel.tsx");
    expect(vpl).toContain("const key = readKey({ from, to });");
    expect(vpl).toContain("const fresh = readFor(stored, key);");
    expect(vpl).not.toMatch(/setRows\(res\.rows\)/);
    const unified = read("src/components/admin/UnifiedFinancePanel.tsx");
    expect(unified).toContain("const response = readFor(stored, requestKey);");
    expect(unified).not.toContain("setResponse(");
    const partner = read("src/components/admin/PartnerStatementPanel.tsx");
    expect(partner).toContain("const response = readFor(stored, key);");
    expect(partner).toMatch(/readKey\(\{ period, partnerId \}\)/);
  });

  test("the Revenue and Expense lists never keep rows read for another period", () => {
    for (const [file, id] of [["src/components/admin/accounting/ExpenseLedger.tsx", "expense-ledger"], ["src/components/admin/accounting/RevenueLedger.tsx", "revenue-ledger"]] as const) {
      const src = read(file);
      expect(src).toContain("if (!res || resFilterKey !== filterKey) {");
      expect(src).toContain(`data-testid="${id}-error"`);
      expect(src).not.toContain("if (loading && (!res || resFilterKey !== filterKey))");
    }
    const reimb = read("src/components/admin/RenterReimbursements.tsx");
    expect(reimb).toContain("const rows = rowsKey === readKey ? readRows : EMPTY_ROWS;");
    expect(reimb).toContain('data-testid="reimbursements-error"');
    // The Revenue list key carries the period, so Last Month is a different read.
    const panel = read("src/components/admin/accounting/AccountingPanel.tsx");
    expect(panel).toMatch(/const revenueParams: RevenueParams = \{\s*preset: filters\.period/);
  });
});

describe("Revenue Vs Expenses: the latest month is always the far right bar (t913u)", () => {
  // Dec 1, 2026, 10:00 AM ET. Late at night ET is still Dec 1 too.
  const NOW = new Date("2026-12-01T15:00:00Z");
  const LATE = new Date("2026-12-02T04:30:00Z");
  const span = (preset: Parameters<typeof resolvePnlRange>[0]["preset"], now = NOW, from: string | null = null, through: string | null = null) => {
    const r = resolvePnlRange({ preset, now, from, through })!;
    return { from: r.trendFrom, through: r.trendThrough };
  };

  test("This Month ends at the current ET month with 12 months filled to the left", () => {
    expect(span("this_month")).toEqual({ from: "2026-01-01", through: "2026-12-01" });
    expect(span("this_month", LATE)).toEqual({ from: "2026-01-01", through: "2026-12-01" });
  });

  test("Last Month anchors the right edge at November", () => {
    expect(span("last_month")).toEqual({ from: "2025-12-01", through: "2026-11-30" });
  });

  test("short periods still fill 12 months; long periods keep every month back to their start", () => {
    for (const preset of ["this_quarter", "last_quarter", "last_90", "ytd"] as const) {
      const s = span(preset);
      const end = s.through.slice(0, 7);
      const [y, m] = end.split("-").map(Number);
      const months = (y! * 12 + m!) - (Number(s.from.slice(0, 4)) * 12 + Number(s.from.slice(5, 7))) + 1;
      expect(months).toBeGreaterThanOrEqual(TREND_MIN_MONTHS);
      expect(s.through <= "2026-12-01").toBe(true);
    }
    expect(span("last_quarter").through).toBe("2026-09-30");
    expect(span("custom", NOW, "2026-11-01", "2026-11-15")).toEqual({ from: "2025-12-01", through: "2026-11-15" });
    expect(span("custom", NOW, "2024-03-10", "2026-11-15")).toEqual({ from: "2024-03-10", through: "2026-11-15" });
    expect(trendSpan("this_month", { from: "2026-12-01", through: "2026-12-31" } as never, "2026-12-01")).toEqual({ from: "2026-01-01", through: "2026-12-01" });
  });

  test("the chart columns share the full width and open scrolled to the latest month", () => {
    const src = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
    const chart = src.slice(src.indexOf("function TrendChart("), src.indexOf("function Bar("));
    expect(chart).toContain("gridTemplateColumns: `repeat(${points.length}, minmax(3.5rem, 1fr))`");
    expect(chart).toContain("grid w-full");
    expect(chart).toContain("el.scrollLeft = el.scrollWidth");
    expect(chart).not.toContain("min-w-max");
    expect(chart).not.toContain("w-14");
    // Pastel series colors stay.
    expect(chart).toContain("PNL_REVENUE");
    expect(chart).toContain("PNL_NET_LOSS");
  });
});

describe("One compact range line under the cards (t918u)", () => {
  const DEC1 = new Date("2026-12-01T15:00:00Z");
  test("This Month vs Last Month in the current year has no year and no dashes", () => {
    const line = compactRange("2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30", DEC1);
    expect(line).toBe("Dec 1 to Dec 31 vs Nov 1 to Nov 30");
    expect(line).not.toMatch(/[\u2013\u2014]/);
  });
  test("years show when the ranges cross years or are not this year", () => {
    expect(compactRange("2026-01-01", "2026-01-31", "2025-12-01", "2025-12-31", DEC1)).toBe("Jan 1, 2026 to Jan 31, 2026 vs Dec 1, 2025 to Dec 31, 2025");
    expect(compactRange("2025-01-01", "2025-12-31", "2024-01-01", "2024-12-31", DEC1)).toBe("Jan 1, 2025 to Dec 31, 2025 vs Jan 1, 2024 to Dec 31, 2024");
    // Late on Dec 31 ET is still that year; Jan 1 UTC must not add years.
    expect(compactRange("2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30", new Date("2027-01-01T03:00:00Z"))).toBe("Dec 1 to Dec 31 vs Nov 1 to Nov 30");
  });
  test("one day shows one date; no compare shows one range; bad input shows nothing", () => {
    expect(compactRange("2026-12-01", "2026-12-01", "2026-11-30", "2026-11-30", DEC1)).toBe("Dec 1 vs Nov 30");
    expect(compactRange("2026-11-01", "2026-11-30", null, null, DEC1)).toBe("Nov 1 to Nov 30");
    expect(compactRange(null, "2026-11-30", null, null, DEC1)).toBe("");
  });
  test("the old two lines are gone: no period on the summary line, no long range in the report", () => {
    const panel = readFileSync("src/components/admin/accounting/AccountingPanel.tsx", "utf8");
    expect(panel).toContain('filterSummary(filters, keys.filter((key) => key !== "period"), summaryLabels)');
    expect(panel).toContain("[rangeLine, filtersLine].filter(Boolean)");
    expect(panel).not.toContain("filterSummary(filters, keys, summaryLabels, dayNow);");
    const report = readFileSync("src/components/admin/OwnerPnlPanel.tsx", "utf8");
    expect(report).not.toContain("Compared With");
    expect(report).not.toContain("formatDateUs(view.from)");
    const toolbar = readFileSync("src/components/admin/accounting/AccountingToolbar.tsx", "utf8");
    expect(toolbar).toContain("if (!left && !right && !note) return null;");
    expect(toolbar).toMatch(/data-testid="accounting-summary"[^>]*>|text-\[12px\] text-\[#55555E\]/);
  });
});

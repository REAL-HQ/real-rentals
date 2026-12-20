import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { donutTotalFontPx, expensesByCategory, expenseNetAmount } from "../src/lib/expense-category-breakdown";
import { COLLECTION_FILL, COLLECTION_TRACK } from "../src/components/admin/CollectionProgressBar";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("collection progress pill", () => {
  test("uses the bright Actual Net green on a light gray rounded track", () => {
    expect(COLLECTION_FILL).toBe("#3AD35C");
    expect(COLLECTION_TRACK).toBe("#F1F5F9");
    const bar = read("src/components/admin/CollectionProgressBar.tsx");
    expect(bar).toContain("rounded-full");
    expect(bar).toContain("#3AD35C");
    expect(bar).toContain("#F1F5F9");
    expect(read("src/components/admin/accounting/WeekCalendar.tsx")).toContain("CollectionProgressBar");
    expect(read("src/components/admin/accounting/WeekCalendar.tsx")).toContain("payments-collection-progress");
    expect(read("src/components/admin/accounting/FleetPerformancePanel.tsx")).toContain("CollectionProgressBar");
  });
});

describe("expenses by category", () => {
  test("nets repaid and upcoming rows, then sorts highest spend first", () => {
    expect(expenseNetAmount({ category: "fuel", amount: 40, repaid_cents: 500 })).toBe(35);
    expect(expenseNetAmount({ category: "fuel", amount: 40, upcoming: true })).toBe(0);
    const { total, slices } = expensesByCategory([
      { category: "fuel", category_label: "Fuel", amount: 40 },
      { category: "repair", category_label: "Repair", amount: 1250000 },
      { category: "fuel", category_label: "Fuel", amount: 10 },
      { category: "insurance", category_label: "Insurance Premium", amount: 200, upcoming: true },
    ]);
    expect(total).toBe(1250050);
    expect(slices.map((s) => s.key)).toEqual(["repair", "fuel"]);
    expect(slices[0]!.amount).toBe(1250000);
    expect(slices[0]!.pct).toBe(100);
    expect(slices[1]!.pct).toBe(0.1);
  });
  test("the Expenses ledger mounts the category card and shared table chrome", () => {
    const panel = read("src/components/admin/accounting/AccountingPanel.tsx");
    const ledger = read("src/components/admin/accounting/ExpenseLedger.tsx");
    const cards = read("src/components/admin/accounting/KpiCards.tsx");
    expect(panel).toContain("<ExpensesByCategory");
    expect(read("src/components/admin/accounting/ExpensesByCategory.tsx")).toContain("Expenses By Category");
    expect(donutTotalFontPx("$8,450.00")).toBe(21);
    expect(donutTotalFontPx("$248,500.00")).toBe(19);
    expect(donutTotalFontPx("$1,252,878.90")).toBe(18);
    expect(donutTotalFontPx("$9,999,999.99")).toBe(18);
    expect(donutTotalFontPx("$12,528,789.00")).toBe(15);
    const donut = read("src/components/admin/accounting/ExpensesByCategory.tsx");
    expect(donut).toContain("tracking-tight tabular-nums");
    expect(donut).toContain("const size = 172");
    expect(donut).toContain("const stroke = 14");
    expect(donut).toContain("donutTotalFontPx(totalLabel)");
    expect(ledger).toContain("onError={() => setFailed(true)}");
    expect(ledger).toContain("expense-receipt-fallback");
    expect(ledger).toContain("FileText, Pencil, Receipt, Trash2");
    expect(ledger).toContain("isPdfReceipt(mime, name) ? FileText : Receipt");
    expect(ledger).toContain("VehicleRenterCell");
    expect(ledger).toContain('align={center ? "center" : "left"}');
    expect(ledger).toContain('label={c.label} align={center ? "center" : "left"}');
    expect(cards).toContain('tone: "green"');
    expect(cards).toContain('tone: "red"');
  });
});

describe("pricing stays weekly on the default table", () => {
  test("the Pricing table shows weekly rates and hides daily rent columns", () => {
    const panel = read("src/components/admin/accounting/PricingPanel.tsx");
    expect(panel).toContain('label="Weekly"');
    expect(panel).toContain('label="Suggested"');
    expect(panel).not.toContain('label="Daily"');
    expect(panel).not.toContain("suggestedDaily");
    expect(panel).not.toContain("Suggestions never change a price");
    expect(panel).toContain("VehicleRenterCell");
    expect(panel).toContain("<KpiCard");
  });
});

describe("performance KPI cards are white with gray icons", () => {
  test("all six Performance cards use the neutral white palette and gray glyphs", () => {
    const panel = read("src/components/admin/accounting/FleetPerformancePanel.tsx");
    expect(panel).toContain('tone="neutral"');
    expect(panel).toContain('titleColor="#374151"');
    expect(panel).toContain('iconColor="#6B7280"');
    expect(panel).not.toContain('tone: "blue"');
    expect(panel).not.toContain('tone: "yellow"');
    expect(panel).not.toContain('tone: "green"');
    expect(read("src/components/admin/accounting/KpiCards.tsx")).toContain('tone: "green"');
    expect(read("src/components/admin/accounting/PricingPanel.tsx")).toContain('tone: "green"');
    expect(read("src/components/admin/KpiCard.tsx")).toContain('neutral: { bg: "#FFFFFF", border: "#E5E7EB"');
  });
});

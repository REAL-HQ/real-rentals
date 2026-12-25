/** Display grouping for Earnings > Expenses. Pure: same net as the ledger Total. */
import { expenseCategoryLabel } from "./expense-category-label";
import { isVehicleCapitalExpense } from "./vehicle-purchase-expense";

export type ExpenseCategorySlice = {
  key: string;
  label: string;
  amount: number;
  pct: number;
  color: string;
};

export type ExpenseCategoryRow = {
  category: string;
  category_label?: string | null;
  amount: number;
  repaid_cents?: number | null;
  upcoming?: boolean;
};

/** Distinct category hues. Not status colors: a slice is a spend bucket, not a state. */
export const EXPENSE_CATEGORY_COLORS = [
  "#3AD35C",
  "#2563EB",
  "#DC2626",
  "#CA8A04",
  "#7C3AED",
  "#0891B2",
  "#EA580C",
  "#4F46E5",
  "#0F766E",
  "#BE185D",
  "#65A30D",
  "#9333EA",
  "#0369A1",
  "#B45309",
  "#475569",
] as const;

/** Center total size for the Expenses By Category donut. Longer amounts step down so the text stays inside the hole with a clear margin. */
export function donutTotalFontPx(label: string): number {
  const n = label.trim().length;
  if (n >= 14) return 15; // 8-figure, e.g. $12,528,789.00
  if (n >= 13) return 18; // 7-figure, e.g. $1,252,878.90
  if (n >= 11) return 19; // 6-figure, e.g. $248,500.00
  if (n >= 9) return 21; // 4-5 figure, e.g. $8,450.00
  return 22;
}

export function expenseNetAmount(row: ExpenseCategoryRow): number {
  if (row.upcoming) return 0;
  const cents = Math.round(Number(row.amount) * 100) - (row.repaid_cents ?? 0);
  return Math.max(0, cents) / 100;
}

export function expensesByCategory(rows: readonly ExpenseCategoryRow[], scope: "operating" | "all" = "all", fixedCents = 0): { total: number; slices: ExpenseCategorySlice[] } {
  const totals = new Map<string, { label: string; amount: number }>();
  for (const row of rows) {
    const amount = expenseNetAmount(row);
    if (amount <= 0) continue;
    const key = row.category || "other";
    if (scope === "operating" && isVehicleCapitalExpense(key)) continue;
    const label = expenseCategoryLabel(key);
    const prev = totals.get(key);
    totals.set(key, { label: prev?.label ?? label, amount: (prev?.amount ?? 0) + amount });
  }
  if (scope === "operating" && fixedCents > 0) {
    totals.set("fixed", { label: "Fixed", amount: Math.round(fixedCents) / 100 });
  }
  const ranked = [...totals.entries()]
    .map(([key, value]) => ({ key, label: value.label, amount: Math.round(value.amount * 100) / 100 }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
  const total = Math.round(ranked.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
  const slices = ranked.map((row, index) => ({
    ...row,
    pct: total > 0 ? Math.max(row.amount > 0 ? 0.1 : 0, Math.round((row.amount / total) * 1000) / 10) : 0,
    color: EXPENSE_CATEGORY_COLORS[index % EXPENSE_CATEGORY_COLORS.length]!,
  }));
  return { total, slices };
}

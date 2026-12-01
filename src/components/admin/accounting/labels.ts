import { EXPENSE_CATEGORIES } from "@/lib/expenses.functions";
import { REIMBURSEMENT_METHODS } from "@/lib/renter-reimbursements";
import { OWNER_INCOME_SOURCES } from "@/lib/owner-pnl";

const SMALL = new Set(["and", "or", "of", "to", "in", "on", "at", "by"]);
/** Title Case for stored labels ("Registration & tags" -> "Registration & Tags"). Display only. */
export function titleCase(text: string): string {
  return text
    .split(" ")
    .map((w, i) => (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
    .replace(/\s*\/\s*/g, " Or ");
}

export const EXPENSE_CATEGORY_OPTIONS = EXPENSE_CATEGORIES.map((c) => ({ value: c.value, label: titleCase(c.label) }));
export function expenseCategoryLabel(value: string | null | undefined): string {
  if (!value) return "Uncategorized";
  return EXPENSE_CATEGORY_OPTIONS.find((c) => c.value === value)?.label ?? (value === "unknown" ? "Unknown" : titleCase(value.replace(/_/g, " ")));
}

export const INCOME_SOURCE_OPTIONS = OWNER_INCOME_SOURCES.map((s) => ({ value: s.source, label: s.label }));
export const REIMBURSEMENT_METHOD_OPTIONS = REIMBURSEMENT_METHODS.map((m) => ({ value: m.value, label: m.label }));

export const REVENUE_STATUS_OPTIONS = [
  { value: "counted", label: "Counted" },
  { value: "unattributed", label: "No Vehicle" },
  { value: "deposit", label: "Held Funds" },
  { value: "unmatched", label: "Unmatched" },
];
export const RECEIPT_STATUS_OPTIONS = [
  { value: "receipt", label: "Has Receipt" },
  { value: "missing", label: "Missing Receipt" },
];

/** Expense payment method text as stored, in Title Case. */
const ACRONYMS = new Set(["ach", "eft"]);

export function methodLabel(value: string | null | undefined): string {
  if (!value?.trim()) return "-";
  const known = REIMBURSEMENT_METHODS.find((m) => m.value === value.trim().toLowerCase());
  if (known) return known.label;
  const raw = value.trim().replace(/_/g, " ");
  return ACRONYMS.has(raw.toLowerCase()) ? raw.toUpperCase() : titleCase(raw);
}

export function money(n: number | null | undefined): string {
  if (n == null) return "-";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
export function moneyCents(cents: number | null | undefined): string {
  if (cents == null) return "-";
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

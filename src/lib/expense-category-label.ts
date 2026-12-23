/**
 * Title Case labels for vehicle expense categories. Display only: the ledger
 * still stores the lowercase slug. GPS stays GPS. Pure, so the browser and
 * tests share one map.
 */
export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  registration: "Registration",
  insurance: "Insurance",
  maintenance: "Maintenance",
  repair: "Repair",
  tires: "Tires",
  fuel: "Fuel",
  cleaning: "Cleaning",
  towing: "Towing",
  parking: "Parking",
  tolls: "Tolls",
  finance: "Finance",
  purchase: "Purchase",
  onboarding: "Onboarding",
  gps: "GPS",
  other: "Other",
  reimbursement: "Reimbursement",
  fees: "Fees",
  ticket: "Ticket",
};

const SMALL = new Set(["and", "or", "of", "to", "in", "on", "at", "by"]);

function titleCaseWords(text: string): string {
  return text
    .split(" ")
    .filter(Boolean)
    .map((word, i) => {
      if (word.toUpperCase() === "GPS") return "GPS";
      if (i > 0 && SMALL.has(word.toLowerCase())) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

/** Title Case label for a stored category slug. Never returns the raw lowercase slug. */
export function expenseCategoryLabel(value: string | null | undefined): string {
  if (!value?.trim()) return "Uncategorized";
  const key = value.trim().toLowerCase();
  if (EXPENSE_CATEGORY_LABELS[key]) return EXPENSE_CATEGORY_LABELS[key]!;
  if (key === "unknown") return "Unknown";
  return titleCaseWords(value.trim().replace(/_/g, " "));
}

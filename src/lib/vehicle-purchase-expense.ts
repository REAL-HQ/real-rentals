/**
 * Vehicle purchase costs on the expense ledger (vehicle_expenses.category).
 * Earnings Overview treats these as capital, not operating cost. The Expenses
 * ledger still lists, logs, and edits them. Vehicle ROI uses the same match
 * for Purchase Cost.
 *
 * Live rows use `purchase`. `vehicle_purchase` and `acquisition` are defensive
 * matches for older or imported labels. Comparison is case-insensitive.
 */
export const VEHICLE_PURCHASE_CATEGORIES = ["purchase", "vehicle_purchase", "acquisition"] as const;

const PURCHASE = new Set<string>(VEHICLE_PURCHASE_CATEGORIES);

export function isVehiclePurchaseExpense(category: string | null | undefined): boolean {
  return PURCHASE.has((category ?? "").trim().toLowerCase());
}

/** Sum of purchase-category cents from a P&L category list or a car's expense parts. */
export function purchaseCentsFromExpenseGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
): number {
  let cents = 0;
  for (const row of groups ?? []) {
    if (isVehiclePurchaseExpense(row.category) && Number.isSafeInteger(row.cents)) cents += row.cents;
  }
  return cents;
}

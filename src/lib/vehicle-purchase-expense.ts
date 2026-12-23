/**
 * Vehicle purchase and onboarding costs on the expense ledger
 * (vehicle_expenses.category). Earnings Overview treats both as capital, not
 * operating cost. The Expenses ledger still lists, logs, and edits them.
 * Vehicle ROI uses the same match for Invested (Purchase + Onboarding).
 *
 * Live purchase rows use `purchase`. `vehicle_purchase` and `acquisition` are
 * defensive matches for older or imported labels. Comparison is case-insensitive.
 */
export const VEHICLE_PURCHASE_CATEGORIES = ["purchase", "vehicle_purchase", "acquisition"] as const;
export const ONBOARDING_EXPENSE_CATEGORY = "onboarding" as const;

const PURCHASE = new Set<string>(VEHICLE_PURCHASE_CATEGORIES);

export function isVehiclePurchaseExpense(category: string | null | undefined): boolean {
  return PURCHASE.has((category ?? "").trim().toLowerCase());
}

export function isOnboardingExpense(category: string | null | undefined): boolean {
  return (category ?? "").trim().toLowerCase() === ONBOARDING_EXPENSE_CATEGORY;
}

/** Purchase, acquisition aliases, and Onboarding: capital left out of Earnings Overview. */
export function isCapitalOrOnboardingExpense(category: string | null | undefined): boolean {
  return isVehiclePurchaseExpense(category) || isOnboardingExpense(category);
}

function centsFromGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
  match: (category: string | null | undefined) => boolean,
): number {
  let cents = 0;
  for (const row of groups ?? []) {
    if (match(row.category) && Number.isSafeInteger(row.cents)) cents += row.cents;
  }
  return cents;
}

/** Sum of purchase-category cents from a P&L category list or a car's expense parts. */
export function purchaseCentsFromExpenseGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
): number {
  return centsFromGroups(groups, isVehiclePurchaseExpense);
}

/** Sum of Onboarding-category cents from a P&L category list or a car's expense parts. */
export function onboardingCentsFromExpenseGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
): number {
  return centsFromGroups(groups, isOnboardingExpense);
}

/** Purchase + Onboarding cents. Overview subtracts this; Vehicle ROI Invested uses it. */
export function capitalOrOnboardingCentsFromExpenseGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
): number {
  return centsFromGroups(groups, isCapitalOrOnboardingExpense);
}

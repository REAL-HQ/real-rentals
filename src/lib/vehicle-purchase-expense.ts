/**
 * Vehicle purchase and onboarding costs on the expense ledger
 * (vehicle_expenses.category). Earnings Overview treats these as capital, not
 * operating cost. The Expenses ledger still lists, logs, and edits them. ROI
 * uses the same match for Invested (Purchase + Onboarding).
 *
 * Live purchase rows use `purchase`. `vehicle_purchase` and `acquisition` are
 * defensive matches for older or imported labels. Comparison is case-insensitive.
 */
export const VEHICLE_PURCHASE_CATEGORIES = ["purchase", "vehicle_purchase", "acquisition"] as const;
export const VEHICLE_ONBOARDING_CATEGORIES = ["onboarding"] as const;
export const VEHICLE_CAPITAL_CATEGORIES = [...VEHICLE_PURCHASE_CATEGORIES, ...VEHICLE_ONBOARDING_CATEGORIES] as const;

const PURCHASE = new Set<string>(VEHICLE_PURCHASE_CATEGORIES);
const ONBOARDING = new Set<string>(VEHICLE_ONBOARDING_CATEGORIES);
const CAPITAL = new Set<string>(VEHICLE_CAPITAL_CATEGORIES);

const keyOf = (category: string | null | undefined) => (category ?? "").trim().toLowerCase();

export function isVehiclePurchaseExpense(category: string | null | undefined): boolean {
  return PURCHASE.has(keyOf(category));
}

export function isVehicleOnboardingExpense(category: string | null | undefined): boolean {
  return ONBOARDING.has(keyOf(category));
}

/** Purchase or onboarding: capital on Overview, Invested on ROI. */
export function isVehicleCapitalExpense(category: string | null | undefined): boolean {
  return CAPITAL.has(keyOf(category));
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

/** Sum of purchase + onboarding cents. Overview leaves these out; ROI Invested keeps them. */
export function capitalCentsFromExpenseGroups(
  groups: readonly { category: string; cents: number }[] | null | undefined,
): number {
  let cents = 0;
  for (const row of groups ?? []) {
    if (isVehicleCapitalExpense(row.category) && Number.isSafeInteger(row.cents)) cents += row.cents;
  }
  return cents;
}

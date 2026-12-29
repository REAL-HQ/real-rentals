/**
 * Vehicles list titles (Dolmar, Dec 28 2026).
 *
 * The desktop Vehicles list now has its own Year column, so the Vehicle title
 * there drops the year ("Ford Fusion" instead of "2015 Ford Fusion").
 * Hybrid vehicles get "Hybrid" added to the title ("Ford Fusion Hybrid") so the
 * team can tell them apart at a glance. Views without a Year column (the Cards
 * view and the mobile list cards) keep the year and still get "Hybrid".
 *
 * A car counts as a hybrid when its fuel type, trim or model says "hybrid"
 * (for example fuel_type "hybrid", trim "Hybrid SE" or "Titanium Hybrid").
 * "Hybrid" is never added twice when the model already contains it.
 */

export type VehiclesListTitleInput = {
  year?: number | string | null;
  make?: string | null;
  model?: string | null;
  trim?: string | null;
  fuel_type?: string | null;
};

const HYBRID = /\bhybrid\b/i;

const clean = (v: unknown) => (v == null ? "" : String(v).trim());

export function isHybridVehicle(v: VehiclesListTitleInput | null | undefined): boolean {
  if (!v) return false;
  return [v.fuel_type, v.trim, v.model].some((part) => HYBRID.test(clean(part)));
}

/** Model text with "Hybrid" appended for hybrid cars, unless the model already says it. */
export function vehiclesListModel(v: VehiclesListTitleInput | null | undefined, normalize: (s: string) => string = (s) => s): string {
  const model = normalize(clean(v?.model));
  if (!isHybridVehicle(v) || HYBRID.test(model)) return model;
  return [model, "Hybrid"].filter(Boolean).join(" ");
}

/**
 * Title for the Vehicles list.
 * includeYear=false is the desktop list, where the Year column shows the year.
 */
export function vehiclesListTitle(
  v: VehiclesListTitleInput | null | undefined,
  options: { includeYear: boolean },
  normalize: (s: string) => string = (s) => s,
): string {
  return [
    options.includeYear ? clean(v?.year) : "",
    normalize(clean(v?.make)),
    vehiclesListModel(v, normalize),
  ].filter(Boolean).join(" ");
}

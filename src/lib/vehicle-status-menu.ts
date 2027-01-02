// Status choices behind the Vehicles list Availability pill caret.
//
// The list offers the same statuses, in the same order and with the same
// labels, as the Status select in VehicleEditorDrawer (VEHICLE_STATUSES in
// vehicles.functions.ts). A change goes through the editor's own save path
// (updateVehicleSection, section "identity", field "status"), so every rule
// the editor enforces applies here too. The two exceptions are the lifecycle
// moves that have their own audited actions:
//   - Archived is written only by Archive Vehicle (required reason), so
//     choosing Archived opens the existing Unlist dialog, the same thing the
//     old "Unlisted" menu item did.
//   - An Unlisted or Retired car comes back only through Relist / Return To
//     Fleet (restoreVehicle), which the menu keeps.
import { VEHICLE_STATUSES } from "@/lib/vehicles.functions";
import { vehicleListDisplayStatus } from "@/lib/vehicles-list";

export type VehicleStatusOption = { value: string; label: string };

/** Every status the editor's Status select offers, same order and labels. */
export const VEHICLE_STATUS_MENU_OPTIONS: readonly VehicleStatusOption[] = VEHICLE_STATUSES.map((s) => ({
  value: s.value,
  label: s.label,
}));

type StatusRow = { status?: unknown; archived_at?: unknown; on_rent?: boolean };

/**
 * The status the menu checks. Matches the pill: a running rental reads Rented,
 * Retired wins over an archive stamp, and an archive stamp reads Archived.
 */
export function vehicleStatusMenuCurrent(v: StatusRow): string {
  const display = vehicleListDisplayStatus(v);
  return display === "on_rent" ? "rented" : display;
}

export type VehicleStatusMenuChoice =
  | { kind: "none" }
  | { kind: "archive" }
  | { kind: "save"; status: string };

/** What picking `next` does for a car whose checked status is `current`. */
export function vehicleStatusMenuChoice(current: string, next: string): VehicleStatusMenuChoice {
  if (next === current) return { kind: "none" };
  if (next === "archived") return { kind: "archive" };
  return { kind: "save", status: next };
}

/** The restore action an Unlisted or Retired car keeps in its menu, if any. */
export function vehicleStatusMenuRestore(v: StatusRow): "Relist" | "Return To Fleet" | null {
  const display = vehicleListDisplayStatus(v);
  if (display === "retired") return "Return To Fleet";
  if (display === "archived") return "Relist";
  return null;
}

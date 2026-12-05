import { vinLast6 } from "@/lib/vehicle-label";

/** Loose vehicle shape every list can fill in; all fields optional. */
export type VehicleCellInput = {
  year?: number | string | null;
  make?: string | null;
  model?: string | null;
  /** Pre-built "2013 Ford Fusion" (or "Unit 4 · 2013 Ford Fusion · PLATE") label when parts are not on hand. */
  label?: string | null;
  plate?: string | null;
  vin?: string | null;
  vinLast6?: string | null;
  unitNumber?: string | null;
  /** Staff thumbnail path when the parent list already has it. */
  thumbnailPath?: string | null;
};

export type VehicleCellParts = {
  title: string;
  plate: string | null;
  vinLast6: string | null;
  unit: string | null;
  /** Plate · VIN …123456 (the unit number is never shown); "—" when none are known. */
  detailLine: string;
};

const clean = (v: unknown) => (v == null ? "" : String(v).trim());

/** Staff vehicle ids are UUIDs. A non-UUID in a card batch would fail the whole read. */
export const VEHICLE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isVehicleUuid(id: string | null | undefined): id is string {
  return !!id && VEHICLE_UUID.test(id);
}

/** Pull the "year make model" part out of a joined label like "Unit 4 · 2013 Ford Fusion · ABC123". */
function titleFromLabel(label: string, unit: string, plate: string): string {
  const bits = label.split(" · ").map((b) => b.trim()).filter(Boolean);
  const kept = bits.filter((b) => b !== unit && b !== `Unit ${unit}` && !/^Unit\s/i.test(b) && b.toUpperCase() !== plate && !/^VIN\b/i.test(b));
  return kept[0] ?? "";
}

/** Last " · " segment when it looks like a plate, not a year/make/model. */
function plateFromLabel(label: string, unit: string): string {
  const bits = label.split(" · ").map((b) => b.trim()).filter(Boolean);
  if (bits.length < 2) return "";
  const last = bits[bits.length - 1] ?? "";
  if (/^VIN\b/i.test(last) || /^\d{4}$/.test(last)) return "";
  if (last === unit || last.toUpperCase() === `UNIT ${unit}`.toUpperCase()) return "";
  const compact = last.replace(/[\s-]/g, "");
  if (compact.length < 2 || compact.length > 8 || !/^[A-Z0-9]+$/i.test(compact)) return "";
  return last.toUpperCase();
}

function vinLast6FromLabel(label: string): string {
  const match = label.match(/VIN\s*[….]{1,3}\s*([A-Z0-9]{6})\b/i);
  return match?.[1] ? match[1].toUpperCase() : "";
}

export function vehicleCellParts(v: VehicleCellInput | null | undefined): VehicleCellParts {
  const unit = clean(v?.unitNumber);
  const plate = clean(v?.plate).toUpperCase() || plateFromLabel(clean(v?.label), unit);
  const ymm = [clean(v?.year), clean(v?.make), clean(v?.model)].filter(Boolean).join(" ");
  const title = ymm || titleFromLabel(clean(v?.label), unit, plate) || (unit ? `Unit ${unit}` : "Vehicle Not Listed");
  const last6 = clean(v?.vinLast6) || vinLast6(v?.vin) || vinLast6FromLabel(clean(v?.label));
  const detailLine =
    [plate || null, last6 ? `VIN …${last6}` : null].filter(Boolean).join(" · ") || "—";
  return { title, plate: plate || null, vinLast6: last6 || null, unit: unit || null, detailLine };
}

/** Merge a fetched card over a list-row fallback so a failed or pending read still shows plate, VIN and photo. */
export function linkedVehicleDisplay(
  fallback?: VehicleCellInput | null,
  card?: (VehicleCellInput & { thumbnailPath?: string | null }) | null,
  thumbnailPath?: string | null,
): { vehicle: VehicleCellInput | null | undefined; thumbnailPath: string | null; parts: VehicleCellParts } {
  const vehicle = card ? { ...fallback, ...card } : fallback;
  const thumb = card?.thumbnailPath || thumbnailPath || fallback?.thumbnailPath || null;
  return { vehicle, thumbnailPath: thumb, parts: vehicleCellParts(vehicle) };
}

/** Normalize getVehicleCards results (array or `{ data: array }`). */
export function vehicleCardsFromResponse<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)) {
    return (raw as { data: T[] }).data;
  }
  return [];
}

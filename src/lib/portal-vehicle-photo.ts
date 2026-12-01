import {
  chooseVehicleThumbnailPaths,
  vehicleListThumbnailKey,
  type VehicleThumbnailMedia,
} from "@/lib/vehicle-thumbnail";

export type PortalVehicleMedia = VehicleThumbnailMedia & {
  kind: "original" | "ai_enhanced";
  storage_bucket: string;
  review_status?: "pending" | "approved" | "rejected" | null;
  is_primary: boolean;
  sort_order: number;
  created_at: string;
};

function displayOrder(a: PortalVehicleMedia, b: PortalVehicleMedia): number {
  return Number(b.is_primary) - Number(a.is_primary)
    || a.sort_order - b.sort_order
    || Date.parse(a.created_at) - Date.parse(b.created_at);
}

/**
 * The renter-facing representation of the car: an approved enhancement when
 * one exists, otherwise the same staff-confirmed original used by Vehicles.
 * Pickup/return condition media is deliberately not part of this selection.
 */
export function choosePortalVehiclePhoto(
  vehicleId: string,
  media: PortalVehicleMedia[],
  thumbnailSetting: unknown,
): { storage_bucket: string; storage_path: string } | null {
  const enhanced = media
    .filter((photo) => photo.vehicle_id === vehicleId && photo.kind === "ai_enhanced" && photo.review_status === "approved")
    .sort(displayOrder)[0];
  if (enhanced) return { storage_bucket: enhanced.storage_bucket, storage_path: enhanced.storage_path };

  const originals = media
    .filter((photo) => photo.vehicle_id === vehicleId && photo.kind === "original")
    .sort(displayOrder);
  const path = chooseVehicleThumbnailPaths(originals, [
    { key: vehicleListThumbnailKey(vehicleId), value: thumbnailSetting },
  ]).get(vehicleId);
  const original = originals.find((photo) => photo.storage_path === path);
  return original ? { storage_bucket: original.storage_bucket, storage_path: original.storage_path } : null;
}

/** A vehicle_media row as read for the published listing fallback. */
export type PortalListingMedia = {
  vehicle_id: string;
  kind: string;
  storage_bucket: string;
  storage_path: string;
  published?: boolean | null;
  is_primary: boolean;
  sort_order: number;
  created_at: string;
};

/**
 * Fallback photo for the renter's car: the published listing photo (primary
 * first), served same-origin by /api/public/vehicle-photos/*. It never
 * expires, so the card still shows the car when the signed renter photo
 * fails to load or there is none. Only published rows in vehicle-photos.
 */
export function choosePortalListingPhotoUrl(vehicleId: string, media: PortalListingMedia[]): string | null {
  const best = media
    .filter((m) => m.vehicle_id === vehicleId && m.published === true && m.storage_bucket === "vehicle-photos" && !!m.storage_path)
    .sort((a, b) => displayOrder(a as unknown as PortalVehicleMedia, b as unknown as PortalVehicleMedia))[0];
  if (!best) return null;
  return `/api/public/vehicle-photos/${best.storage_path.split("/").map(encodeURIComponent).join("/")}`;
}

/** The photo URLs the portal tries in order: renter photo, then listing photo. No repeats, no blanks. */
export function portalVehiclePhotoCandidates(v: { photo?: string | null; photo_fallback?: string | null } | null | undefined): string[] {
  if (!v) return [];
  return [...new Set([v.photo, v.photo_fallback].filter((u): u is string => typeof u === "string" && u.trim() !== ""))];
}

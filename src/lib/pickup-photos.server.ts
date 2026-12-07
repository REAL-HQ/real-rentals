/**
 * Are pickup photos on file for this renter's rental on this car?
 *
 * Read-only. Pickup photos live in condition_media with phase "checkout"
 * (FLEET's inspection-photo endpoint and the staff checklist both save there).
 * They count for the renter's own open or running rental on this car, or, for
 * the staff checklist before a rental exists, for this applicant on this car.
 * A photo from an earlier rental or another car never counts.
 *
 * A failed read answers false, so an error can never turn the step green.
 */
type Admin = { from: (table: string) => any };

export const PICKUP_PHOTO_PHASE = "checkout";
/** The renter's rental statuses a pickup photo can belong to. */
export const PICKUP_PHOTO_RENTAL_STATUSES: readonly string[] = ["pending_reservation", "reserved", "active"];
/** Caption the staff checklist puts on a photo added before a rental exists. */
export const pickupPhotoCaption = (applicationId: string) => `Pickup Inspection · ${applicationId}`;

export async function pickupPhotosOnFile(
  admin: Admin,
  input: { applicationId: string; vehicleId: string | null },
): Promise<boolean> {
  if (!input.vehicleId) return false;
  try {
    const rentals = await admin
      .from("rentals")
      .select("id")
      .eq("application_id", input.applicationId)
      .eq("vehicle_id", input.vehicleId)
      .in("status", [...PICKUP_PHOTO_RENTAL_STATUSES]);
    if (rentals?.error) return false;
    const rentalIds = new Set(((rentals?.data ?? []) as { id: string }[]).map((r) => String(r.id)));
    const media = await admin
      .from("condition_media")
      .select("id,rental_id,application_id,caption")
      .eq("vehicle_id", input.vehicleId)
      .eq("phase", PICKUP_PHOTO_PHASE)
      .order("created_at", { ascending: false })
      .limit(500);
    if (media?.error || !Array.isArray(media?.data)) return false;
    const caption = pickupPhotoCaption(input.applicationId);
    return (media.data as { rental_id: string | null; application_id: string | null; caption: string | null }[]).some((m) =>
      m.rental_id
        ? rentalIds.has(String(m.rental_id))
        : m.application_id === input.applicationId || m.caption === caption,
    );
  } catch {
    return false;
  }
}

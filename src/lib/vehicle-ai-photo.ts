/**
 * AI listing photo for the Vehicles cards and Fleet Calendar (VIB-332).
 * vehicles.photos holds the listing photos in display order. A photo counts as
 * an AI image only when its vehicle_media row says provenance "ai_generated"
 * (the Photo Studio output). Uploaded originals never qualify, so a car with
 * no AI photo gets the neutral placeholder instead of a driveway shot.
 */
export type AiPhotoMedia = { vehicle_id?: unknown; storage_path?: unknown; provenance?: unknown };

export function chooseAiListingPhotos(
  vehicles: ReadonlyArray<{ id: string; photos?: unknown }>,
  media: ReadonlyArray<AiPhotoMedia>,
): Map<string, string> {
  const ai = new Set<string>();
  for (const m of media) {
    if (String(m.provenance ?? "") !== "ai_generated") continue;
    if (typeof m.storage_path === "string" && m.storage_path) ai.add(String(m.vehicle_id ?? "") + "|" + m.storage_path);
  }
  const out = new Map<string, string>();
  for (const v of vehicles) {
    const photos = Array.isArray(v.photos) ? v.photos : [];
    for (const p of photos) {
      if (typeof p !== "string" || !p) continue;
      if (ai.has(v.id + "|" + p)) {
        out.set(v.id, p);
        break;
      }
    }
  }
  return out;
}

/** Next Payment tone: red only when the due date is before today (ET) and unpaid. Due today is never overdue. */
export function nextPaymentTone(nextPaymentDue: string | null | undefined, today: string): "overdue" | "upcoming" | "none" {
  const due = typeof nextPaymentDue === "string" ? nextPaymentDue.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return "none";
  return due < today ? "overdue" : "upcoming";
}

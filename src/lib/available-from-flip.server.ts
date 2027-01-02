/**
 * Dated availability, the automatic flip. On its available_from day (Eastern
 * time, from 12:00 AM) a car in Maintenance or Unavailable switches to
 * Available, then available_from is cleared so a later manual status change
 * is never undone by this sweep. Runs from the every-5-minutes automations
 * cron, so it lands within 5 minutes of midnight ET and is safe to repeat.
 *
 * Never flips: a car on an active rental, a car that fails the Rental Ready
 * rules (public.vehicle_rental_ready_missing, the same check the status
 * trigger enforces), an archived row, or any status other than Maintenance or
 * Unavailable (Sold, Retired, Archived, Rented, Reserved and the rest are
 * left alone). A skipped car keeps its date and is logged once per day.
 */
import { availableFromIso, easternTodayIso } from "@/lib/listing-availability";
import { rentalReadyItems } from "@/lib/vehicle-readiness";

export const FLIPPABLE_STATUSES = ["maintenance", "unavailable"] as const;

export type FlipCandidate = {
  id: string;
  status: string | null;
  available_from: string | null;
  archived_at?: string | null;
  unit_number?: string | null;
  license_plate?: string | null;
};

export type FlipDecision =
  | { id: string; action: "flip"; from: string; available_from: string }
  | { id: string; action: "skip"; reason: "on_rent" | "not_rental_ready" | "status" | "archived" | "not_due"; missing?: string[]; available_from: string | null };

/** Pure decision for one car. `missing` is the Rental Ready gaps (empty = ready). */
export function decideAvailableFromFlip(
  v: FlipCandidate,
  opts: { today: string; onRent: boolean; missing: string[] },
): FlipDecision {
  const from = availableFromIso(v);
  if (!from || from > opts.today) return { id: v.id, action: "skip", reason: "not_due", available_from: from };
  if (v.archived_at) return { id: v.id, action: "skip", reason: "archived", available_from: from };
  const status = String(v.status ?? "").trim().toLowerCase();
  if (!(FLIPPABLE_STATUSES as readonly string[]).includes(status)) return { id: v.id, action: "skip", reason: "status", available_from: from };
  if (opts.onRent) return { id: v.id, action: "skip", reason: "on_rent", available_from: from };
  if (opts.missing.length) return { id: v.id, action: "skip", reason: "not_rental_ready", missing: opts.missing, available_from: from };
  return { id: v.id, action: "flip", from: status, available_from: from };
}

type Admin = any;

async function rentalReadyMissing(admin: Admin, v: Record<string, unknown>): Promise<string[]> {
  try {
    const { data, error } = await admin.rpc("vehicle_rental_ready_missing", { _vehicle_id: v.id });
    if (!error && Array.isArray(data)) return data.map(String);
  } catch { /* fall back to the mirrored rules */ }
  return rentalReadyItems(v).filter((i) => !i.done).map((i) => i.label);
}

export type FlipRunResult = { today: string; due: number; flipped: string[]; skipped: Array<{ id: string; reason: string; missing?: string[] }>; errors: Array<{ id: string; error: string }> };

export async function flipDueAvailableFrom(admin: Admin, now: Date = new Date()): Promise<FlipRunResult> {
  const today = easternTodayIso(now);
  const result: FlipRunResult = { today, due: 0, flipped: [], skipped: [], errors: [] };
  const { data: rows, error } = await admin
    .from("vehicles")
    .select("id,status,available_from,archived_at,unit_number,license_plate,year,make,model,vin,weekly_rate")
    .not("available_from", "is", null)
    .lte("available_from", today)
    .in("status", [...FLIPPABLE_STATUSES])
    .limit(500);
  if (error) {
    // Before the migration adds available_from the read fails: nothing to do.
    result.errors.push({ id: "*", error: String(error.message ?? error) });
    return result;
  }
  const due = (rows ?? []) as Array<FlipCandidate & Record<string, unknown>>;
  result.due = due.length;
  if (!due.length) return result;

  const { data: active } = await admin
    .from("rentals")
    .select("vehicle_id")
    .eq("status", "active")
    .in("vehicle_id", due.map((v) => v.id));
  const onRent = new Set(((active ?? []) as Array<{ vehicle_id: string | null }>).map((r) => r.vehicle_id).filter(Boolean) as string[]);

  for (const v of due) {
    const missing = await rentalReadyMissing(admin, v);
    const d = decideAvailableFromFlip(v, { today, onRent: onRent.has(v.id), missing });
    const label = [v.unit_number, v.license_plate].filter(Boolean).join(" ") || v.id;
    if (d.action === "skip") {
      result.skipped.push({ id: v.id, reason: d.reason, missing: d.missing });
      await logOncePerDay(admin, v.id, today, {
        action: "vehicle.available_from_skipped",
        summary: `${label} not switched to Available on ${d.available_from}: ${d.reason === "not_rental_ready" ? `missing ${(d.missing ?? []).join(", ")}` : d.reason === "on_rent" ? "on an active rental" : d.reason}`,
        metadata: { reason: d.reason, missing: d.missing ?? [], available_from: d.available_from, status: v.status, day: today },
      });
      continue;
    }
    // Conditional update: only while the row still has this status and date,
    // so a repeat run or a staff change in between does nothing.
    const { data: updated, error: upErr } = await admin
      .from("vehicles")
      .update({ status: "available", available_from: null })
      .eq("id", v.id)
      .eq("status", d.from)
      .eq("available_from", d.available_from)
      .select("id");
    if (upErr) {
      result.errors.push({ id: v.id, error: String(upErr.message ?? upErr) });
      await logOncePerDay(admin, v.id, today, {
        action: "vehicle.available_from_skipped",
        summary: `${label} not switched to Available on ${d.available_from}: ${String(upErr.message ?? upErr)}`,
        metadata: { reason: "update_refused", error: String(upErr.message ?? upErr), available_from: d.available_from, status: v.status, day: today },
      });
      continue;
    }
    if (!updated || !updated.length) continue;
    result.flipped.push(v.id);
    try {
      await admin.from("audit_log").insert({
        action: "vehicle.available_from_flipped",
        entity_type: "vehicle",
        entity_id: v.id,
        actor_email: "system:available-from",
        summary: `${label} switched from ${d.from === "maintenance" ? "Maintenance" : "Unavailable"} to Available on its available date ${d.available_from}`,
        metadata: { from_status: d.from, to_status: "available", available_from: d.available_from, day: today },
      });
    } catch { /* the audit row must not undo the flip */ }
  }
  if (result.flipped.length || result.skipped.length || result.errors.length) console.log("[available-from] sweep", JSON.stringify(result));
  return result;
}

async function logOncePerDay(admin: Admin, vehicleId: string, day: string, entry: { action: string; summary: string; metadata: Record<string, unknown> }) {
  try {
    const { data: prior } = await admin
      .from("audit_log")
      .select("id")
      .eq("entity_type", "vehicle")
      .eq("entity_id", vehicleId)
      .eq("action", entry.action)
      .contains("metadata", { day })
      .limit(1);
    if (prior && prior.length) return;
    await admin.from("audit_log").insert({
      action: entry.action,
      entity_type: "vehicle",
      entity_id: vehicleId,
      actor_email: "system:available-from",
      summary: entry.summary,
      metadata: entry.metadata,
    });
  } catch { /* logging never fails the sweep */ }
}

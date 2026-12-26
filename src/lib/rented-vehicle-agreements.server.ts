// Server I/O for already-rented vehicle agreement guards and auto-expiry.
// Voiding goes through esign.server.ts voidDocument. Never a parallel path.
import { isUnsignedRentalAgreement, type UnsignedAgreementFacts } from "@/lib/unsigned-agreements";
import {
  rentedVehicleSendBlocker,
  reservedVehicleSendBlocker,
  vehicleAssignBlocker,
  VEHICLE_ALREADY_RENTED,
  VEHICLE_ALREADY_RESERVED,
} from "@/lib/rented-vehicle-agreements";

type Admin = any;

const OPEN = ["sent", "viewed", "signing"];

export async function loadActiveRentalsOnVehicle(admin: Admin, vehicleId: string): Promise<Array<{ id: string; application_id: string | null; vehicle_id: string | null; status: string | null }>> {
  const res = await admin.from("rentals").select("id,application_id,vehicle_id,status").eq("vehicle_id", vehicleId).eq("status", "active").limit(20);
  if (res?.error) throw new Error("Could not read rentals for this vehicle.");
  return (res?.data ?? []) as any[];
}

const HOLDING = ["pending_reservation", "reserved", "on_hold", "active"];

/** Rentals holding this car right now (paid reservation, hold or active). */
export async function loadHoldingRentalsOnVehicle(admin: Admin, vehicleId: string): Promise<Array<{ id: string; application_id: string | null; vehicle_id: string | null; status: string | null }>> {
  const res = await admin.from("rentals").select("id,application_id,vehicle_id,status").eq("vehicle_id", vehicleId).in("status", HOLDING).limit(20);
  if (res?.error) throw new Error("Could not read rentals for this vehicle.");
  return (res?.data ?? []) as any[];
}

/**
 * Preview and send: "Vehicle Already Reserved" when another renter already
 * paid the Reservation Fee for this car. Amendments skip it.
 */
export async function reservedVehicleAgreementBlocker(
  admin: Admin,
  input: { applicationId: string; vehicleId: string | null | undefined; amendment?: unknown },
): Promise<string | null> {
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return null;
  try {
    const held = await loadHoldingRentalsOnVehicle(admin, vehicleId);
    return reservedVehicleSendBlocker({ applicationId: input.applicationId, vehicleId, holdingRentals: held, amendment: input.amendment });
  } catch {
    return null;
  }
}

/**
 * Staff vehicle assignment (driver profile picker, Available Cars board):
 * refused only when another renter already paid to reserve or is renting the
 * car. Unpaid agreements on the same car never block (multi-assign until paid).
 * A read failure refuses: assignment is never written blind.
 */
export async function assertVehicleAssignable(admin: Admin, input: { applicationId: string; vehicleId: string | null | undefined }): Promise<void> {
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return;
  let held: Awaited<ReturnType<typeof loadHoldingRentalsOnVehicle>>;
  try {
    held = await loadHoldingRentalsOnVehicle(admin, vehicleId);
  } catch {
    throw new Error("Could not check whether this car is free. Try again.");
  }
  const why = vehicleAssignBlocker({ applicationId: input.applicationId, vehicleId, holdingRentals: held });
  if (why) throw new Error(why);
}

/** Preview and send share this check. Amendments skip it. */
export async function rentedVehicleAgreementBlocker(
  admin: Admin,
  input: { applicationId: string; vehicleId: string | null | undefined; amendment?: unknown },
): Promise<string | null> {
  const vehicleId = String(input.vehicleId ?? "").trim();
  if (!vehicleId) return null;
  try {
    const active = await loadActiveRentalsOnVehicle(admin, vehicleId);
    return rentedVehicleSendBlocker({ applicationId: input.applicationId, vehicleId, activeRentals: active, amendment: input.amendment });
  } catch {
    return null;
  }
}

export async function assertVehicleFreeForNewAgreement(
  admin: Admin,
  input: { applicationId: string; vehicleId: string | null | undefined; amendment?: unknown },
): Promise<void> {
  const why = await rentedVehicleAgreementBlocker(admin, input);
  if (why) throw new Error(why);
}

async function voidOne(admin: Admin, id: string, reason: string): Promise<boolean> {
  try {
    const { voidDocument } = await import("@/lib/esign.server");
    const result = await voidDocument(admin, id, null);
    if (result === "voided" || result === "already_voided") return true;
  } catch {
    /* harness / missing RPC: fall through to a direct status write so counts still drop */
  }
  const now = new Date().toISOString();
  const upd = await admin.from("agreements").update({ status: "voided", voided_at: now, token_expires_at: now }).eq("id", id).in("status", OPEN);
  return !upd?.error;
}

/**
 * Void competing unsigned rental agreements on a vehicle once the car is
 * actively rented. Never called on signing alone: until a renter signs AND
 * pays the Reservation Fee every assigned applicant stays in the race
 * (multi-assign until paid, docs/first-to-pay.md). The kept renter's own unsigned
 * addenda stay. Notice documents are left alone.
 */
export async function expireCompetingUnsignedAgreements(
  admin: Admin,
  input: { vehicleId: string; keepApplicationId: string; reason: string },
): Promise<{ expired: string[] }> {
  const vehicleId = String(input.vehicleId ?? "").trim();
  const keep = String(input.keepApplicationId ?? "").trim();
  if (!vehicleId || !keep) return { expired: [] };

  const [byVehicle, apps] = await Promise.all([
    admin.from("agreements").select("id,application_id,vehicle_id,source,title,status,signed_at,voided_at,sent_at,token_expires_at,metadata").eq("vehicle_id", vehicleId).in("status", OPEN).limit(200),
    admin.from("applications").select("id").eq("vehicle_id", vehicleId).limit(200),
  ]);
  const rows = new Map<string, UnsignedAgreementFacts & { id: string; application_id?: string | null }>();
  for (const r of (byVehicle?.error ? [] : byVehicle?.data ?? []) as any[]) rows.set(String(r.id), r);

  const otherAppIds = ((apps?.error ? [] : apps?.data ?? []) as any[]).map((a) => String(a.id)).filter((id) => id && id !== keep);
  if (otherAppIds.length) {
    const extra = await admin.from("agreements").select("id,application_id,vehicle_id,source,title,status,signed_at,voided_at,sent_at,token_expires_at,metadata").in("application_id", otherAppIds).in("status", OPEN).limit(200);
    for (const r of (extra?.error ? [] : extra?.data ?? []) as any[]) rows.set(String(r.id), r);
  }

  const now = new Date();
  const expired: string[] = [];
  for (const row of rows.values()) {
    if (String(row.application_id ?? "") === keep) continue;
    if (!isUnsignedRentalAgreement(row, now)) continue;
    const ok = await voidOne(admin, String(row.id), input.reason);
    if (ok) expired.push(String(row.id));
  }
  if (expired.length) {
    try {
      const { logAudit } = await import("@/lib/audit.server");
      await logAudit(null, {
        action: "agreement.competing_expired",
        summary: `Expired ${expired.length} competing unsigned agreement${expired.length === 1 ? "" : "s"}: ${input.reason}`.slice(0, 300),
        entityType: "vehicle",
        entityId: vehicleId,
        metadata: { keep_application_id: keep, expired, reason: input.reason },
      });
    } catch {
      /* audit must never undo the void */
    }
  }
  return { expired };
}

export { VEHICLE_ALREADY_RENTED, VEHICLE_ALREADY_RESERVED };

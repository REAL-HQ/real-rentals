import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CLAIM_COLUMNS, CLAIM_PHOTO_BUCKET, CLAIM_PHOTO_LIMIT, CLAIM_STATUSES, claimFromRow, claimPhotoPath, claimRow, isMissingTable, type VehicleClaim } from "@/lib/vehicle-claims";
import { vinLast6 } from "@/lib/vehicle-label";

// Owner Claims tracker (Dolmar t993u). Staff (Manager+) log and update claims;
// owners read only their own cars' claims. Until the vehicle_claims migration is
// applied, reads return available: false and writes refuse with a clear message.
export type ClaimVehicle = { id: string; year: number | null; make: string | null; model: string | null; license_plate: string | null; vin: string | null; vinLast6: string | null; photoPath: string | null };
export type ClaimRental = { id: string; vehicleId: string; startDate: string | null; endDate: string | null };
export type ClaimsResult = { available: boolean; claims: (VehicleClaim & { photoUrls: string[] })[]; vehicles: ClaimVehicle[]; rentals: ClaimRental[] };

const statusIds = CLAIM_STATUSES.map((s) => s.id) as [string, ...string[]];
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().min(0).max(1_000_000);

async function signed(admin: any, claims: VehicleClaim[]): Promise<(VehicleClaim & { photoUrls: string[] })[]> {
  const paths = [...new Set(claims.flatMap((c) => c.photoPaths))];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data } = await admin.storage.from(CLAIM_PHOTO_BUCKET).createSignedUrls(paths, 3600);
    for (const r of (data ?? []) as { path: string | null; signedUrl: string | null }[]) if (r.path && r.signedUrl) urls.set(r.path, r.signedUrl);
  }
  return claims.map((c) => ({ ...c, photoUrls: c.photoPaths.map((p) => urls.get(p)).filter(Boolean) as string[] }));
}

async function readClaims(admin: any, vehicleIds: string[] | null): Promise<{ available: boolean; claims: VehicleClaim[] }> {
  let q = admin.from("vehicle_claims").select(CLAIM_COLUMNS).order("opened_on", { ascending: false }).limit(1000);
  if (vehicleIds) {
    if (!vehicleIds.length) return { available: true, claims: [] };
    q = q.in("vehicle_id", vehicleIds);
  }
  const { data, error } = await q;
  if (isMissingTable(error)) return { available: false, claims: [] };
  if (error) throw new Error(error.message);
  return { available: true, claims: ((data ?? []) as Record<string, unknown>[]).map(claimFromRow) };
}

function vehicleRows(rows: any[], thumbs: Map<string, string>): ClaimVehicle[] {
  return rows.map((v) => ({ id: String(v.id), year: v.year ?? null, make: v.make ?? null, model: v.model ?? null, license_plate: v.license_plate ?? null, vin: v.vin ?? null, vinLast6: vinLast6(v.vin) || null, photoPath: thumbs.get(String(v.id)) ?? null }));
}

export const listVehicleClaims = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaimsResult> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadVehicleThumbnailPaths } = await import("@/lib/vehicle-thumbs.server");
    const veh = await supabaseAdmin.from("vehicles").select("id,year,make,model,license_plate,vin").neq("status", "sold").limit(1000);
    if (veh.error) throw new Error(veh.error.message);
    const rows = (veh.data ?? []) as any[];
    const thumbs = await loadVehicleThumbnailPaths(supabaseAdmin, rows.map((v) => String(v.id)));
    const { available, claims } = await readClaims(supabaseAdmin, null);
    const rent = await supabaseAdmin.from("rentals").select("id,vehicle_id,start_date,end_date").neq("status", "cancelled").order("start_date", { ascending: false }).limit(2000);
    const rentals: ClaimRental[] = ((rent.error ? [] : rent.data ?? []) as any[]).map((r) => ({ id: String(r.id), vehicleId: String(r.vehicle_id ?? ""), startDate: r.start_date ?? null, endDate: r.end_date ?? null }));
    return { available, claims: await signed(supabaseAdmin, claims), vehicles: vehicleRows(rows, thumbs), rentals };
  });

export const saveVehicleClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    id: z.string().uuid().nullish(), vehicleId: z.string().uuid(), rentalId: z.string().uuid().nullish(),
    title: z.string().trim().min(1).max(120), status: z.enum(statusIds), amountClaimed: money,
    amountApproved: money.nullish(), amountPaid: money.nullish(), openedOn: ymd,
    decidedOn: ymd.nullish(), paidOn: ymd.nullish(), closedOn: ymd.nullish(),
    notes: z.string().max(4000).nullish(), photoPaths: z.array(z.string().regex(/^claims\/[0-9a-f-]{36}\/[A-Za-z0-9_-]+\.[a-z0-9]{1,5}$/)).max(CLAIM_PHOTO_LIMIT).default([]),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { etToday } = await import("@/lib/money-rules");
    for (const p of data.photoPaths) if (!p.startsWith(`claims/${data.vehicleId}/`)) throw new Error("Photo does not belong to this vehicle");
    const row = claimRow(data as never, etToday());
    const admin = supabaseAdmin as any;
    const res = data.id
      ? await admin.from("vehicle_claims").update(row).eq("id", data.id).select("id").single()
      : await admin.from("vehicle_claims").insert({ ...row, created_by: context.userId }).select("id").single();
    if (isMissingTable(res.error)) throw new Error("Claims Are Not Turned On Yet");
    if (res.error) throw new Error(res.error.message);
    return { ok: true, id: String(res.data.id) };
  });

export const getClaimPhotoUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid(), fileName: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data, context }): Promise<{ path: string; token: string }> => {
    const { requireManager } = await import("@/lib/roles.server");
    await requireManager(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const path = claimPhotoPath(data.vehicleId, data.fileName, crypto.randomUUID().replace(/-/g, ""));
    const { data: up, error } = await supabaseAdmin.storage.from(CLAIM_PHOTO_BUCKET).createSignedUploadUrl(path);
    if (error || !up) throw new Error(error?.message ?? "Upload could not start");
    return { path, token: up.token };
  });

/** Owner portal: read only, own vehicles only, through the shared owner scope (or staff View As). */
export const getMyVehicleClaims = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ previewPartnerId: z.string().uuid().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<ClaimsResult> => {
    const { partnerScope } = await import("@/lib/partner-portal.functions");
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "claims");
    const veh = await admin.from("vehicles").select("id,year,make,model,license_plate,vin").eq("partner_id", partner.id).limit(500);
    if (veh.error) throw new Error(veh.error.message);
    const rows = (veh.data ?? []) as any[];
    const { available, claims } = await readClaims(admin, rows.map((v) => String(v.id)));
    return { available, claims: await signed(admin, claims), vehicles: vehicleRows(rows, new Map()), rentals: [] };
  });

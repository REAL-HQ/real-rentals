/* eslint-disable @typescript-eslint/no-explicit-any -- the service-role client is used untyped here, as in collections.functions.ts */
// Final Notice tracking server functions (Earnings > Payments > Recovery, Payments > Collections).
// Reads and writes need Manager or Owner. Nothing here emails a renter: staff copy the generated
// notice and send it themselves, then record it. Until migration 20261227020000_final_notices.sql
// is applied, reads return installed: false and writes refuse with a clear message.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isRecoveryFeeRow } from "@/lib/vehicle-recovery-fee";
import { snapshotRecoveryLines, type FinalNoticeLine, type FinalNoticeRow, type RecoveryItemLike } from "@/lib/recovery-final-notice";

const UUID = z.string().uuid();
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function manager(userId: string) {
  const { requireManager } = await import("@/lib/roles.server");
  const actor = await requireManager(userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { logAudit } = await import("@/lib/audit.server");
  return { actor, admin: supabaseAdmin as any, audit: (e: Parameters<typeof logAudit>[1]) => logAudit(actor, e) };
}

export function isMissingTableError(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  return /relation .* does not exist|could not find the table/i.test(String(e.message ?? ""));
}

export type RecoveryRentalInfo = {
  id: string;
  application_id: string | null;
  vehicle_id: string | null;
  status: string;
  start_date: string | null;
  end_date: string | null;
  close_reason: string | null;
  repossessed_on: string | null;
  return_location: string | null;
  recovery_fee_payment_id: string | null;
  has_recovery_fee_row: boolean;
};
export type RecoveryVehicleInfo = { id: string; year: number | null; make: string | null; model: string | null; license_plate: string | null; vin: string | null };
export type RecoveryRenterInfo = { id: string; full_name: string | null; email: string | null };

export type RecoveryNoticesData = {
  installed: boolean;
  items: (RecoveryItemLike & { id: string; application_id: string; rental_id: string | null; vehicle_id: string | null; reason: string; description: string | null; amount: number; amount_paid: number; status: string })[];
  notices: FinalNoticeRow[];
  rentals: RecoveryRentalInfo[];
  vehicles: RecoveryVehicleInfo[];
  renters: RecoveryRenterInfo[];
  recoveryFeeAmount: number;
};

const n = (v: unknown) => (v == null ? null : Number(v));

/** Recovery lines, rentals, vehicles, renters and Final Notices. Manager+. */
export const listRecoveryNotices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RecoveryNoticesData> => {
    const { admin } = await manager(context.userId);
    const { data: items, error } = await admin.from("collection_items").select("*").order("created_at", { ascending: true }).limit(2000);
    if (error) throw new Error("Could not load Recovery.");
    const noticesRes = await admin.from("final_notices").select("*").order("created_at", { ascending: true }).limit(2000);
    const installed = !noticesRes?.error;
    if (noticesRes?.error && !isMissingTableError(noticesRes.error)) throw new Error("Could not load Final Notices.");
    const notices: FinalNoticeRow[] = installed
      ? (noticesRes.data ?? []).map((f: any) => ({
          ...f,
          revision: Number(f.revision ?? 1),
          notice_amount: Number(f.notice_amount),
          line_items_snapshot: Array.isArray(f.line_items_snapshot) ? (f.line_items_snapshot as FinalNoticeLine[]) : [],
        }))
      : [];
    const rentalIds = [...new Set([...(items ?? []).map((i: any) => i.rental_id), ...notices.map((f) => f.rental_id)].filter(Boolean))] as string[];
    const appIds = [...new Set([...(items ?? []).map((i: any) => i.application_id), ...notices.map((f) => f.application_id)].filter(Boolean))] as string[];
    const [rs, apps] = await Promise.all([
      rentalIds.length
        ? admin.from("rentals").select("id,application_id,vehicle_id,status,start_date,end_date,close_reason,repossessed_on,return_location,recovery_fee_payment_id").in("id", rentalIds)
        : { data: [] },
      appIds.length ? admin.from("applications").select("id,full_name,email").in("id", appIds) : { data: [] },
    ]);
    // return_location / recovery_fee_payment_id come from the phase 2 migration; retry without them if absent.
    let rentalRows: any[] = rs?.data ?? [];
    if (rs?.error) {
      const retry = rentalIds.length ? await admin.from("rentals").select("id,application_id,vehicle_id,status,start_date,end_date,close_reason,repossessed_on").in("id", rentalIds) : { data: [] };
      rentalRows = retry?.data ?? [];
    }
    const vehicleIds = [...new Set([...(items ?? []).map((i: any) => i.vehicle_id), ...rentalRows.map((r) => r.vehicle_id)].filter(Boolean))] as string[];
    const [vs, feeRows] = await Promise.all([
      vehicleIds.length ? admin.from("vehicles").select("id,year,make,model,license_plate,vin").in("id", vehicleIds) : { data: [] },
      rentalIds.length ? admin.from("payments").select("id,rental_id,type,reason,notes,status").in("rental_id", rentalIds).limit(5000) : { data: [] },
    ]);
    const feeByRental = new Set<string>();
    for (const p of feeRows?.data ?? []) {
      if (isRecoveryFeeRow(p) && !["void", "waived", "cancelled", "canceled"].includes(String(p.status ?? ""))) feeByRental.add(String(p.rental_id));
    }
    const { loadRecoveryFeeAmount } = await import("@/lib/vehicle-recovery-fee.server");
    const recoveryFeeAmount = await loadRecoveryFeeAmount(admin);
    return {
      installed,
      items: (items ?? []).map((i: any) => ({ ...i, amount: Number(i.amount), amount_paid: Number(i.amount_paid) })),
      notices,
      rentals: rentalRows.map((r: any) => ({
        id: r.id,
        application_id: r.application_id ?? null,
        vehicle_id: r.vehicle_id ?? null,
        status: String(r.status ?? ""),
        start_date: r.start_date ?? null,
        end_date: r.end_date ?? null,
        close_reason: r.close_reason ?? null,
        repossessed_on: r.repossessed_on ?? null,
        return_location: r.return_location ?? null,
        recovery_fee_payment_id: r.recovery_fee_payment_id ?? null,
        has_recovery_fee_row: feeByRental.has(String(r.id)),
      })),
      vehicles: (vs?.data ?? []).map((v: any) => ({ ...v, year: n(v.year) })),
      renters: (apps?.data ?? []).map((a: any) => ({ id: a.id, full_name: a.full_name ?? null, email: a.email ?? null })),
      recoveryFeeAmount,
    };
  });

const NOT_INSTALLED = "Final Notice tracking isn't installed yet. Nothing was saved.";

/** Record a Final Notice (sent by staff outside the app, or drafted). Amount and lines are frozen from open Recovery lines on the server. */
export const recordFinalNotice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      applicationId: UUID,
      rentalId: UUID.nullish(),
      status: z.enum(["draft", "sent"]).default("sent"),
      sentOn: DAY.nullish(),
      dueDate: DAY,
      recipientEmail: z.string().trim().email().max(200).nullish().or(z.literal("")),
      stripePaymentUrl: z.string().trim().url().max(500).nullish().or(z.literal("")),
      notes: z.string().trim().max(2000).nullish(),
    }).strict().parse(d),
  )
  .handler(async ({ context, data }): Promise<{ ok: true; id: string; amount: number } | { error: string }> => {
    const { admin, actor, audit } = await manager(context.userId);
    let q = admin.from("collection_items").select("*").eq("application_id", data.applicationId);
    q = data.rentalId ? q.eq("rental_id", data.rentalId) : q.is("rental_id", null);
    const { data: items, error } = await q;
    if (error) return { error: "Could not load Recovery. Nothing was saved." };
    const lines = snapshotRecoveryLines((items ?? []).map((i: any) => ({ ...i, amount: Number(i.amount), amount_paid: Number(i.amount_paid) })));
    const amount = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    if (!(amount > 0)) return { error: "This renter has no open Recovery balance. Nothing was saved." };
    let prev = admin.from("final_notices").select("revision").eq("application_id", data.applicationId).order("revision", { ascending: false }).limit(1);
    prev = data.rentalId ? prev.eq("rental_id", data.rentalId) : prev.is("rental_id", null);
    const prevRes = await prev;
    if (prevRes?.error) return { error: isMissingTableError(prevRes.error) ? NOT_INSTALLED : "Could not save. Nothing was changed." };
    const revision = Number(prevRes?.data?.[0]?.revision ?? 0) + 1;
    const sentAt = data.status === "sent" ? (data.sentOn ? `${data.sentOn}T12:00:00-05:00` : new Date().toISOString()) : null;
    const ins = await admin.from("final_notices").insert({
      rental_id: data.rentalId ?? null,
      application_id: data.applicationId,
      revision,
      status: data.status,
      notice_amount: amount,
      line_items_snapshot: lines,
      sent_at: sentAt,
      due_date: data.dueDate,
      recipient_email: data.recipientEmail || null,
      stripe_payment_url: data.stripePaymentUrl || null,
      notes: data.notes || null,
      created_by: actor.userId,
    }).select("id").single();
    if (ins?.error || !ins?.data?.id) return { error: isMissingTableError(ins?.error) ? NOT_INSTALLED : "Could not save. Nothing was changed." };
    await audit({ action: "final_notice.recorded", entityType: "final_notice", entityId: String(ins.data.id), summary: `Final Notice #${revision} ${data.status} for $${amount.toFixed(2)}, due ${data.dueDate}`, metadata: { applicationId: data.applicationId, rentalId: data.rentalId ?? null } });
    return { ok: true, id: String(ins.data.id), amount };
  });

/** Update a notice's tracking status. Mark Sent To Collections also marks the renter's open Recovery lines Sent To Collections. */
export const setFinalNoticeStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ noticeId: UUID, to: z.enum(["sent", "sent_to_collections", "paid", "void"]), note: z.string().trim().max(500).nullish() }).strict().parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true } | { error: string }> => {
    const { admin, actor, audit } = await manager(context.userId);
    const cur = await admin.from("final_notices").select("*").eq("id", data.noticeId).maybeSingle();
    if (cur?.error) return { error: isMissingTableError(cur.error) ? NOT_INSTALLED : "Could not save. Nothing was changed." };
    if (!cur?.data) return { error: "Final Notice not found." };
    const patch: Record<string, unknown> = { status: data.to };
    if (data.to === "sent" && !cur.data.sent_at) patch.sent_at = new Date().toISOString();
    if (data.to === "sent_to_collections") patch.sent_to_collections_at = new Date().toISOString();
    if (data.note) patch.notes = [cur.data.notes, data.note].filter(Boolean).join("\n");
    const up = await admin.from("final_notices").update(patch).eq("id", data.noticeId);
    if (up?.error) return { error: "Could not save. Nothing was changed." };
    if (data.to === "sent_to_collections") {
      let q = admin.from("collection_items").select("id,status").eq("application_id", cur.data.application_id).in("status", ["open", "payment_plan"]);
      q = cur.data.rental_id ? q.eq("rental_id", cur.data.rental_id) : q.is("rental_id", null);
      const rows = await q;
      for (const it of rows?.data ?? []) {
        await admin.rpc("set_collection_item_status", { _item_id: it.id, _to: "sent_to_collections", _actor: actor.userId, _note: "Final Notice past due: sent to collections", _expected: it.status });
      }
    }
    await audit({ action: "final_notice.status_changed", entityType: "final_notice", entityId: data.noticeId, summary: `Final Notice ${cur.data.status} -> ${data.to}`, metadata: { note: data.note ?? null } });
    return { ok: true };
  });

/** Add the missing Vehicle Recovery Fee to a repo / off-site recovery, then move it into Recovery. Manager+. */
export const addMissingRecoveryFee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ rentalId: UUID }).strict().parse(d))
  .handler(async ({ context, data }): Promise<{ ok: true; added: boolean; amount: number } | { error: string }> => {
    const { admin, actor, audit } = await manager(context.userId);
    const r = await admin.from("rentals").select("id,status,application_id,vehicle_id,close_reason,repossessed_on,return_location").eq("id", data.rentalId).maybeSingle();
    if (!r?.data) return { error: "Rental not found." };
    if (String(r.data.status) === "active") return { error: "End the rental first. Nothing was changed." };
    const repo = String(r.data.close_reason ?? "").toLowerCase() === "repossessed" || !!r.data.repossessed_on;
    const { ensureRecoveryFee } = await import("@/lib/vehicle-recovery-fee.server");
    const fee = await ensureRecoveryFee(admin, {
      rentalId: r.data.id,
      applicationId: r.data.application_id ?? null,
      vehicleId: r.data.vehicle_id ?? null,
      kind: repo ? "repo" : "off_site",
      today: r.data.repossessed_on ?? r.data.end_date ?? undefined,
    });
    await admin.rpc("move_rental_to_collections", { _rental_id: r.data.id, _actor: actor.userId, _note: "Vehicle Recovery Fee" });
    if (fee.added) await audit({ action: "recovery_fee.added", entityType: "rental", entityId: r.data.id, summary: `Added $${fee.amount.toFixed(2)} Vehicle Recovery Fee to Recovery`, metadata: { paymentId: fee.paymentId } });
    return { ok: true, added: fee.added, amount: fee.amount };
  });

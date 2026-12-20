import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { RECEIPT_BUCKET, collectionFromRow, receiptObjectPath, type Collection, type Role } from "@/lib/manual-payments";
import { TIER_LABELS, type StaffTier } from "@/lib/roles";

const Method = z.enum(["cash_app", "venmo", "zelle", "cash", "bank_transfer", "check", "money_order", "other"]);

function rpcError(error: { message?: string } | null, fallback: string) {
  const msg = String(error?.message ?? "").replace(/^.*ERROR:\s*/i, "").split("\n")[0]?.trim();
  return msg || fallback;
}

async function actorOf(userId: string) {
  const { requireStaff } = await import("@/lib/roles.server");
  return requireStaff(userId);
}

export const getManualPaymentsActor = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ userId: string; role: Role; name: string; tier: StaffTier }> => {
    const actor = await actorOf(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let name = TIER_LABELS[actor.tier];
    try {
      const { data } = await supabaseAdmin.auth.admin.getUserById(actor.userId);
      const meta = data?.user?.user_metadata ?? {};
      name = String(meta.full_name || meta.name || actor.email?.split("@")[0] || TIER_LABELS[actor.tier]);
    } catch {
      name = actor.email?.split("@")[0] || TIER_LABELS[actor.tier];
    }
    return { userId: actor.userId, role: actor.tier, name, tier: actor.tier };
  });

export const listManualPaymentCollections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ collections: Collection[] } | { error: string }> => {
    await actorOf(context.userId);
    const db = context.supabase as any;
    const swept = await db.rpc("sweep_expired_manual_payment_collections");
    if (swept.error && !/Could not find the function|schema cache/i.test(String(swept.error.message ?? ""))) {
      return { error: rpcError(swept.error, "Could not refresh expired payments.") };
    }
    const { data, error } = await db.from("manual_payment_collections").select("*").order("recorded_at", { ascending: false }).limit(500);
    if (error) return { error: "Could not load manual payments." };
    return { collections: ((data ?? []) as any[]).map(collectionFromRow) };
  });

export const recordManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      paymentId: z.string().uuid(),
      method: Method,
      amount: z.number().positive(),
      receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reference: z.string().max(120).nullable().optional(),
      receiptPath: z.string().max(300).nullable().optional(),
      hasReceipt: z.boolean(),
      cashRecipient: z.string().max(120).nullable().optional(),
      notes: z.string().max(500).nullable().optional(),
      idempotencyKey: z.string().min(8).max(80),
      verifyNow: z.boolean().optional(),
      fundsConfirmed: z.boolean().optional(),
      verifyNote: z.string().max(500).nullable().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ id: string } | { error: string }> => {
    const actor = await actorOf(context.userId);
    if (data.verifyNow && actor.tier !== "owner") return { error: "Only the Admin can Record & Verify." };
    const db = context.supabase as any;
    const { data: id, error } = await db.rpc("record_manual_payment_collection", {
      _payment_id: data.paymentId,
      _method: data.method,
      _amount: data.amount,
      _received_on: data.receivedOn,
      _reference: data.reference ?? null,
      _receipt_path: data.receiptPath ?? null,
      _has_receipt: data.hasReceipt,
      _cash_recipient: data.cashRecipient ?? null,
      _notes: data.notes ?? null,
      _idem: data.idempotencyKey,
      _verify_now: Boolean(data.verifyNow),
      _funds_confirmed: Boolean(data.fundsConfirmed),
      _verify_note: data.verifyNote ?? null,
    });
    if (error) return { error: rpcError(error, "Could not record the payment.") };
    return { id: String(id) };
  });

export const verifyManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    id: z.string().uuid(),
    fundsConfirmed: z.boolean(),
    note: z.string().trim().min(1).max(500),
    selfException: z.string().max(500).nullable().optional(),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    await actorOf(context.userId);
    const { error } = await (context.supabase as any).rpc("verify_manual_payment_collection", {
      _id: data.id, _funds_confirmed: data.fundsConfirmed, _note: data.note, _self_exception: data.selfException ?? null,
    });
    if (error) return { error: rpcError(error, "Could not verify the payment.") };
    return { ok: true };
  });

export const rejectManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    await actorOf(context.userId);
    const { error } = await (context.supabase as any).rpc("reject_manual_payment_collection", { _id: data.id, _reason: data.reason });
    if (error) return { error: rpcError(error, "Could not reject the payment.") };
    return { ok: true };
  });

export const reverseManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    await actorOf(context.userId);
    const { error } = await (context.supabase as any).rpc("reverse_manual_payment_collection", { _id: data.id, _reason: data.reason });
    if (error) return { error: rpcError(error, "Could not reverse the payment.") };
    return { ok: true };
  });

export const extendManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    await actorOf(context.userId);
    const { error } = await (context.supabase as any).rpc("extend_manual_payment_collection", { _id: data.id, _reason: data.reason });
    if (error) return { error: rpcError(error, "Could not extend the deadline.") };
    return { ok: true };
  });

export const reconcileManualPaymentCollection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } | { error: string }> => {
    await actorOf(context.userId);
    const { error } = await (context.supabase as any).rpc("reconcile_manual_payment_collection", { _id: data.id, _reason: data.reason });
    if (error) return { error: rpcError(error, "Could not reconcile the payment.") };
    return { ok: true };
  });

export const uploadManualPaymentReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    paymentId: z.string().uuid(),
    fileName: z.string().min(1).max(180),
    contentType: z.string().min(1).max(120),
    base64: z.string().min(1),
  }).parse(d))
  .handler(async ({ data, context }): Promise<{ path: string } | { error: string }> => {
    await actorOf(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bytes = Buffer.from(data.base64, "base64");
    if (!bytes.length) return { error: "The receipt file is empty." };
    if (bytes.length > 10 * 1024 * 1024) return { error: "Receipts can be up to 10 MB." };
    const path = receiptObjectPath(data.paymentId, data.fileName);
    const { error } = await supabaseAdmin.storage.from(RECEIPT_BUCKET).upload(path, bytes, { contentType: data.contentType, upsert: false });
    if (error) return { error: "Could not upload the receipt." };
    return { path };
  });

export const getManualPaymentReceiptUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ path: z.string().min(1).max(300) }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string } | { error: string }> => {
    await actorOf(context.userId);
    if (!data.path.startsWith("manual/")) return { error: "Receipt not found." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: signed, error } = await supabaseAdmin.storage.from(RECEIPT_BUCKET).createSignedUrl(data.path, 60 * 10);
    if (error || !signed?.signedUrl) return { error: "Could not open the receipt." };
    return { url: signed.signedUrl };
  });

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { PARTNER_STRIPE_CONNECT_ENABLED, PARTNER_PORTAL_URL } from "@/lib/partner-portal";
import type { PartnerPortalData, PartnerFinancials } from "@/lib/partner-portal.server";

export type { PartnerPortalData, PartnerFinancials };

async function requirePartner(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadPartnerByUser } = await import("@/lib/partner-portal.server");
  const partner = await loadPartnerByUser(supabaseAdmin, userId);
  if (!partner) throw new Error("Forbidden: no owner record linked to this account");
  return { admin: supabaseAdmin, partner };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Reads may name a partner for staff View As; checked in partnerScope, never trusted alone. */
const previewPartnerId = z.string().regex(UUID, "Invalid owner").optional();

/**
 * The partner a portal READ is for. Without previewPartnerId it is the
 * caller's own partner record. With it, the caller must be Owner/Manager
 * staff (shared View As guard), the partner must exist, and the portal load is
 * audit logged. Portal writes never take a preview id.
 */
export async function partnerScope(userId: string, previewId: string | null | undefined, section: string) {
  if (!previewId) return requirePartner(userId);
  const { requireViewAsStaff, logViewAs } = await import("@/lib/view-as.server");
  const actor = await requireViewAsStaff(userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadPartnerById } = await import("@/lib/partner-portal.server");
  const partner = await loadPartnerById(supabaseAdmin, previewId);
  if (!partner) throw new Error("Owner not found");
  if (section === "portal") await logViewAs(actor, "partner", partner.id, "access", { section });
  return { admin: supabaseAdmin, partner };
}

/** Link this confirmed login to its partner record (or a prospect record from a /owners submission). */
export const claimMyPartnerAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { claimPartnerAccess } = await import("@/lib/partner-portal.server");
    return claimPartnerAccess(supabaseAdmin, context.userId);
  });

export const getMyPartnerPortal = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ previewPartnerId }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<PartnerPortalData> => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "portal");
    const { buildPortal } = await import("@/lib/partner-portal.server");
    return buildPortal(admin, partner);
  });

export const getMyPartnerFinancials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ months: z.number().int().min(1).max(24).default(6), previewPartnerId }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<PartnerFinancials | { locked: true }> => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "financials");
    if (String(partner.status).toLowerCase() !== "active") return { locked: true };
    const { buildFinancials } = await import("@/lib/partner-portal.server");
    return buildFinancials(admin, partner, data.months);
  });

export const getMyPayoutReceiptUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ payoutId: z.string().uuid(), previewPartnerId }).parse(d))
  .handler(async ({ data, context }) => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "receipt");
    const { data: p, error } = await admin.from("payouts").select("id,partner_id,receipt_path").eq("id", data.payoutId).maybeSingle();
    if (error || !p || p.partner_id !== partner.id || !p.receipt_path) throw new Error("Receipt not available");
    const { isPayoutReceiptPathFor, PARTNER_DOCS_BUCKET } = await import("@/lib/partner-portal");
    if (!isPayoutReceiptPathFor(partner.id, p.receipt_path)) throw new Error("Receipt not available");
    const { data: signed, error: sErr } = await admin.storage.from(PARTNER_DOCS_BUCKET).createSignedUrl(p.receipt_path, 60);
    if (sErr || !signed) throw new Error("Could not open the receipt");
    return { url: signed.signedUrl as string };
  });

/**
 * Signed receipt images for one of the caller's vehicles. The path must be
 * that vehicle's own receipts-bucket key. No vendor, description, or path is
 * returned. Preview (View As) is read-only and audited like the other portal reads.
 */
export const getMyVehicleReceipts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ vehicleId: z.string().uuid(), previewPartnerId }).parse(d))
  .handler(async ({ data, context }) => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "expense_receipts");
    const { data: vehicle } = await admin.from("vehicles").select("id,partner_id").eq("id", data.vehicleId).maybeSingle();
    if (!vehicle || vehicle.partner_id !== partner.id) throw new Error("Receipt not available");
    const { data: rows, error } = await admin
      .from("vehicle_expenses")
      .select("id,vehicle_id,receipt_path,receipt_mime")
      .eq("vehicle_id", data.vehicleId);
    if (error || !rows) throw new Error("Receipt not available");
    const { isExpenseReceiptPathFor } = await import("@/lib/partner-fee");
    const receipts: Array<{ expenseId: string; url: string; mime: string | null }> = [];
    for (const row of rows as Array<{ id: string; vehicle_id: string; receipt_path: string | null; receipt_mime: string | null }>) {
      if (!isExpenseReceiptPathFor(data.vehicleId, row.receipt_path)) continue;
      const signed = await admin.storage.from("receipts").createSignedUrl(row.receipt_path as string, 3600);
      if (!signed.data?.signedUrl) continue;
      receipts.push({ expenseId: row.id, url: signed.data.signedUrl as string, mime: row.receipt_mime ?? null });
    }
    return { receipts };
  });

export const updateMyPartnerProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        phone: z.string().trim().min(7).max(30),
        business_name: z.string().trim().max(160).nullable(),
        address_line1: z.string().trim().max(200).nullable(),
        address_line2: z.string().trim().max(200).nullable(),
        city: z.string().trim().max(100).nullable(),
        state: z.string().trim().max(40).nullable(),
        postal_code: z.string().trim().max(20).nullable(),
        smsConsent: z.boolean(),
        notifyRentals: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { admin, partner } = await requirePartner(context.userId);
    const patch = {
      phone: data.phone,
      business_name: data.business_name || null,
      address_line1: data.address_line1 || null,
      address_line2: data.address_line2 || null,
      city: data.city || null,
      state: data.state || null,
      postal_code: data.postal_code || null,
      notify_rentals: data.notifyRentals,
      // Consent keeps its original timestamp; withdrawing clears it.
      sms_consent_at: data.smsConsent ? (partner.sms_consent_at ?? new Date().toISOString()) : null,
    };
    const { error } = await admin.from("partners").update(patch).eq("id", partner.id);
    if (error) throw new Error("Could not save your profile. Please try again.");
    return { ok: true };
  });

/** Signed preview URL for the first photo of a pending submission the partner owns. */
export const getMySubmissionPhotoUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ submissionId: z.string().uuid(), previewPartnerId }).parse(d))
  .handler(async ({ data, context }) => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "submission_photo");
    const { data: s } = await admin.from("fleet_owner_submissions").select("id,email,partner_id,photo_urls").eq("id", data.submissionId).maybeSingle();
    const mine = s && (s.partner_id === partner.id || (partner.email && String(s.email).toLowerCase() === String(partner.email).toLowerCase()));
    const path = mine ? (s.photo_urls ?? [])[0] : null;
    if (!path) return { url: null };
    const { data: signed } = await admin.storage.from("owner-vehicle-photos").createSignedUrl(path, 600);
    return { url: (signed?.signedUrl as string) ?? null };
  });

/**
 * Bank details for payouts: Stripe Connect Express onboarding, hosted by
 * Stripe. We store only the connected account id and whether payouts are
 * enabled; account and routing numbers never touch our database.
 * Compile-time gated (PARTNER_STRIPE_CONNECT_ENABLED = false) until Connect is
 * enabled on the Stripe account.
 */
export const startMyPayoutSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; url: string } | { ok: false; reason: string }> => {
    if (!PARTNER_STRIPE_CONNECT_ENABLED) return { ok: false, reason: "disabled" };
    const { admin, partner } = await requirePartner(context.userId);
    if (String(partner.status).toLowerCase() !== "active") return { ok: false, reason: "not_active" };
    const { connectStripe } = await import("@/lib/partner-connect.server");
    const stripe = await connectStripe();
    let accountId = partner.stripe_connect_account_id ?? null;
    if (!accountId) {
      const acct = await stripe.accounts.create({
        type: "express",
        country: "US",
        email: partner.email ?? undefined,
        capabilities: { transfers: { requested: true } },
        business_profile: { product_description: "Vehicle owner in the Real Rentals Vehicle Owner Program" },
        metadata: { partner_id: partner.id },
      });
      accountId = acct.id;
      const { error } = await admin.from("partners").update({ stripe_connect_account_id: accountId, payout_setup_updated_at: new Date().toISOString() }).eq("id", partner.id).is("stripe_connect_account_id", null);
      if (error) return { ok: false, reason: "save_failed" };
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: `${PARTNER_PORTAL_URL}?tab=bank&setup=retry`,
      return_url: `${PARTNER_PORTAL_URL}?tab=bank&setup=done`,
    });
    return { ok: true, url: link.url };
  });

export const refreshMyPayoutSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ payoutsEnabled: boolean; detailsSubmitted: boolean } | { disabled: true }> => {
    if (!PARTNER_STRIPE_CONNECT_ENABLED) return { disabled: true };
    const { admin, partner } = await requirePartner(context.userId);
    if (!partner.stripe_connect_account_id) return { payoutsEnabled: false, detailsSubmitted: false };
    const { connectStripe } = await import("@/lib/partner-connect.server");
    const stripe = await connectStripe();
    const acct = await stripe.accounts.retrieve(partner.stripe_connect_account_id);
    const payoutsEnabled = !!acct.payouts_enabled;
    await admin.from("partners").update({ payouts_enabled: payoutsEnabled, payout_setup_updated_at: new Date().toISOString() }).eq("id", partner.id);
    return { payoutsEnabled, detailsSubmitted: !!acct.details_submitted };
  });

/**
 * Owner portal Performance (plan step 8, owner side, Dolmar t991u). The same
 * buildFleetPerformance math as Accounting > Performance, limited to this
 * owner's vehicles. Read only; no renter details. Locked like Earnings.
 */
export const getMyPartnerPerformance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ period: z.enum(["last_30", "last_90", "year"]).default("last_90"), previewPartnerId }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { admin, partner } = await partnerScope(context.userId, data.previewPartnerId, "performance");
    if (String(partner.status).toLowerCase() !== "active") return { locked: true as const };
    const { buildFleetPerformance, isPerformanceVehicle, performanceWindow } = await import("@/lib/fleet-performance");
    const { vinLast6 } = await import("@/lib/vehicle-label");
    const { etToday } = await import("@/lib/money-rules");
    const today = etToday();
    const win = performanceWindow(today, data.period);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(win.from)) throw new Error("Invalid performance window");
    const veh = await admin.from("vehicles").select("id,year,make,model,license_plate,vin,status,archived_at,weekly_rate").eq("partner_id", partner.id).neq("status", "sold").limit(500);
    if (veh.error) throw new Error(veh.error.message);
    const rows = ((veh.data ?? []) as any[]).filter(isPerformanceVehicle);
    const ids = rows.map((v) => String(v.id)).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    const vehicles = rows.map((v) => ({ id: String(v.id), year: v.year ?? null, make: v.make ?? null, model: v.model ?? null, plate: v.license_plate ?? null, vinLast6: vinLast6(v.vin) || null, thumbnailPath: null as string | null }));
    if (!ids.length) return { today, vehicles, ...buildFleetPerformance({ today, period: data.period, vehicleIds: [], rentals: [], payments: [] }) };
    const rentals = await admin.from("rentals").select("id,vehicle_id,status,start_date,end_date").in("vehicle_id", ids).neq("status", "cancelled").limit(5000);
    if (rentals.error) throw new Error(rentals.error.message);
    const rentalIds = ((rentals.data ?? []) as { id: string }[]).map((r) => r.id);
    const scope = rentalIds.length ? `vehicle_id.in.(${ids.join(",")}),rental_id.in.(${rentalIds.join(",")})` : `vehicle_id.in.(${ids.join(",")})`;
    const payments = await admin.from("payments").select("id,vehicle_id,rental_id,status,type,reason,notes,due_date,paid_date,stripe_paid_at,net_collected,amount,balance_due,late_fees,refunded_amount")
      .or(scope).or(`due_date.gte.${win.from},paid_date.gte.${win.from}`).limit(10000);
    if (payments.error) throw new Error(payments.error.message);
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    const dailyPlans = await loadDailyRentPlans(admin);
    const { loadPaymentCovers, rentalDeals } = await import("@/lib/deal-records.server");
    const { coverDueByPayment, movedDueByPayment } = await import("@/lib/deal-schedule");
    const weekCovers = coverDueByPayment(await loadPaymentCovers(admin, { rentalIds }));
    const movedDue = rentalIds.length ? movedDueByPayment(await rentalDeals(admin, rentalIds)) : null;
    return { today, vehicles, ...buildFleetPerformance({ today, period: data.period, vehicleIds: ids, rentals: rentals.data ?? [], payments: payments.data ?? [], dailyPlans, weekCovers, movedDue, listedWeeklyRates: Object.fromEntries(rows.map((v) => [String(v.id), v.weekly_rate ?? null])) }) };
  });

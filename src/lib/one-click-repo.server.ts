/**
 * One-click Repo (Heather Bell, Schrita Thomas): add the recovery fee, void
 * open Stripe invoices, cancel the rent subscription without wiping the ledger
 * or the card on file, stop reminders / late fees, blacklist, end the rental
 * through end_rental_tx, record the repo, and leave the owed total in Collections.
 */
import { etToday } from "@/lib/money-rules";
import { ensureRecoveryFee } from "@/lib/vehicle-recovery-fee.server";

type Admin = any;
type StripeLike = {
  subscriptions: { cancel: (id: string) => Promise<{ status: string }>; retrieve: (id: string) => Promise<{ status: string }> };
  invoices: {
    list: (params: Record<string, unknown>) => Promise<{ data: Array<{ id: string; status: string | null }> }>;
    voidInvoice: (id: string) => Promise<unknown>;
    del?: (id: string) => Promise<unknown>;
  };
};

export type RepoResult =
  | {
      ok: true;
      alreadyDone: boolean;
      recoveryFee: { added: boolean; amount: number; paymentId: string | null };
      invoicesVoided: number;
      subscription: "canceled" | "none" | "already_canceled";
      blacklisted: boolean;
      collectionsMoved: number;
    }
  | { ok: false; error: string };

const OPEN_INVOICE = new Set(["draft", "open", "uncollectible"]);

async function voidOpenInvoices(stripe: StripeLike | null | undefined, subscriptionId: string | null): Promise<number> {
  if (!stripe || !subscriptionId) return 0;
  let n = 0;
  try {
    const listed = await stripe.invoices.list({ subscription: subscriptionId, limit: 100 });
    for (const inv of listed.data ?? []) {
      const status = String(inv.status ?? "");
      if (!OPEN_INVOICE.has(status)) continue;
      try {
        if (status === "draft" && stripe.invoices.del) await stripe.invoices.del(inv.id);
        else await stripe.invoices.voidInvoice(inv.id);
        n++;
      } catch {
        try { await stripe.invoices.voidInvoice(inv.id); n++; } catch { /* leave the invoice; collections still holds the ledger */ }
      }
    }
  } catch {
    return n;
  }
  return n;
}

async function cancelRentSubscription(stripe: StripeLike | null | undefined, subscriptionId: string | null): Promise<"canceled" | "none" | "already_canceled" | { error: string }> {
  if (!subscriptionId) return "none";
  if (!stripe) return { error: "Stripe is not available, so the subscription was not canceled. Nothing was closed." };
  const { subscriptionEnded } = await import("@/lib/subscription-cancel.server");
  const problem = await subscriptionEnded(stripe, subscriptionId);
  if (problem) {
    try {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") return "already_canceled";
    } catch { /* report the cancel problem */ }
    return { error: problem };
  }
  return "canceled";
}

async function blacklistRepoRenter(
  admin: Admin,
  actor: { userId: string | null; email: string | null; tier: "owner" | "manager" | "coordinator"; label?: string },
  applicationId: string,
  today: string,
  note: string,
): Promise<boolean> {
  if (actor.userId) {
    const { addToBlacklist } = await import("@/lib/blacklist.server");
    const { logAudit } = await import("@/lib/audit.server");
    try {
      await addToBlacklist(admin, { userId: actor.userId, email: actor.email, tier: actor.tier }, {
        applicationId,
        reason: "vehicle_repossessed",
        note,
        date: today,
      }, logAudit as any, today);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (/already blacklisted/i.test(msg)) return true;
      throw e;
    }
  }
  const existing = await admin.from("renter_blacklist").select("id").eq("application_id", applicationId).is("removed_at", null);
  if ((existing?.data ?? []).length) return true;
  const app = await admin.from("applications").select("id,full_name").eq("id", applicationId).maybeSingle();
  const ins = await admin.from("renter_blacklist").insert({
    application_id: applicationId,
    full_name: app?.data?.full_name ?? null,
    reason_code: "vehicle_repossessed",
    note,
    blacklisted_on: today,
    added_by: null,
    added_by_label: actor.label ?? "FLEET (automated)",
  });
  if (ins?.error && !/already|unique|one_active/i.test(String(ins.error.message))) throw new Error(ins.error.message);
  return true;
}

export async function runOneClickRepo(
  admin: Admin,
  stripe: StripeLike | null | undefined,
  actor: { userId: string | null; email: string | null; tier: "owner" | "manager" | "coordinator"; label?: string },
  input: { rentalId: string; repoDate?: string | null; note?: string | null; vehicleStatus?: "available" | "maintenance"; today?: string },
): Promise<RepoResult> {
  const today = input.today ?? etToday();
  const repoDate = (input.repoDate && /^\d{4}-\d{2}-\d{2}$/.test(input.repoDate) ? input.repoDate : today);
  const rentalRes = await admin.from("rentals").select(
    "id,status,application_id,driver_id,vehicle_id,stripe_subscription_id,stripe_customer_id,stripe_payment_method_id,autopay_active,close_reason,repossessed_on,recovery_fee_payment_id",
  ).eq("id", input.rentalId).maybeSingle();
  if (rentalRes?.error) return { ok: false, error: rentalRes.error.message };
  const rental = rentalRes?.data;
  if (!rental) return { ok: false, error: "Rental not found." };

  const alreadyClosed = String(rental.status) !== "active";
  const alreadyRepo = String(rental.close_reason ?? "").toLowerCase() === "repossessed" || !!rental.repossessed_on;

  const fee = await ensureRecoveryFee(admin, {
    rentalId: rental.id,
    applicationId: rental.application_id ?? null,
    vehicleId: rental.vehicle_id ?? null,
    kind: "repo",
    today: repoDate,
  });

  const subId = rental.stripe_subscription_id ? String(rental.stripe_subscription_id) : null;
  const invoicesVoided = alreadyClosed && alreadyRepo ? 0 : await voidOpenInvoices(stripe, subId);
  let subscription: "canceled" | "none" | "already_canceled" = "none";
  if (subId && !(alreadyClosed && alreadyRepo)) {
    const canceled = await cancelRentSubscription(stripe, subId);
    if (typeof canceled === "object") return { ok: false, error: canceled.error };
    subscription = canceled;
    // Keep stripe_customer_id and the card on file. Only the rent subscription ends.
    await admin.from("rentals").update({ stripe_subscription_id: null, autopay_active: false }).eq("id", rental.id);
  } else if (rental.autopay_active) {
    await admin.from("rentals").update({ autopay_active: false }).eq("id", rental.id);
  }

  if (!alreadyClosed) {
    const end = await admin.rpc("end_rental_tx", {
      _rental_id: rental.id,
      _end: repoDate,
      _vehicle_status: input.vehicleStatus ?? "maintenance",
      _return_miles: null,
      _actor: actor.userId,
    });
    if (end?.error) return { ok: false, error: end.error.message };
  }

  const repo = await admin.rpc("record_rental_repossession", {
    _rental_id: rental.id,
    _repo_date: repoDate,
    _actor: actor.userId,
    _note: (input.note ?? "").trim() || "One-click Repo",
  });
  if (repo?.error) return { ok: false, error: repo.error.message };

  // Recovery fee may have been written while the rental was still active, so
  // move any leftover open rows (including the fee) into Collections.
  const moved = await admin.rpc("move_rental_to_collections", {
    _rental_id: rental.id,
    _actor: actor.userId,
    _note: "Repo recovery fee and open balance",
  });

  let blacklisted = false;
  if (rental.application_id) {
    blacklisted = await blacklistRepoRenter(
      admin,
      actor,
      String(rental.application_id),
      repoDate,
      (input.note ?? "").trim() || "Vehicle repossessed.",
    );
  }

  await admin.from("rentals").update({
    pause_resume_on: null,
    pause_started_on: null,
    pause_reason: null,
    pause_notes: null,
    return_location: "off_site",
  }).eq("id", rental.id);

  return {
    ok: true,
    alreadyDone: alreadyClosed && alreadyRepo && !fee.added,
    recoveryFee: fee,
    invoicesVoided,
    subscription,
    blacklisted,
    collectionsMoved: Number(moved?.data ?? 0),
  };
}

/** Off-site return: add the recovery fee once. Caller still ends the rental through end_rental_tx. */
export async function applyOffSiteRecoveryFee(
  admin: Admin,
  input: { rentalId: string; applicationId: string | null; vehicleId: string | null; today?: string },
) {
  await admin.from("rentals").update({ return_location: "off_site" }).eq("id", input.rentalId);
  return ensureRecoveryFee(admin, { ...input, kind: "off_site" });
}

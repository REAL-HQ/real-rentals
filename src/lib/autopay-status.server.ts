// One rental's shared ledger (rental-ledger.ts), read as the service role, so the
// booking detail, renter profile and Driver Portal show the same Autopay and
// Next Charge as the Bookings row, Payments and Overview. Read-only.
import type { RentalLedger } from "@/lib/rental-ledger";

type Admin = any;

export async function loadRentalLedger(admin: Admin, rentalId: string): Promise<RentalLedger | null> {
  const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
  const { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow, ledgerToday, rentalLedger } = await import("@/lib/rental-ledger");
  const [{ data: lr }, { data: lp }, plans] = await Promise.all([
    admin.from("rentals").select(LEDGER_RENTAL_COLUMNS).eq("id", rentalId).maybeSingle(),
    admin.from("payments").select(LEDGER_PAYMENT_COLUMNS).eq("rental_id", rentalId).limit(1000),
    loadDailyRentPlans(admin),
  ]);
  if (!lr) return null;
  const { rentalDeals } = await import("@/lib/deal-records.server");
  const deals = await rentalDeals(admin, [rentalId]);
  return rentalLedger({
    deals,
    today: ledgerToday(),
    rental: ledgerRentalFromRow(lr),
    payments: ((lp ?? []) as any[]).map(ledgerPaymentFromRow),
    dailyPlan: plans.get(rentalId) ?? null,
  });
}

/** Autopay On, the next charge date and the rate, for one rental. Null when the rental is not found. */
export async function rentalAutopayStatus(admin: Admin, rentalId: string): Promise<{
  autopay: boolean;
  nextCharge: string | null;
  cadence: "weekly" | "daily";
  dailyRate: number | null;
  nextRentDue: string | null;
} | null> {
  const ledger = await loadRentalLedger(admin, rentalId);
  if (!ledger) return null;
  return { autopay: ledger.autopay, nextCharge: ledger.nextCharge, cadence: ledger.cadence, dailyRate: ledger.dailyRate, nextRentDue: ledger.nextRentDue };
}

/**
 * Keep rentals.autopay_next_charge_on on the subscription's next charge (webhook).
 * Matched on stripe_subscription_id, so it only touches the rental that subscription
 * is linked to. Never throws: a failed write leaves the computed fallback in place.
 */
export async function syncAutopayNextCharge(admin: Admin, sub: any): Promise<void> {
  try {
    const id = typeof sub?.id === "string" ? sub.id : null;
    if (!id) return;
    const { nextChargeOnFromSubscription } = await import("@/lib/autopay-status");
    await admin.from("rentals").update({ autopay_next_charge_on: nextChargeOnFromSubscription(sub) }).eq("stripe_subscription_id", id);
  } catch (err) {
    console.error("[autopay-status] next charge sync failed", err);
  }
}

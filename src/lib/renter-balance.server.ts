// Server loader for the shared renter balance (renter-balance.ts).
// Admin reads and the Fleet API both call this so they cannot drift.

import { rentalDeals } from "@/lib/deal-records.server";
import { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, ledgerRentalFromRow } from "@/lib/rental-ledger";
import { renterBalance, type RenterBalance } from "@/lib/renter-balance";
import { etToday } from "@/lib/money-rules";

type Admin = any;

export const BALANCE_PAYMENT_COLUMNS =
  LEDGER_PAYMENT_COLUMNS + ",failure_reason,attempt_count,last_attempt_at,stripe_hosted_invoice_url";

export async function loadRenterBalance(
  admin: Admin,
  rentalId: string,
  opts: { today?: string; now?: Date } = {},
): Promise<RenterBalance | null> {
  const today = opts.today ?? etToday(opts.now ?? new Date());
  const rentalRes = await admin.from("rentals").select(LEDGER_RENTAL_COLUMNS).eq("id", rentalId).maybeSingle();
  if (rentalRes?.error || !rentalRes?.data) return null;
  const payRes = await admin.from("payments").select(BALANCE_PAYMENT_COLUMNS).eq("rental_id", rentalId).limit(2000);
  if (payRes?.error) throw new Error(payRes.error.message);
  let dailyPlan = null;
  try {
    const { loadDailyRentPlans } = await import("@/lib/daily-rent-plans.server");
    dailyPlan = (await loadDailyRentPlans(admin)).get(rentalId) ?? null;
  } catch {
    dailyPlan = null;
  }
  const deals = await rentalDeals(admin, [rentalId]);
  return renterBalance({
    today,
    rental: ledgerRentalFromRow(rentalRes.data),
    payments: ((payRes.data ?? []) as Record<string, unknown>[]).map((p) => ({
      ...ledgerPaymentFromRow(p),
      failure_reason: p.failure_reason ?? null,
      attempt_count: p.attempt_count ?? null,
      stripe_hosted_invoice_url: p.stripe_hosted_invoice_url ?? null,
    })),
    dailyPlan,
    deals,
  });
}

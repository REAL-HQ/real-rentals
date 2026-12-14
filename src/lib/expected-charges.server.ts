/**
 * Reads what the Earnings projections expect beyond the active rentals' schedules
 * (earnings-expected.ts): reserved rentals with their payments, and scheduled
 * one-off charges. Read only. A missing scheduled_charges table (the proposed
 * migration is not installed yet) reads as no scheduled charges, never an error.
 */
import { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, type LedgerPayment } from "@/lib/rental-ledger";
import { scheduledChargeFromRow, type ScheduledCharge } from "@/lib/earnings-expected";
import { RESERVATION_STATUS } from "@/lib/reservations";

const PAGE = 1000;
const RESERVED_COLUMNS = `${LEDGER_RENTAL_COLUMNS},reservation_deposit_amount,reservation_deposit_status,reservation_deposit_payment_id`;

export type ExpectedRows = {
  reservedRows: Record<string, unknown>[];
  reservedPayments: LedgerPayment[];
  scheduledCharges: ScheduledCharge[];
};

export async function loadExpectedRows(supabaseAdmin: any): Promise<ExpectedRows> {
  const reserved = await supabaseAdmin.from("rentals").select(RESERVED_COLUMNS).eq("status", RESERVATION_STATUS).limit(PAGE);
  if (reserved.error) throw new Error(reserved.error.message);
  const reservedRows = (reserved.data ?? []) as Record<string, unknown>[];
  const ids = reservedRows.map((r) => String(r.id));
  const feeIds = reservedRows.map((r) => (r.reservation_deposit_payment_id == null ? "" : String(r.reservation_deposit_payment_id))).filter(Boolean);
  const byId = new Map<string, LedgerPayment>();
  const reads = [
    ids.length ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", ids).limit(PAGE) : null,
    feeIds.length ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("id", feeIds).limit(PAGE) : null,
  ];
  for (const res of await Promise.all(reads)) {
    if (!res) continue;
    if (res.error) throw new Error(res.error.message);
    for (const row of (res.data ?? []) as Record<string, unknown>[]) {
      const p = ledgerPaymentFromRow(row);
      if (p.id) byId.set(p.id, p);
    }
  }
  const scheduled = await supabaseAdmin.from("scheduled_charges").select("id,rental_id,amount,charge_on,status,reason,for_date,payment_id,stripe_payment_intent_id").eq("status", "scheduled").limit(PAGE);
  let scheduledCharges: ScheduledCharge[] = [];
  if (scheduled.error) {
    // 42P01 / PGRST205: the table is not installed. Anything else is a real failure.
    const code = String(scheduled.error.code ?? "");
    if (code !== "42P01" && code !== "PGRST205" && !/scheduled_charges/i.test(String(scheduled.error.message ?? ""))) throw new Error(scheduled.error.message);
  } else {
    scheduledCharges = ((scheduled.data ?? []) as Record<string, unknown>[]).map(scheduledChargeFromRow);
  }
  return { reservedRows, reservedPayments: [...byId.values()], scheduledCharges };
}

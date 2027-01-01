/**
 * Reads what the Earnings projections expect beyond the active rentals' schedules
 * (earnings-expected.ts): reserved and pending_reservation rentals with their
 * payments and signed-agreement pickup amounts, and scheduled one-off charges.
 * Read only. A missing scheduled_charges table (the proposed migration is not
 * installed yet) reads as no scheduled charges, never an error.
 */
import { LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, ledgerPaymentFromRow, type LedgerPayment } from "@/lib/rental-ledger";
import { attachAgreementPickup, currentAgreementByApplication, PICKUP_HOLD_STATUSES, scheduledChargeFromRow, type ScheduledCharge } from "@/lib/earnings-expected";
import { easternCalendarDate } from "@/lib/accounting-expense-ledger";
import type { TollChargeLink } from "@/lib/pass-through";

const PAGE = 1000;
const RESERVED_COLUMNS = `${LEDGER_RENTAL_COLUMNS},reservation_deposit_amount,reservation_deposit_status,reservation_deposit_payment_id`;

export type ExpectedRows = {
  reservedRows: Record<string, unknown>[];
  reservedPayments: LedgerPayment[];
  scheduledCharges: ScheduledCharge[];
  /** Toll and ticket bills billed to a renter's payments row and not paid yet (pass-through.ts). Empty when the read fails. */
  tollCharges: TollChargeLink[];
};

export async function loadExpectedRows(supabaseAdmin: any): Promise<ExpectedRows> {
  // The scheduled charges and toll reads do not depend on the reserved rentals: start them together
  // (same queries, fewer round trips: Earnings speed, Dolmar t1527u). Their failures are handled below.
  const scheduledRead = Promise.resolve(supabaseAdmin.from("scheduled_charges").select("id,rental_id,amount,charge_on,status,reason,for_date,payment_id,stripe_payment_intent_id").eq("status", "scheduled").limit(PAGE));
  const tollsRead = Promise.resolve().then(() => supabaseAdmin.from("toll_charges").select("id,payment_id,vehicle_id,charge_type,amount,admin_fee,notes,status,agency_due_date,created_at").not("payment_id", "is", null).limit(PAGE));
  void scheduledRead.catch(() => {});
  void tollsRead.catch(() => {});
  const reserved = await supabaseAdmin.from("rentals").select(RESERVED_COLUMNS).in("status", [...PICKUP_HOLD_STATUSES]).limit(PAGE);
  if (reserved.error) throw new Error(reserved.error.message);
  let reservedRows = (reserved.data ?? []) as Record<string, unknown>[];
  const appIds = [...new Set(reservedRows.map((r) => (r.application_id == null ? "" : String(r.application_id))).filter(Boolean))];
  // The agreements and the reserved rentals' payments both key off the reserved rows (ids and fee ids are
  // not changed by the agreement pickup fields), so they are read together.
  const ids = reservedRows.map((r) => String(r.id));
  const feeIds = reservedRows.map((r) => (r.reservation_deposit_payment_id == null ? "" : String(r.reservation_deposit_payment_id))).filter(Boolean);
  const reads = [
    ids.length ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("rental_id", ids).limit(PAGE) : null,
    feeIds.length ? supabaseAdmin.from("payments").select(LEDGER_PAYMENT_COLUMNS).in("id", feeIds).limit(PAGE) : null,
  ];
  const [agreements, ...paymentReads] = await Promise.all([
    appIds.length ? supabaseAdmin.from("agreements").select("application_id,status,signed_at,sent_at,created_at,voided_at,merge_data").in("application_id", appIds).limit(PAGE) : null,
    ...reads,
  ]);
  if (agreements) {
    if (!agreements.error) {
      const byApp = currentAgreementByApplication((agreements.data ?? []) as Record<string, unknown>[]);
      reservedRows = reservedRows.map((row) => attachAgreementPickup(row, row.application_id == null ? null : byApp.get(String(row.application_id)) ?? null));
    }
  }
  const byId = new Map<string, LedgerPayment>();
  for (const res of paymentReads) {
    if (!res) continue;
    if (res.error) throw new Error(res.error.message);
    for (const row of (res.data ?? []) as Record<string, unknown>[]) {
      const p = ledgerPaymentFromRow(row);
      if (p.id) byId.set(p.id, p);
    }
  }
  const scheduled = await scheduledRead;
  let scheduledCharges: ScheduledCharge[] = [];
  if (scheduled.error) {
    // 42P01 / PGRST205: the table is not installed. Anything else is a real failure.
    const code = String(scheduled.error.code ?? "");
    if (code !== "42P01" && code !== "PGRST205" && !/scheduled_charges/i.test(String(scheduled.error.message ?? ""))) throw new Error(scheduled.error.message);
  } else {
    scheduledCharges = ((scheduled.data ?? []) as Record<string, unknown>[]).map(scheduledChargeFromRow);
  }
  // Open toll and ticket bills a renter pays us: only our fee on them is revenue (pass-through.ts). A failed read
  // leaves them counted in full, as before, rather than failing the whole outlook.
  let tollCharges: TollChargeLink[] = [];
  try {
    const tolls = await tollsRead;
    if (!tolls.error) {
      tollCharges = ((tolls.data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: r.id == null ? null : String(r.id),
        paymentId: r.payment_id == null ? null : String(r.payment_id),
        vehicleId: r.vehicle_id == null ? null : String(r.vehicle_id),
        chargeType: r.charge_type == null ? null : String(r.charge_type),
        amount: r.amount as number | string | null,
        adminFee: r.admin_fee as number | string | null,
        notes: r.notes == null ? null : String(r.notes),
        status: r.status == null ? null : String(r.status),
        agencyDueDate: r.agency_due_date == null ? null : String(r.agency_due_date),
        createdOn: easternCalendarDate(r.created_at == null ? null : String(r.created_at)),
      }));
    }
  } catch {
    tollCharges = [];
  }
  return { reservedRows, reservedPayments: [...byId.values()], scheduledCharges, tollCharges };
}

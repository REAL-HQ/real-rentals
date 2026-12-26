// Log a toll / ticket / damage / recovery / other fee on a rental.
// Tolls and tickets keep pass-through principal separate from our fee
// ($4.95 per day a toll road is used, capped at $35 per 30-day period,
// $25 per ticket). Idempotent on reference_number.
// Already-recorded historical toll payments are not rewritten.
import { etDay, etToday } from "@/lib/money-rules";
import {
  dailyTollFeeCents,
  dailyTollFeeWindowStart,
  TOLL_DAILY_FEE_CENTS,
  TOLL_PROCESSING_FEE_CHARGE_TYPE,
} from "@/lib/toll-processing-fee";

type Admin = any;

/** Current default daily toll fee, in dollars. */
export const TOLL_FEE = TOLL_DAILY_FEE_CENTS / 100;
export const TICKET_FEE = 25;

export type FeeKind = "toll" | "ticket" | "damage" | "recovery" | "other";

export type FeeLogInput = {
  rentalId: string;
  kind: FeeKind;
  amount: number;
  ourFee?: number | null;
  reference?: string | null;
  notes?: string | null;
  occurredAt?: string | null;
  idempotencyKey?: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function defaultFee(kind: FeeKind, amount: number, ourFee: number | null | undefined): number {
  if (ourFee != null && Number.isFinite(ourFee)) return Math.max(0, r2(ourFee));
  if (kind === "toll") return TOLL_FEE;
  if (kind === "ticket") return TICKET_FEE;
  return 0;
}

async function defaultDailyTollFee(admin: Admin, rentalId: string, occurredAt: string): Promise<number> {
  const day = etDay(occurredAt);
  if (!day) return TOLL_FEE;
  const from = dailyTollFeeWindowStart(day);
  const { data } = await admin
    .from("toll_charges")
    .select("occurred_at,amount,admin_fee,charge_type,status")
    .eq("rental_id", rentalId)
    .in("charge_type", ["toll", TOLL_PROCESSING_FEE_CHARGE_TYPE]);
  const chargedDays: string[] = [];
  let windowFeeCents = 0;
  for (const row of data ?? []) {
    const status = String(row.status ?? "").toLowerCase();
    if (status === "disputed" || status === "written_off" || status === "void" || status === "voided") continue;
    const feeDay = etDay(row.occurred_at as string);
    if (!feeDay || feeDay < from || feeDay > day) continue;
    const fee = row.charge_type === TOLL_PROCESSING_FEE_CHARGE_TYPE
      ? Math.max(0, Number(row.amount) || 0)
      : Math.max(0, Number(row.admin_fee) || 0);
    if (fee <= 0) continue;
    chargedDays.push(feeDay);
    windowFeeCents += Math.round(fee * 100);
  }
  return dailyTollFeeCents(day, { chargedDays, windowFeeCents }) / 100;
}

export async function logRentalFee(
  admin: Admin,
  input: FeeLogInput,
): Promise<
  | { ok: true; duplicate?: boolean; charge_id: string | null; payment_id: string | null; principal: number; our_fee: number; billed: number; kind: FeeKind }
  | { ok: false; error: string }
> {
  const kind = input.kind;
  if (!["toll", "ticket", "damage", "recovery", "other"].includes(kind)) return { ok: false, error: "kind must be toll, ticket, damage, recovery or other." };
  const principal = r2(Number(input.amount));
  if (!(principal > 0)) return { ok: false, error: "amount must be greater than zero." };

  const rentalRes = await admin.from("rentals").select("id,application_id,vehicle_id,status").eq("id", input.rentalId).maybeSingle();
  const rental = rentalRes?.data;
  if (!rental) return { ok: false, error: "Rental not found." };

  const occurred = input.occurredAt && /^\d{4}-\d{2}-\d{2}/.test(input.occurredAt) ? input.occurredAt : `${etToday()}T12:00:00Z`;
  const ourFee = kind === "toll" && (input.ourFee == null || !Number.isFinite(input.ourFee))
    ? await defaultDailyTollFee(admin, rental.id, occurred)
    : defaultFee(kind, principal, input.ourFee);
  const billed = r2(kind === "toll" || kind === "ticket" ? principal + ourFee : principal);
  const reference = String(input.reference ?? input.idempotencyKey ?? "").trim() || null;

  if (reference) {
    const existingPay = await admin.from("payments").select("id,amount,status").eq("rental_id", input.rentalId).eq("reason", reference).limit(1);
    const hit = (existingPay?.data ?? [])[0];
    if (hit) {
      return { ok: true, duplicate: true, charge_id: null, payment_id: hit.id, principal, our_fee: ourFee, billed: Number(hit.amount ?? billed), kind };
    }
    if (kind === "toll" || kind === "ticket") {
      const existingCharge = await admin.from("toll_charges").select("id,payment_id,amount,admin_fee").eq("reference_number", reference).limit(1);
      const ch = (existingCharge?.data ?? [])[0];
      if (ch) {
        return { ok: true, duplicate: true, charge_id: ch.id, payment_id: ch.payment_id ?? null, principal: Number(ch.amount ?? principal), our_fee: Number(ch.admin_fee ?? ourFee), billed, kind };
      }
    }
  }

  let chargeId: string | null = null;
  if (kind === "toll" || kind === "ticket") {
    const ins = await admin
      .from("toll_charges")
      .insert({
        vehicle_id: rental.vehicle_id,
        rental_id: rental.id,
        application_id: rental.application_id,
        charge_type: kind === "ticket" ? "ticket" : "toll",
        occurred_at: occurred,
        amount: principal,
        admin_fee: ourFee,
        reference_number: reference,
        notes: input.notes ?? null,
        status: "assigned",
        source: "fleet",
      })
      .select("id")
      .single();
    if (ins?.error || !ins?.data?.id) return { ok: false, error: ins?.error?.message || "Could not save the charge." };
    chargeId = ins.data.id;
  }

  const payType = kind === "toll" || kind === "ticket" ? "toll" : kind === "damage" ? "damage" : kind === "recovery" ? "fee" : "other";
  const rawNotes = [input.notes, kind === "toll" || kind === "ticket" ? `Pass-through $${principal.toFixed(2)} + fee $${ourFee.toFixed(2)}` : null].filter(Boolean).join(" · ") || null;
  const { applyWaiverToNewCharge } = await import("@/lib/fee-waiver.server");
  const waivedBill = await applyWaiverToNewCharge(admin, {
    rentalId: rental.id,
    today: etToday(),
    amount: billed,
    type: payType,
    reason: reference ?? `${kind} fee`,
    notes: rawNotes,
    dueDate: etToday(),
    vehicleId: rental.vehicle_id,
  });
  const pay = await admin
    .from("payments")
    .insert({
      driver_id: rental.application_id,
      rental_id: rental.id,
      vehicle_id: rental.vehicle_id,
      amount: waivedBill.amount,
      balance_due: waivedBill.status === "waived" ? 0 : waivedBill.amount,
      type: payType,
      reason: reference ?? `${kind} fee`,
      notes: waivedBill.notes,
      status: waivedBill.status === "waived" ? "waived" : "current",
      due_date: etToday(),
    })
    .select("id")
    .single();
  if (pay?.error || !pay?.data?.id) return { ok: false, error: pay?.error?.message || "Could not bill the fee." };

  if (chargeId) {
    await admin.from("toll_charges").update({ payment_id: pay.data.id, status: "rebilled" }).eq("id", chargeId);
  }

  return { ok: true, charge_id: chargeId, payment_id: pay.data.id, principal, our_fee: ourFee, billed, kind };
}

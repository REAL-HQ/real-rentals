// Log a toll / ticket / damage / recovery / other fee on a rental.
// Tolls and tickets keep pass-through principal separate from our fee
// ($2.50 per toll, $25 per ticket). Idempotent on reference_number.
import { etToday } from "@/lib/money-rules";

type Admin = any;

export const TOLL_FEE = 2.5;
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

  const ourFee = defaultFee(kind, principal, input.ourFee);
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

  const occurred = input.occurredAt && /^\d{4}-\d{2}-\d{2}/.test(input.occurredAt) ? input.occurredAt : `${etToday()}T12:00:00Z`;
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
  const pay = await admin
    .from("payments")
    .insert({
      driver_id: rental.application_id,
      rental_id: rental.id,
      vehicle_id: rental.vehicle_id,
      amount: billed,
      balance_due: billed,
      type: payType,
      reason: reference ?? `${kind} fee`,
      notes: [input.notes, kind === "toll" || kind === "ticket" ? `Pass-through $${principal.toFixed(2)} + fee $${ourFee.toFixed(2)}` : null].filter(Boolean).join(" · ") || null,
      status: "current",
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

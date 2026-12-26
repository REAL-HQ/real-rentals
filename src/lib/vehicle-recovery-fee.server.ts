/**
 * Load the configurable Vehicle Recovery Fee and add it once to a rental's ledger.
 */
import {
  DEFAULT_VEHICLE_RECOVERY_FEE,
  RECOVERY_FEE_REASON,
  RECOVERY_FEE_TYPE,
  VEHICLE_RECOVERY_FEE_KEY,
  isRecoveryFeeRow,
  normalizeRecoveryFee,
  recoveryFeeNote,
} from "@/lib/vehicle-recovery-fee";
import { etToday } from "@/lib/money-rules";

type Admin = any;

export async function loadRecoveryFeeAmount(admin: Admin): Promise<number> {
  try {
    const res = await admin.from("app_settings").select("value").eq("key", VEHICLE_RECOVERY_FEE_KEY).maybeSingle();
    if (res?.error || res?.data?.value == null) {
      const pay = await admin.from("app_settings").select("value").eq("key", "payment_settings").maybeSingle();
      const fromPay = (pay?.data?.value as Record<string, unknown> | null)?.vehicle_recovery_fee;
      if (fromPay != null) return normalizeRecoveryFee({ amount: fromPay }).amount;
      return DEFAULT_VEHICLE_RECOVERY_FEE;
    }
    return normalizeRecoveryFee(res.data.value).amount;
  } catch {
    return DEFAULT_VEHICLE_RECOVERY_FEE;
  }
}

export async function saveRecoveryFeeAmount(admin: Admin, amount: number): Promise<{ ok: true; amount: number } | { ok: false; error: string }> {
  const cfg = normalizeRecoveryFee({ amount });
  if (!(cfg.amount > 0)) return { ok: false, error: "Enter a recovery fee above $0." };
  const up = await admin.from("app_settings").upsert(
    { key: VEHICLE_RECOVERY_FEE_KEY, value: { amount: cfg.amount }, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
  if (up?.error) return { ok: false, error: up.error.message };
  return { ok: true, amount: cfg.amount };
}

export type RecoveryFeeWrite = { added: boolean; paymentId: string | null; amount: number };

/**
 * Add the Vehicle Recovery Fee once. A second call for the same rental returns
 * the existing row and writes nothing.
 */
export async function ensureRecoveryFee(
  admin: Admin,
  input: {
    rentalId: string;
    applicationId: string | null;
    vehicleId: string | null;
    kind: "repo" | "off_site";
    today?: string;
  },
): Promise<RecoveryFeeWrite> {
  const amount = await loadRecoveryFeeAmount(admin);
  const today = input.today ?? etToday();

  const rentalRes = await admin.from("rentals").select("id,recovery_fee_payment_id,application_id,vehicle_id,driver_id").eq("id", input.rentalId).maybeSingle();
  const existingId = rentalRes?.data?.recovery_fee_payment_id ? String(rentalRes.data.recovery_fee_payment_id) : null;
  if (existingId) return { added: false, paymentId: existingId, amount };

  const rows = await admin.from("payments").select("id,type,reason,notes,status").eq("rental_id", input.rentalId).limit(500);
  const prior = ((rows?.data ?? []) as any[]).find((r) => isRecoveryFeeRow(r) && !["void", "waived", "cancelled", "canceled"].includes(String(r.status ?? "")));
  if (prior?.id) {
    await admin.from("rentals").update({ recovery_fee_payment_id: prior.id }).eq("id", input.rentalId);
    return { added: false, paymentId: String(prior.id), amount };
  }

  const { applyWaiverToNewCharge } = await import("@/lib/fee-waiver.server");
  const waivedBill = await applyWaiverToNewCharge(admin, {
    rentalId: input.rentalId,
    today,
    amount,
    type: RECOVERY_FEE_TYPE,
    reason: RECOVERY_FEE_REASON,
    notes: recoveryFeeNote(input.kind, amount),
    dueDate: today,
    vehicleId: input.vehicleId ?? rentalRes?.data?.vehicle_id ?? null,
  });
  const ins = await admin.from("payments").insert({
    rental_id: input.rentalId,
    driver_id: input.applicationId ?? rentalRes?.data?.application_id ?? rentalRes?.data?.driver_id ?? null,
    vehicle_id: input.vehicleId ?? rentalRes?.data?.vehicle_id ?? null,
    type: RECOVERY_FEE_TYPE,
    reason: RECOVERY_FEE_REASON,
    amount: waivedBill.amount,
    balance_due: waivedBill.status === "waived" ? 0 : waivedBill.amount,
    late_fees: 0,
    status: waivedBill.status === "waived" ? "waived" : "unpaid",
    due_date: today,
    notes: waivedBill.notes,
  }).select("id").single();
  if (ins?.error || !ins?.data?.id) throw new Error(ins?.error?.message ?? "Could not add the Vehicle Recovery Fee.");
  await admin.from("rentals").update({ recovery_fee_payment_id: ins.data.id }).eq("id", input.rentalId);
  return { added: true, paymentId: String(ins.data.id), amount };
}

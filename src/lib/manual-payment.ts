// What "+ Add Payment" (Payments) writes. One place, so a charge staff add is owed in full on the rental
// it belongs to the moment it is saved: an open status owes the whole amount, a settled one owes nothing,
// and the row is tied to the renter's rental so Bookings, Payments and the FLEET balance all read it.
const SETTLED = new Set(["paid", "refunded", "waived", "void"]);

const r2 = (n: number) => Math.round(n * 100) / 100;

/** payments.balance_due for a new row: the full amount while it is open, 0 once settled. */
export function manualBalanceDue(status: unknown, amount: unknown): number {
  const s = String(status ?? "").trim().toLowerCase();
  const a = Number(amount);
  if (!Number.isFinite(a) || a <= 0) return 0;
  if (SETTLED.has(s)) return 0;
  // Open (unpaid, overdue, failed, current, upcoming...) and in-flight (pending) statuses owe the whole amount.
  // An unknown status is treated as open so a new charge is never silently recorded as owing nothing.
  return r2(a);
}

export type ManualRental = {
  id: string;
  application_id?: string | null;
  vehicle_id?: string | null;
  status?: string | null;
  start_date?: string | null;
  created_at?: string | null;
};

const ENDED = new Set(["closed", "ended", "cancelled", "canceled", "completed", "returned"]);

/**
 * The rental a new charge for this renter belongs to: their active rental, else one still open
 * (reserved, pending), else the latest ended one (a fee after a return, like a cleaning fee).
 * The chosen car breaks a tie. Null when the renter has no rental.
 */
export function rentalForManualPayment(rentals: readonly ManualRental[], applicationId: string | null | undefined, vehicleId?: string | null): ManualRental | null {
  if (!applicationId) return null;
  const mine = rentals.filter((r) => r.application_id === applicationId);
  if (!mine.length) return null;
  const tier = (r: ManualRental) => {
    const s = String(r.status ?? "").trim().toLowerCase();
    return s === "active" ? 0 : ENDED.has(s) ? 2 : 1;
  };
  const stamp = (r: ManualRental) => String(r.start_date ?? r.created_at ?? "");
  return [...mine].sort((a, b) => tier(a) - tier(b) || Number(vehicleId ? b.vehicle_id === vehicleId : 0) - Number(vehicleId ? a.vehicle_id === vehicleId : 0) || stamp(b).localeCompare(stamp(a)))[0] ?? null;
}

export type ManualPaymentForm = {
  driver_id?: string | null;
  vehicle_id?: string | null;
  type?: string | null;
  status?: string | null;
  amount?: number | string | null;
  due_date?: string | null;
  payment_method?: string | null;
  reason?: string | null;
};

/** The payments row to insert for the Add Payment form. */
export function manualPaymentRow(form: ManualPaymentForm, rentals: readonly ManualRental[]) {
  const rental = rentalForManualPayment(rentals, form.driver_id, form.vehicle_id);
  const amount = r2(Number(form.amount));
  const reason = String(form.reason ?? "").trim().slice(0, 200);
  const method = String(form.payment_method ?? "").trim();
  return {
    driver_id: form.driver_id ?? null,
    vehicle_id: form.vehicle_id ?? rental?.vehicle_id ?? null,
    rental_id: rental?.id ?? null,
    type: form.type || "rent",
    status: form.status || "current",
    amount,
    balance_due: manualBalanceDue(form.status || "current", amount),
    due_date: form.due_date || null,
    payment_method: method || null,
    reason: reason || null,
  };
}

// An expense was recorded, edited or deleted. Open views that read expenses
// (the ledger, the P&L, Owner P&L) listen and reload, so no page shows a stale total.
export const EXPENSES_CHANGED_EVENT = "expenses-changed";

export function notifyExpensesChanged(expenseId?: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EXPENSES_CHANGED_EVENT, { detail: { expenseId: expenseId ?? null } }));
}

/** Storage for expense receipts: private bucket "receipts", key `<vehicle id>/<epoch ms>-<6 random>.<ext>`. */
export const EXPENSE_RECEIPT_BUCKET = "receipts";
export function expenseReceiptPath(vehicleId: string | null | undefined, fileName: string, now = Date.now(), rand = Math.random().toString(36).slice(2, 8)): string {
  const ext = (fileName.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  return `${vehicleId || "unassigned"}/${now}-${rand}.${ext}`;
}

/** True when a receipt can be shown as an image thumbnail. */
export function isImageReceipt(mime: string | null | undefined, name?: string | null): boolean {
  if (mime) return mime.startsWith("image/");
  return /\.(png|jpe?g|gif|webp|heic)$/i.test(name ?? "");
}

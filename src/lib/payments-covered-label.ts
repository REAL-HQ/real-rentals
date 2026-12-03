// Copy and display helpers for a rent row another payment already settled.
// The badge reads Paid, with a "Covered Mon D, YYYY" note. Pure: no database or Stripe access.
import { fmtDate } from "@/lib/date-format";
import {
  coveringPaymentDate,
  isRentRowCovered,
  onlyLateFeesLeft,
  type DailyRentPlan,
  type StandingPayment,
} from "@/lib/rent-standing";

export const RENT_PAID_FEES_OWED_NOTE = "Rent Paid · Late Fees Owed";

export function coveredPaymentNote(ymd: string | null | undefined): string | null {
  const label = fmtDate(ymd ?? "");
  return label ? `Covered ${label}` : null;
}

export type CoveredRentDisplay = {
  coveredByPayment: boolean;
  feesOnly: boolean;
  /** When set, the status badge should read this instead of the stored status. */
  statusLabel: "Paid" | null;
  note: string | null;
  coveredOn: string | null;
};

export function coveredRentDisplay(
  row: StandingPayment,
  payments: StandingPayment[],
  opts?: { dailyPlan?: DailyRentPlan | null },
): CoveredRentDisplay {
  const feesOnly = onlyLateFeesLeft(row);
  const coveredByPayment = isRentRowCovered(row, payments, opts);
  const coveredOn = coveringPaymentDate(row, payments, opts);
  if (!coveredByPayment) {
    return { coveredByPayment: false, feesOnly: false, statusLabel: null, note: null, coveredOn: null };
  }
  if (feesOnly) {
    return { coveredByPayment: true, feesOnly: true, statusLabel: null, note: RENT_PAID_FEES_OWED_NOTE, coveredOn };
  }
  return {
    coveredByPayment: true,
    feesOnly: false,
    statusLabel: "Paid",
    note: coveredPaymentNote(coveredOn),
    coveredOn,
  };
}

export function standingFromPayment(p: {
  type?: string | null;
  status?: string | null;
  amount?: number | string | null;
  dueDate?: string | null;
  due_date?: string | null;
  paidDate?: string | null;
  paid_date?: string | null;
  balanceDue?: number | string | null;
  balance_due?: number | string | null;
  lateFees?: number | string | null;
  late_fees?: number | string | null;
  notes?: string | null;
  allocatedDates?: readonly string[] | null;
}): StandingPayment {
  return {
    type: p.type ?? "rent",
    status: p.status ?? null,
    amount: p.amount ?? null,
    notes: p.notes ?? null,
    dueDate: p.dueDate ?? p.due_date ?? null,
    paidDate: p.paidDate ?? p.paid_date ?? null,
    balanceDue: p.balanceDue ?? p.balance_due ?? null,
    lateFees: p.lateFees ?? p.late_fees ?? null,
    allocatedDates: p.allocatedDates ?? null,
  };
}

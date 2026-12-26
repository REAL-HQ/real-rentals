// One rule for "overdue" (Dolmar, Dec 15 2026): a rent or fee payment due TODAY is not
// overdue until its due date has fully ended in America/New_York, even when a charge
// attempt for it already failed. Until then it is "Due Today" and stays in Upcoming.
//
// Overdue only when the due date, as an ET calendar date, is before today's ET date.
// payments.due_date is a date column (an ET calendar day already); a timestamp is read
// on the ET calendar (etDay), never by its UTC date, which rolls over at 7 PM ET.
import { etDay, etToday } from "@/lib/money-rules";

/** Label for money due today that is still unpaid. Title Case, two words. */
export const DUE_TODAY_LABEL = "Due Today";

/** The due date as an ET calendar day (YYYY-MM-DD), or null when missing or unreadable. */
export function dueDayEt(dueDate: string | null | undefined): string | null {
  return etDay(dueDate == null ? null : String(dueDate));
}

/**
 * True only when the due date's ET calendar day is before today's ET day.
 * Due today, due later, or no readable due date: false.
 */
export function isPastDueDay(dueDate: string | null | undefined, today: string = etToday()): boolean {
  const due = dueDayEt(dueDate);
  return due != null && due < today;
}

/** True when the due date's ET calendar day is today's ET day. */
export function isDueToday(dueDate: string | null | undefined, today: string = etToday()): boolean {
  const due = dueDayEt(dueDate);
  return due != null && due === today;
}

/**
 * Display status for an unpaid charge. A failed attempt does not change the
 * badge: Due until the ET due day ends, then Overdue.
 */
export function unpaidChargeStatus(dueDate: string | null | undefined, today: string = etToday()): "due" | "overdue" {
  return isPastDueDay(dueDate, today) ? "overdue" : "due";
}

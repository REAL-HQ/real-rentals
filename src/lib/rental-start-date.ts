/**
 * Setting a rental or application start date as a date-only Eastern calendar
 * day. Parsing never uses `new Date("YYYY-MM-DD")`.
 */
import { dateOnly } from "@/lib/date-format";
import { parseDateOnly } from "@/lib/agreement-dates";

export const START_DATE_OPEN_STATUSES = ["pending_reservation", "reserved", "on_hold"] as const;

export type StartDateWrite =
  | { ok: true; startDate: string }
  | { ok: false; status: 400 | 409; error: string; expected?: string; existing?: string };

/** A real YYYY-MM-DD calendar day, or null. */
export function parseStartDate(raw: unknown): string | null {
  const only = dateOnly(typeof raw === "string" ? raw.trim() : raw == null ? null : String(raw));
  if (!only || !parseDateOnly(only)) return null;
  return only;
}

export function startDateMismatchBody(expected: string, existing: string) {
  return {
    ok: false as const,
    error: `Start date mismatch: expected ${expected}, existing ${existing}. Nothing was changed.`,
    mismatch: { field: "start_date", expected, existing },
    expected,
    existing,
  };
}

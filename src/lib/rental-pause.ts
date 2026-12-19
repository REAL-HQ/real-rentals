/**
 * Pause / Arrangement: one rule for Stripe pause_collection, the booking due
 * date, and reminder / late-fee suppression (Adam Waez, Dec 14-15 2026).
 *
 * Resume date is the Eastern day billing, reminders and late fees start again.
 * The pause covers today through the day before resume. Pure: no database,
 * no Stripe.
 */
import { addDaysISO } from "@/lib/rent-standing";

export const PAUSE_COLUMNS =
  "id,status,application_id,stripe_subscription_id,next_payment_due,pause_resume_on,pause_started_on,pause_reason,pause_notes,next_payment_due_before_pause";

export type RentalPauseState = {
  resumeOn: string;
  startedOn: string | null;
  reason: string | null;
  notes: string | null;
  dueBeforePause: string | null;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isoDay(v: unknown): string | null {
  if (v == null) return null;
  const d = String(v).slice(0, 10);
  return ISO_DAY.test(d) ? d : null;
}

/** Unix seconds for midnight Eastern on `day` (YYYY-MM-DD). */
export function etMidnightUnix(day: string): number {
  const probe = new Date(`${day}T12:00:00Z`);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" })
    .formatToParts(probe)
    .find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  const zone = offset.replace("GMT", "") || "-05:00";
  return Math.floor(Date.parse(`${day}T00:00:00${zone}`) / 1000);
}

export function pauseFromRental(row: Record<string, unknown> | null | undefined, today: string): RentalPauseState | null {
  const resumeOn = isoDay(row?.pause_resume_on);
  if (!resumeOn) return null;
  if (resumeOn <= today) return null;
  return {
    resumeOn,
    startedOn: isoDay(row?.pause_started_on),
    reason: row?.pause_reason == null ? null : String(row.pause_reason),
    notes: row?.pause_notes == null ? null : String(row.pause_notes),
    dueBeforePause: isoDay(row?.next_payment_due_before_pause),
  };
}

/** True while today is before the resume date. */
export function isArrangementPaused(row: Record<string, unknown> | null | undefined, today: string): boolean {
  return pauseFromRental(row, today) != null;
}

/** Last paused day (the day before resume). */
export function pauseThrough(resumeOn: string): string {
  return addDaysISO(resumeOn, -1);
}

export function pauseBlockers(input: { resumeOn?: unknown; today: string; status?: unknown }): string[] {
  const out: string[] = [];
  if (String(input.status ?? "") !== "active") out.push("Only an active rental can be paused.");
  const resume = isoDay(input.resumeOn);
  if (!resume) out.push("Enter a resume date.");
  else if (resume <= input.today) out.push("Resume date must be after today.");
  return out;
}

export function stripePauseParams(resumeOn: string): { pause_collection: { behavior: "void"; resumes_at: number } } {
  return { pause_collection: { behavior: "void", resumes_at: etMidnightUnix(resumeOn) } };
}

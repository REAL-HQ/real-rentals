/**
 * Editable applicant texts for the waitlist (Dolmar, Dec 29 2026):
 *   - Car Taken: sent when another approved applicant paid the Reservation Fee first.
 *   - Car Available: sent to everyone on the waitlist at once when a car opens up.
 * Stored in app_settings under WAITLIST_TEXT_TEMPLATES_KEY. Saving never sends.
 *
 * Rules: first come, first served. Never a waitlist position or "first in line".
 * Never mentions autopay or the card on file. No em dashes. Always ends with the STOP line.
 */

export const WAITLIST_TEXT_TEMPLATES_KEY = "waitlist_text_templates";
export const FIRST_NAME_TOKEN = "{First Name}";
export const STOP_LINE = "Reply STOP to opt out.";

export const CAR_TAKEN_TEXT_DEFAULT =
  "Hi {First Name}, it's Real Rentals. Sorry, the car you applied for was just rented by someone else. Good news: we're adding more cars and SUVs soon. If you're still interested, we'll keep you on our waitlist and text you when one is ready. It's first come, first served, so the first approved renter to sign and pay the $50 reservation fee gets it, and that fee goes toward your first week's rent. Reply STOP to opt out.";

export const CAR_AVAILABLE_TEXT_DEFAULT =
  "Hi {First Name}, it's Real Rentals. Good news: a car just opened up! It's first come, first served, so the first approved renter to sign and pay the $50 reservation fee gets it, and that fee goes toward your first week's rent. Reply here if you're still interested and we'll send your agreement. Reply STOP to opt out.";

export type WaitlistTextTemplates = { carTaken: string; carAvailable: string };
export type WaitlistTextKind = keyof WaitlistTextTemplates;

export const DEFAULT_WAITLIST_TEXT_TEMPLATES: WaitlistTextTemplates = {
  carTaken: CAR_TAKEN_TEXT_DEFAULT,
  carAvailable: CAR_AVAILABLE_TEXT_DEFAULT,
};

export const WAITLIST_TEXT_LABELS: Record<WaitlistTextKind, string> = {
  carTaken: "Car Taken",
  carAvailable: "Car Available",
};

export const MAX_WAITLIST_TEXT = 640;

/** First word of a full name, trimmed. "" when there is none. */
export function firstNameOf(fullName: string | null | undefined): string {
  const first = String(fullName ?? "").trim().split(/\s+/)[0] ?? "";
  // Never put a stray symbol or number in front of someone.
  return /[A-Za-z]/.test(first) ? first.replace(/[^A-Za-z'\-.]/g, "").slice(0, 40) : "";
}

/**
 * Fill {First Name}. With no first name, "Hi {First Name}," becomes "Hi there,"
 * so the text starts "Hi there, it's Real Rentals."
 */
export function fillWaitlistText(template: string, fullName: string | null | undefined): string {
  const first = firstNameOf(fullName);
  const t = String(template ?? "");
  const filled = t.split(FIRST_NAME_TOKEN).join(first || "there");
  return filled.replace(/\s+/g, " ").trim();
}

/** Why a template cannot be saved, or null. */
export function waitlistTextProblem(body: string): string | null {
  const t = String(body ?? "").trim();
  if (!t) return "Text is empty.";
  if (t.length > MAX_WAITLIST_TEXT) return `Keep it under ${MAX_WAITLIST_TEXT} characters.`;
  if (!t.includes(STOP_LINE)) return `Must include "${STOP_LINE}"`;
  if (/\u2014/.test(t)) return "Use a comma or period instead of an em dash.";
  if (/#\s?\d/.test(t) || /first in line|waitlist order|your (spot|position|place)/i.test(t)) return "No waitlist position. It's first come, first served.";
  if (/autopay|auto-pay|card on file|saved card/i.test(t)) return "Never mention autopay or the card on file.";
  const unknown = (t.match(/\{[^}]*\}/g) ?? []).filter((m) => m !== FIRST_NAME_TOKEN);
  if (unknown.length) return `Unknown token ${unknown[0]}. Use ${FIRST_NAME_TOKEN}.`;
  return null;
}

/** Stored value (any shape) merged over the defaults. A bad or empty field uses its default. */
export function mergeWaitlistTextTemplates(value: unknown): WaitlistTextTemplates {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const pick = (k: WaitlistTextKind) => {
    const s = typeof v[k] === "string" ? String(v[k]).trim() : "";
    return s && !waitlistTextProblem(s) ? s : DEFAULT_WAITLIST_TEXT_TEMPLATES[k];
  };
  return { carTaken: pick("carTaken"), carAvailable: pick("carAvailable") };
}

/** Sample texts for the Waitlist Car Available Text card. */
export const WAITLIST_CAR_AVAILABLE_SMS_PREVIEWS: { label: string; body: string }[] = [
  { label: "With Name", body: fillWaitlistText(CAR_AVAILABLE_TEXT_DEFAULT, "Jordan Smith") },
  { label: "No Name", body: fillWaitlistText(CAR_AVAILABLE_TEXT_DEFAULT, null) },
];

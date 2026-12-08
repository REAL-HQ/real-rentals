// Every status/data color must come from this shared palette.
export const STATUS_COLORS = {
  green: "#4CD964",      // Rented / Rent / collected / paid
  yellow: "#FFCC33",     // Reserved / Upcoming
  yellowSoft: "#FFE566", // Pending Reservation
  orange: "#FF9500",     // Overdue (only orange in the app)
  red: "#FF3B30",        // Maintenance / Needs Setup / Unavailable / Incidentals / Service / Expenses
  blue: "#007AFF",       // For Sale
  gray: "#8E8E93",       // Reservations (Dolmar's gray choice)
  grayLight: "#C7C7CC",  // Available / Other / Fee / Billed
} as const;

// Darker shade of the SAME hue, only for text/icons on white (the base fills fail contrast on white). One text colour per hue, used everywhere.
export const STATUS_TEXT = {
  green: "#1F7F36", yellow: "#946800", orange: "#C93400", red: "#D70015", blue: "#0062CC", gray: "#636366",
} as const;

/** "#4CD964" at an alpha, as the rgba() the soft fills use. Every tint and band is one of the base hues above, never its own color. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1]!, 16)},${parseInt(m[2]!, 16)},${parseInt(m[3]!, 16)},${alpha.toFixed(2)})`;
}

/** Dark text for anything printed on a base fill (a filled card, a band). */
export const STATUS_ON_FILL = "#111114";

// Whole-card fills (Dolmar, Dec 8 2026): exactly the chart's base hues, so the cards, the bars, the
// legend dots and the hover overlay are one palette. All three carry dark text. White on the red
// base is 3.55:1: enough only for large text, and the card's 12px label and 22px semibold number
// are not large text under WCAG, so red takes dark text too (5.3:1). Green is 9.9:1, yellow 12.5:1.
export const STATUS_CARD = {
  red: { bg: STATUS_COLORS.red, fg: STATUS_ON_FILL },
  green: { bg: STATUS_COLORS.green, fg: STATUS_ON_FILL },
  yellow: { bg: STATUS_COLORS.yellow, fg: STATUS_ON_FILL },
} as const;

// Soft backgrounds for pills/cards (same hue at low alpha).
export const STATUS_TINT = {
  green: withAlpha(STATUS_COLORS.green, 0.14), yellow: withAlpha(STATUS_COLORS.yellow, 0.2), orange: withAlpha(STATUS_COLORS.orange, 0.14),
  red: withAlpha(STATUS_COLORS.red, 0.1), blue: withAlpha(STATUS_COLORS.blue, 0.12), gray: withAlpha(STATUS_COLORS.gray, 0.14),
} as const;

// Whole-column bands behind a table column (By Vehicle: Actual Net green, Projected Net yellow).
// The base hue at 12-15% so it reads as a band and every STATUS_TEXT tone on it still passes WCAG AA.
export const STATUS_BAND = {
  green: withAlpha(STATUS_COLORS.green, 0.12), yellow: withAlpha(STATUS_COLORS.yellow, 0.15),
} as const;

// A soft pill or chip: the hue's tint with its text tone on it. One definition for every "good / watch / problem" pill.
export const STATUS_PILL = {
  green: { backgroundColor: STATUS_TINT.green, color: STATUS_TEXT.green },
  yellow: { backgroundColor: STATUS_TINT.yellow, color: STATUS_TEXT.yellow },
  orange: { backgroundColor: STATUS_TINT.orange, color: STATUS_TEXT.orange },
  red: { backgroundColor: STATUS_TINT.red, color: STATUS_TEXT.red },
} as const;

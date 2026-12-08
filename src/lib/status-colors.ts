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

// Whole-card fills with the text that goes on them (WCAG AA). Red and green use the darker
// tone of the hue so white text passes 4.5:1; yellow keeps the base fill with dark text.
export const STATUS_CARD = {
  red: { bg: STATUS_TEXT.red, fg: "#FFFFFF" },       // 5.38:1
  green: { bg: STATUS_TEXT.green, fg: "#FFFFFF" },   // 5.06:1
  yellow: { bg: STATUS_COLORS.yellow, fg: "#111114" }, // 12.51:1
} as const;

// Soft backgrounds for pills/cards (same hue at low alpha).
export const STATUS_TINT = {
  green: "rgba(76,217,100,0.14)", yellow: "rgba(255,204,51,0.20)", orange: "rgba(255,149,0,0.14)",
  red: "rgba(255,59,48,0.10)", blue: "rgba(0,122,255,0.12)", gray: "rgba(142,142,147,0.14)",
} as const;

// Whole-column bands behind a table column (By Vehicle: Actual Net green, Projected Net yellow).
// The base hue at 12-15% so it reads as a band and every STATUS_TEXT tone on it still passes WCAG AA.
export const STATUS_BAND = {
  green: "rgba(76,217,100,0.12)", yellow: "rgba(255,204,51,0.15)",
} as const;

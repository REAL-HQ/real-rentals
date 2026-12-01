// Date ranges for the revenue card, and the prior period to compare against.
//
// Pure and client-safe so the arithmetic can be tested without a browser.
//
// The comparison period is always the same *length* immediately before the
// range. That is what makes a part-finished period honest: eleven days into
// the month, "This Month" compares against the eleven days before it started,
// not against a full previous month that would always look larger.

import { addDays, etToday, monthRange, quarterRange, weekStart } from "@/lib/money-rules";

export type RangeKey =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_7"
  | "this_month"
  | "last_30"
  | "this_quarter"
  | "this_year"
  | "custom";

export const RANGE_LABELS: Array<{ key: RangeKey; label: string }> = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This Week" },
  { key: "last_7", label: "Last 7 Days" },
  { key: "this_month", label: "This Month" },
  { key: "last_30", label: "Last 30 Days" },
  { key: "this_quarter", label: "This Quarter" },
  { key: "this_year", label: "This Year" },
  { key: "custom", label: "Custom" },
];

/** Inclusive day range, as the YYYY-MM-DD strings payments.paid_date stores. */
export type DayRange = { from: string; to: string };

// Eastern Time calendar days (money-rules.ts), never the browser's or the
// server's clock zone: "This Month" on Dec 1 at 00:30 ET is December on every
// screen, wherever it is read (Dolmar t911u, Dec 1 2026).
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

export function resolveRange(
  key: RangeKey,
  today = new Date(),
  custom?: Partial<DayRange>,
): DayRange {
  const t = etToday(today);

  switch (key) {
    case "today":
      return { from: t, to: t };
    case "yesterday": {
      const y = addDays(t, -1);
      return { from: y, to: y };
    }
    case "this_week":
      // Weeks start Sunday, matching the Billed vs Collected buckets.
      return { from: weekStart(t), to: t };
    case "last_7":
      return { from: addDays(t, -6), to: t };
    case "this_month":
      return { from: monthRange(t).from, to: t };
    case "last_30":
      return { from: addDays(t, -29), to: t };
    case "this_quarter":
      return { from: quarterRange(t).from, to: t };
    case "this_year":
      return { from: `${t.slice(0, 4)}-01-01`, to: t };
    case "custom": {
      const from = custom?.from || addDays(t, -29);
      const to = custom?.to || t;
      // Tolerate a backwards custom range rather than returning nothing.
      return from <= to ? { from, to } : { from: to, to: from };
    }
  }
}

/** The equally long stretch ending the day before `range` starts. */
export function priorRange(range: DayRange): DayRange {
  const days = daysBetween(range.from, range.to) + 1;
  const priorTo = addDays(range.from, -1);
  return { from: addDays(priorTo, -(days - 1)), to: priorTo };
}

/** Short human label for a resolved range, e.g. "Mar 1 – Mar 11". */
export function describeRange(r: DayRange): string {
  const f = new Date(r.from + "T12:00:00Z");
  const t = new Date(r.to + "T12:00:00Z");
  const fmt = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  return r.from === r.to ? fmt(f) : `${fmt(f)} – ${fmt(t)}`;
}

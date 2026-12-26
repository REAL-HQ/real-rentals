// One date format for the whole site (display only):
//   fmtDate         Oct 11, 2026
//   fmtDateTime     Oct 11, 2026, 7:30 AM
//   fmtDateNumeric  10/11/2026   (tight spaces, exports a person reads)
// Date-only strings ("2026-10-11") are read as calendar dates, never shifted
// by timezone. Stored values, sorting, filtering and API formats stay ISO.

type DateInput = string | number | Date | null | undefined;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Date-only, or a midnight-UTC stamp of a date column (never a real clock time). */
const DATE_ONLY_OR_UTC_MIDNIGHT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00:00(?:\.\d+)?(?:Z|[+-]00:00)?)?$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * YYYY-MM-DD from a date-only column. Never parses the value with `new Date()`
 * and never reads it in a timezone: "2026-12-29" stays the 29th in
 * America/New_York. Midnight-UTC stamps of a date column count as that day.
 */
export function dateOnly(v: DateInput): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string") {
    const m = DATE_ONLY_OR_UTC_MIDNIGHT.exec(v.trim());
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const probe = new Date(Date.UTC(y, mo - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

function toDate(v: DateInput): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "string") {
    const only = dateOnly(v);
    if (only) {
      const m = DATE_ONLY.exec(only)!;
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Oct 11, 2026. Returns "" for empty/invalid input. */
export function fmtDate(v: DateInput, ..._ignored: unknown[]): string {
  const only = typeof v === "string" ? dateOnly(v) : null;
  if (only) {
    const m = DATE_ONLY.exec(only)!;
    return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  }
  const d = toDate(v);
  if (!d) return "";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** Same as fmtDate. Shared name for date-only columns. */
export const formatDateOnly = fmtDate;

/** "Dec 29, 2026" or "2026-12-29" → "2026-12-29". */
export function isoFromDateLabel(v: unknown): string | null {
  const only = dateOnly(typeof v === "string" ? v : null);
  if (only) return only;
  const s = String(v ?? "").trim();
  const m = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})$/i.exec(s);
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[1].slice(0, 3).toLowerCase()) + 1;
  if (month < 1) return null;
  return dateOnly(`${m[3]}-${String(month).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`);
}

/**
 * Tue, Dec 29. Weekday form of a date-only value, read from the calendar
 * fields (UTC noon of that day), never from `new Date("YYYY-MM-DD")` in ET.
 */
export function fmtDateWeekday(v: DateInput): string {
  const ymd = typeof v === "string" ? dateOnly(v) ?? dateOnly(v.trim().slice(0, 10)) : null;
  if (!ymd) {
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
      return `${WEEKDAYS[v.getDay()]}, ${MONTHS[v.getMonth()]} ${v.getDate()}`;
    }
    return "";
  }
  const m = DATE_ONLY.exec(ymd)!;
  const utc = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAYS[utc.getUTCDay()]}, ${MONTHS[utc.getUTCMonth()]} ${utc.getUTCDate()}`;
}

/** Oct 11, 2026, 7:30 AM */
export function fmtDateTime(v: DateInput, ..._ignored: unknown[]): string {
  const d = toDate(v);
  if (!d) return "";
  const t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${fmtDate(d)}, ${t}`;
}

/** 09:05 → 9:05 AM; invalid or missing values remain Not Set. */
export function formatReservationTime(raw: string | null | undefined): string {
  const value = String(raw ?? "").trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return "Not Set";
  const hour = Number(value.slice(0, 2));
  return `${hour % 12 || 12}:${value.slice(3)} ${hour >= 12 ? "PM" : "AM"}`;
}

/** 10/11/2026 */
export function fmtDateNumeric(v: DateInput): string {
  if (typeof v === "string") {
    const only = dateOnly(v);
    const m = only ? DATE_ONLY.exec(only) : null;
    if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  }
  const d = toDate(v);
  if (!d) return "";
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()}`;
}

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/**
 * Activity stamp in America/New_York: "Nov 21, 2026 · 2:04 PM ET".
 * A date-only value ("2026-11-21") has no real time, so it shows the date
 * alone; no invented midnight.
 */
function etParts(v: DateInput): Record<string, string> | null {
  if (typeof v === "string" && dateOnly(v)) return null;
  const d = toDate(v);
  if (!d) return null;
  const p: Record<string, string> = {};
  for (const part of ET_PARTS.formatToParts(d)) p[part.type] = part.value;
  return p;
}

export function fmtActivityStamp(v: DateInput): string {
  if (typeof v === "string" && dateOnly(v)) return fmtDate(v);
  const p = etParts(v);
  if (!p) return "";
  return `${p.month} ${p.day}, ${p.year} · ${p.hour}:${p.minute} ${p.dayPeriod.toUpperCase()} ET`;
}

/** Clock time in America/New_York: "2:35 PM ET". Empty when there is no timestamp. */
export function fmtTimeEt(v: DateInput): string {
  const p = etParts(v);
  if (!p?.hour || !p.minute || !p.dayPeriod) return "";
  return `${p.hour}:${p.minute} ${p.dayPeriod.toUpperCase()} ET`;
}

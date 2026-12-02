// One date format for the whole site (display only):
//   fmtDate         Oct 11, 2026
//   fmtDateTime     Oct 11, 2026, 7:30 AM
//   fmtDateNumeric  10/11/2026   (tight spaces, exports a person reads)
// Date-only strings ("2026-10-11") are read as calendar dates, never shifted
// by timezone. Stored values, sorting, filtering and API formats stay ISO.

type DateInput = string | number | Date | null | undefined;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function toDate(v: DateInput): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "string") {
    const m = DATE_ONLY.exec(v.trim());
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Oct 11, 2026. Returns "" for empty/invalid input. */
export function fmtDate(v: DateInput, ..._ignored: unknown[]): string {
  if (typeof v === "string") {
    const m = DATE_ONLY.exec(v.trim());
    if (m) return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  }
  const d = toDate(v);
  if (!d) return "";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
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
    const m = DATE_ONLY.exec(v.trim());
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
  if (typeof v === "string" && DATE_ONLY.test(v.trim())) return null;
  const d = toDate(v);
  if (!d) return null;
  const p: Record<string, string> = {};
  for (const part of ET_PARTS.formatToParts(d)) p[part.type] = part.value;
  return p;
}

export function fmtActivityStamp(v: DateInput): string {
  if (typeof v === "string" && DATE_ONLY.test(v.trim())) return fmtDate(v);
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

/**
 * Inbox rental context (plan upgrade 12, Dolmar t985u, Dec 4 2026). Pure.
 * The one line under a conversation's header that ties the thread to its
 * rental, like Turo threads tied to a trip: status, dates and rate.
 */
import { formatEarningsDate } from "@/lib/earnings-hub";

export type InboxRental = { status: string; start: string | null; end: string | null; weeklyRate: number | null };

const STATUS: Record<string, string> = {
  active: "Active Rental", closed: "Returned", returned: "Returned", completed: "Returned",
  reserved: "Reserved", on_hold: "On Hold", pending_reservation: "Reserved", cancelled: "Cancelled",
};

export function rentalStatusLabel(status: string): string {
  const k = String(status ?? "").trim().toLowerCase();
  return STATUS[k] ?? (k ? k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Rental");
}

const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? formatEarningsDate(v.slice(0, 10)) : null);

/** "Active Rental · Since Nov 5, 2026 · $350 / Week", "Returned · Sep 10, 2026 to Oct 28, 2026". */
export function rentalContextLine(r: InboxRental): string {
  const start = day(r.start);
  const end = day(r.end);
  const active = String(r.status).toLowerCase() === "active";
  const dates = start && end && !active ? `${start} to ${end}` : start ? (active ? `Since ${start}` : `Starts ${start}`) : null;
  const rate = r.weeklyRate != null && r.weeklyRate > 0 ? `$${r.weeklyRate.toLocaleString("en-US")} / Week` : null;
  return [rentalStatusLabel(r.status), dates, rate].filter(Boolean).join(" · ");
}

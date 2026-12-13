/** Pure helpers for the Bookings page tabs (Reserved / Active / Completed / Cancelled). */

export const BOOKINGS_VIEWS = [
  { id: "reserved", label: "Reserved" },
  { id: "active", label: "Active" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
] as const;

export type BookingsView = (typeof BOOKINGS_VIEWS)[number]["id"];

export function parseBookingsView(
  raw: string | undefined | null,
  opts: { canViewBoard: boolean; openId?: string | null },
): BookingsView {
  const v = String(raw ?? "").toLowerCase();
  // "booked" is the old name for Reserved. "past" and "all" are the old Past
  // tab, which is now Completed. Old links keep working.
  if (v === "reserved" || v === "booked") return "reserved";
  if (v === "cancelled" || v === "canceled" || v === "swap") return "cancelled";
  if (v === "completed" || v === "past" || v === "all") return "completed";
  if (v === "active" || v === "board") return opts.canViewBoard ? "active" : "completed";
  if (opts.openId) return "completed";
  return opts.canViewBoard ? "active" : "completed";
}

/**
 * Where an open booking record (`?id=`) is shown, so closing it can go back
 * to the tab it was opened from.
 *
 * Reserved and Active rows open the record over their own tab: the URL keeps
 * `view=reserved` or `view=active` and adds `detail=open`, so the list under the
 * modal (its filter, sort and search) stays mounted and closing lands right
 * back on it. Before, both rows sent `view=past`, which is the old name for
 * Completed, so closing always landed on Completed.
 *
 * - "overlay": the workspace shows the record over Reserved or Active.
 * - "list": Completed or Cancelled shows it (BookingsPanel owns that modal).
 * - "none": no record. A bare `view=reserved&id=` still only focuses that
 *   reservation's row, as Driver links expect.
 */
export type BookingRecordHost = "overlay" | "list" | "none";

export const BOOKING_DETAIL_PARAM = "detail";

export function bookingRecordHost(input: { view: BookingsView; openId?: string | null; detail?: string | null }): BookingRecordHost {
  if (!input.openId) return "none";
  if (input.view === "active") return "overlay";
  if (input.view === "reserved") return input.detail === "open" ? "overlay" : "none";
  return "list";
}

/** The search a Reserved or Active row opens: the record over the same tab. */
export function bookingRowSearch(origin: "reserved" | "active", id: string) {
  return { tab: "bookings", view: origin, id, [BOOKING_DETAIL_PARAM]: "open" } as { tab: "bookings"; view: "reserved" | "active"; id: string; detail: "open" };
}

/**
 * A link straight to a record with no tab of its own (`view=past`, `view=all`
 * or no view, which every other page sends) closes to the tab the booking
 * belongs to, Active for an active rental, rather than always to Completed.
 * An explicit Completed or Cancelled view keeps closing to that tab.
 */
export function isTabNeutralRecordLink(rawView: string | undefined | null): boolean {
  const v = String(rawView ?? "").toLowerCase();
  return v === "" || v === "past" || v === "all";
}

export function bookingsViewForPhase(phase: string | null | undefined, opts: { canViewBoard: boolean }): BookingsView {
  if (phase === "active") return opts.canViewBoard ? "active" : "completed";
  if (phase === "reserved") return "reserved";
  if (phase === "cancelled" || phase === "swap") return "cancelled";
  return "completed";
}

/** The Bookings search for a tab with nothing open. Active is the default and stays out of the URL. */
export function bookingsTabSearch(view: BookingsView): { tab: "bookings"; view?: BookingsView } {
  return view === "active" ? { tab: "bookings" } : { tab: "bookings", view };
}

/**
 * History state a row adds when it opens a record over its tab. Closing then
 * steps back one entry, so the browser Back button never reopens a record the
 * operator just closed. A record reached any other way (a pasted link, a new
 * tab) has no such entry and closes by replacing the URL instead.
 */
export const BOOKING_FROM_LIST_STATE_KEY = "bookingFromList";
export const BOOKING_FROM_LIST_STATE = { [BOOKING_FROM_LIST_STATE_KEY]: true } as const;

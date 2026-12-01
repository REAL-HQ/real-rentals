// Staff "View As" for the Driver Portal. Client-safe and pure, so it can be tested.
//
// Two ways to look at the portal from a driver's side:
//   - Demo Driver: sample data only, built on the client. Never calls a driver
//     read on the server and never shows a real renter.
//   - A real driver: the staff member stays signed in as themselves. Reads
//     carry `previewDriverId`, which the server checks (Owner or Manager only,
//     audit logged) in driver-preview.server.ts. No driver session is created.
// Both are view only: every portal call that is not a known read is refused
// in the browser, and portal writes refuse staff on the server as well.
import type { StaffTier } from "@/lib/roles";

export const VIEW_ONLY = "View Only";
export const VIEW_ONLY_DETAIL = "Changes are off while you View As.";
export const DEMO_DRIVER_LABEL = "Demo Driver";
export const DEMO_PARTNER_LABEL = "Demo Partner";

/** Which portal is being viewed. */
export type ViewAsPortal = "driver" | "partner";

export type ViewAsState =
  | { mode: "demo"; portal: ViewAsPortal }
  | { mode: "driver"; driverId: string }
  | { mode: "partner"; partnerId: string };

export function viewAsPortal(state: ViewAsState): ViewAsPortal {
  return state.mode === "demo" ? state.portal : state.mode;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only Owner and Manager staff may View As (Owner covers the Admin role). Coordinators may not. */
export function canViewAsDriver(tier: StaffTier | null | undefined): boolean {
  return tier === "owner" || tier === "manager";
}

/**
 * `/portal?preview=1` is the Demo Driver; `&driver=<account id>` is that driver.
 * `/partner?preview=1` is the Demo Partner; `&partner=<partner id>` is that partner.
 */
export function parseViewAs(search: string, portal: ViewAsPortal = "driver"): ViewAsState | null {
  const p = new URLSearchParams(search);
  if (!/^"?1"?$/.test(p.get("preview") ?? "")) return null;
  const id = (p.get(portal) ?? "").trim();
  if (id && UUID.test(id)) {
    return portal === "driver" ? { mode: "driver", driverId: id.toLowerCase() } : { mode: "partner", partnerId: id.toLowerCase() };
  }
  return { mode: "demo", portal };
}

export function viewAsHref(target: { driverId?: string | null } = {}): string {
  const id = target.driverId && UUID.test(target.driverId) ? target.driverId : null;
  return id ? `/portal?preview=1&driver=${encodeURIComponent(id)}` : "/portal?preview=1";
}

export function partnerViewAsHref(target: { partnerId?: string | null } = {}): string {
  const id = target.partnerId && UUID.test(target.partnerId) ? target.partnerId : null;
  return id ? `/partner?preview=1&partner=${encodeURIComponent(id)}` : "/partner?preview=1";
}

/**
 * How a portal server call behaves while viewing as.
 *   demo: a read with sample data (answered on the client)
 *   read: a read with no sample data (server in driver mode, quiet empty in demo)
 *   file: opens a file (server in driver mode, View Only in demo)
 *   write: anything else
 */
export type PortalCallKind = "demo" | "read" | "file" | "write";
export type PortalCallAction = "server" | "sample" | "empty" | "block";

export function viewAsCallAction(state: ViewAsState | null, kind: PortalCallKind): PortalCallAction {
  if (!state) return "server";
  if (kind === "write") return "block";
  if (state.mode !== "demo") return "server";
  if (kind === "demo") return "sample";
  if (kind === "read") return "empty";
  return "block";
}

export class ViewOnlyError extends Error {
  readonly viewOnly = true;
  constructor() {
    super(VIEW_ONLY);
    this.name = "ViewOnlyError";
  }
}

export function isViewOnlyError(e: unknown): boolean {
  return Boolean(e && typeof e === "object" && (e as { viewOnly?: unknown }).viewOnly === true);
}

/** Quiet failure for a demo read with no sample data: sections hide on error. */
export class DemoEmptyError extends Error {
  constructor() {
    super("Not In Demo");
    this.name = "DemoEmptyError";
  }
}

/** Plate search key: letters and digits only, upper case. */
export function plateSearchKey(term: string): string {
  return term.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/** The Demo Driver / Demo Partner row is pinned only while the search box is empty. */
export function showDemoInPicker(query: string): boolean {
  return query.trim() === "";
}

/**
 * Empty state for the View As picker. With no search, says there are no
 * accounts yet (and points to the demo); with a search, says nothing matches.
 * detailLines are separate sentences so the dropdown can put each on its own row.
 */
export function viewAsPickerEmpty(portal: ViewAsPortal, query: string): { title: string; detailLines: string[] } {
  const searching = query.trim() !== "";
  if (portal === "partner") {
    return searching
      ? { title: "No Partners Match", detailLines: ["Try a name, business, plate or email."] }
      : { title: "No Partner Accounts Yet", detailLines: [
          "Partners show here once an owner is approved.",
          "Use Demo Partner to preview.",
        ] };
  }
  return searching
    ? { title: "No Drivers Match", detailLines: ["Try a name, plate or email."] }
    : { title: "No Driver Accounts Yet", detailLines: ["Use Demo Driver to preview."] };
}

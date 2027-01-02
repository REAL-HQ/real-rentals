// Vehicle Prep Checklist (CRC Fleet Manager review, Jan 2 2027): the turnaround
// check between rentals, before a car goes out again.
//
// WARNING ONLY. It never changes vehicles.status, never feeds
// public.vehicle_rental_ready_missing (the rental-ready DB check), never blocks a
// status change, a rental or the available_from auto-flip in the 5-minute
// automations cron. Making any of it blocking is a separate decision for the owner.
//
// Six items. Three come from data the site already keeps, so nobody ticks them:
//   2 Keys              vehicles.key_count (keysTrackerCheck, the Keys & Tracker pills)
//   Tracker Online      a tracker on the car (hasTracker) that reported in the last 24 hours (gps_last_ping_at)
//   Registration & Insurance   registration_expires_on and insurance_expires_on, the same
//                       checks as Vehicle Readiness (registrationInsuranceChecks, the same checks as the Turnaround board); Insurance here is Fleet Insurance
// Three are ticked by staff for this turnaround (public.vehicle_prep_checks,
// migration 20270102070000, not applied):
//   Cleaned, Photos Taken, Tires & Fluids
// A tick counts only when it was made on or after the day the last rental ended,
// so every turnaround starts unticked.
import { hasTracker, keysTrackerCheck, REQUIRED_KEYS, type KeysTrackerFacts } from "@/lib/vehicle-keys-tracker";
import { registrationInsuranceChecks } from "@/lib/vehicle-turnaround";

export const PREP_MANUAL_ITEMS = ["cleaned", "photos", "tires_fluids"] as const;
export type PrepManualItem = (typeof PREP_MANUAL_ITEMS)[number];
export const PREP_ITEMS = ["cleaned", "photos", "keys", "tracker", "tires_fluids", "reg_ins"] as const;
export type PrepItem = (typeof PREP_ITEMS)[number];

export const PREP_ITEM_LABEL: Record<PrepItem, string> = {
  cleaned: "Cleaned",
  photos: "Photos Taken",
  keys: `${REQUIRED_KEYS} Keys`,
  tracker: "Tracker Online",
  tires_fluids: "Tires & Fluids",
  reg_ins: "Registration & Insurance",
};

/** A tracker that has not reported for this long reads Not Reporting. */
export const TRACKER_ONLINE_HOURS = 24;
export const PREP_TABLE = "vehicle_prep_checks";
export const PREP_VEHICLE_COLUMNS = "id,key_count,gps_provider,gps_device_id,gps_serial,gps_imei,gps_status,gps_last_ping_at,registration_expires_on,insurance_expires_on";

export type PrepVehicle = KeysTrackerFacts & {
  gps_last_ping_at?: string | null;
  registration_expires_on?: string | null;
  insurance_expires_on?: string | null;
};

export type PrepTick = { item: string; checked: boolean; checked_at: string; checked_by_label: string | null };

export type PrepState = "done" | "missing";
export type PrepRow = { item: PrepItem; label: string; state: PrepState; value: string; manual: boolean; by?: string | null; at?: string | null };
export type PrepChecklist = { items: PrepRow[]; done: number; total: number; ready: boolean; since: string | null };

function hoursBetween(a: Date, b: Date) {
  return (b.getTime() - a.getTime()) / 3_600_000;
}

export function trackerOnline(v: PrepVehicle, now: Date): { ok: boolean; value: string } {
  if (!hasTracker(v)) return { ok: false, value: "No Tracker" };
  const status = String(v.gps_status ?? "").trim().toLowerCase();
  if (status === "fault" || status === "inactive") return { ok: false, value: status === "fault" ? "Fault" : "Inactive" };
  const ping = v.gps_last_ping_at ? new Date(v.gps_last_ping_at) : null;
  if (!ping || Number.isNaN(ping.getTime())) return { ok: false, value: "No Report" };
  if (hoursBetween(ping, now) > TRACKER_ONLINE_HOURS) return { ok: false, value: "Not Reporting" };
  return { ok: true, value: "Online" };
}

/** Latest tick per manual item made on or after `since` (YYYY-MM-DD, the day the last rental ended). */
export function currentTicks(ticks: readonly PrepTick[], since: string | null): Map<PrepManualItem, PrepTick> {
  const out = new Map<PrepManualItem, PrepTick>();
  const sorted = [...ticks].sort((a, b) => String(a.checked_at).localeCompare(String(b.checked_at)));
  for (const t of sorted) {
    if (!(PREP_MANUAL_ITEMS as readonly string[]).includes(t.item)) continue;
    if (since && String(t.checked_at).slice(0, 10) < since) continue;
    out.set(t.item as PrepManualItem, t);
  }
  for (const [k, t] of [...out]) if (!t.checked) out.delete(k);
  return out;
}

/**
 * Builds the checklist. `today` is the Eastern calendar date; `since` is the day the
 * last rental ended (null when the car has never been rented).
 */
export function buildPrepChecklist(v: PrepVehicle, ticks: readonly PrepTick[], opts: { today: string; now: Date; since: string | null }): PrepChecklist {
  const kt = keysTrackerCheck(v);
  const tr = trackerOnline(v, opts.now);
  const { registration: reg, insurance: ins } = registrationInsuranceChecks(v, opts.today);
  // Expiring soon is still current; only Expired or Not Verified is missing.
  const regOk = !!reg && reg.status !== "not_ready";
  const insOk = !!ins && ins.status !== "not_ready";
  const regValue = regOk && insOk ? "Current" : !regOk && !insOk ? "Both Need Attention" : !regOk ? `Registration ${reg?.value ?? "Not Verified"}` : `Fleet Insurance ${ins?.value ?? "Not Verified"}`;
  const tick = currentTicks(ticks, opts.since);
  const manual = (item: PrepManualItem): PrepRow => {
    const t = tick.get(item);
    return { item, label: PREP_ITEM_LABEL[item], state: t ? "done" : "missing", value: t ? "Done" : "Not Done", manual: true, by: t?.checked_by_label ?? null, at: t?.checked_at ?? null };
  };
  const items: PrepRow[] = [
    manual("cleaned"),
    manual("photos"),
    { item: "keys", label: PREP_ITEM_LABEL.keys, state: kt.keysOk ? "done" : "missing", value: kt.keysLabel, manual: false },
    { item: "tracker", label: PREP_ITEM_LABEL.tracker, state: tr.ok ? "done" : "missing", value: tr.value, manual: false },
    manual("tires_fluids"),
    { item: "reg_ins", label: PREP_ITEM_LABEL.reg_ins, state: regOk && insOk ? "done" : "missing", value: regValue, manual: false },
  ];
  const done = items.filter((i) => i.state === "done").length;
  return { items, done, total: items.length, ready: done === items.length, since: opts.since };
}

/** "4 of 6" for the Prep column and the card title. */
export function prepSummary(c: Pick<PrepChecklist, "done" | "total">): string {
  return `${c.done} of ${c.total}`;
}

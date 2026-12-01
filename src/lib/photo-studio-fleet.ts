// Fleet Photo Studio progress and who may be generated or published.
// Pure: the server loads rows, these rules decide.
import { EXTERIOR_SLOTS, planShots, type PhotoClass, type ShotSlot } from "@/lib/photo-studio";
import { isUnlabeledClass } from "@/lib/photo-class-label";
import { isPublicHiddenVehicleStatus } from "@/lib/fleet-summary";

export type FleetShot = {
  slot: string | null;
  status: string | null;
  published: boolean;
  check: unknown;
};

/** Shown on a shot Run All Cars will not retry, and as the car state when every remaining gap is one of these. */
export const FAILED_CHECK_ATTENTION = "Failed Check, Regenerate To Retry";

/** A rejected_check spend row. failedAt is the spend created_at. */
export type StudioFailure = { slot: string | null; failedAt: string };

export type FleetCarInput = {
  id: string;
  unitNumber: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  plate?: string | null;
  vin?: string | null;
  status: string | null;
  archivedAt: string | null;
  originals: { id?: string; photoClass: string | null; createdAt?: string | null }[];
  shots: FleetShot[];
  /** Identity-check failures. Absent means none have been recorded. */
  failedChecks?: StudioFailure[];
};

export type FleetRow = {
  vehicleId: string;
  label: string;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  plate?: string | null;
  vin?: string | null;
  labeled: number;
  unknown: number;
  generated: number;
  approved: number;
  published: number;
  ready: boolean;
  needsWork: boolean;
  state: "Published" | "Ready" | "Continues Tomorrow" | "Needs Shots" | "No Photos" | typeof FAILED_CHECK_ATTENTION;
};

/** For Sale, Archived, Retired, and Sold stay out of the run. */
export function isStudioFleetCar(car: { status?: string | null; archivedAt?: string | null }): boolean {
  if (car.archivedAt) return false;
  return !isPublicHiddenVehicleStatus(car.status);
}

/** A saved shot passed the re-read. Rejected shots never get here. */
export function shotPassedIdentity(check: unknown): boolean {
  if (!check || typeof check !== "object") return false;
  const read = (check as { read?: { ok?: boolean } }).read;
  return read?.ok === true;
}

const liveShots = (shots: FleetShot[]) => shots.filter((s) => s.status !== "rejected");

function timeMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}

/** Newest original file. A later upload is what allows a failed shot to be tried again. */
export function originalsChangedAt(originals: { createdAt?: string | null }[]): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const o of originals) {
    const ms = timeMs(o.createdAt);
    if (ms != null && ms >= bestMs) {
      bestMs = ms;
      best = o.createdAt ?? null;
    }
  }
  return best;
}

/**
 * A failed optional Dashboard stays out of the run until a newer original
 * arrives. Required slots are not held: the next run tries them again, and
 * that run allows one automatic retry inside the existing caps.
 */
export function shotHeldAfterFailedCheck(
  slot: string,
  failures: StudioFailure[],
  changedAt: string | null,
): boolean {
  let latest = Number.NEGATIVE_INFINITY;
  let found = false;
  for (const f of failures) {
    if (f.slot !== slot) continue;
    const ms = timeMs(f.failedAt);
    if (ms == null) continue;
    found = true;
    if (ms > latest) latest = ms;
  }
  if (!found) return false;
  const changed = timeMs(changedAt);
  if (changed == null) return true;
  return latest >= changed;
}

export type StudioGaps = { retry: ShotSlot[]; held: ShotSlot[] };

/**
 * Slots Run All Cars may still pay for, and slots that failed the check.
 * An inferred Dashboard (no dashboard original; the source is a front-seat
 * or other interior photo) is not a required gap, so its absence does not
 * keep the car in the run. Ready is still the four exterior shots. A failure
 * on that optional slot is still shown, and a newer original allows one more
 * try. A failed required slot is tried again on the next run.
 */
export function classifyStudioGaps(
  originals: { id?: string; photoClass: string | null; createdAt?: string | null }[],
  shots: FleetShot[],
  failures: StudioFailure[] = [],
): StudioGaps {
  const plans = planShots(originals.map((o, i) => ({
    id: o.id ?? String(i),
    photoClass: (o.photoClass ?? "unknown") as PhotoClass,
    createdAt: o.createdAt ?? undefined,
  })));
  const live = new Set(liveShots(shots).map((s) => s.slot).filter((s): s is string => !!s));
  const changed = originalsChangedAt(originals);
  const retry: ShotSlot[] = [];
  const held: ShotSlot[] = [];
  for (const p of plans) {
    if (live.has(p.slot)) continue;
    const optionalDash = p.slot === "interior_1" && p.inferred;
    const failedBefore = failures.some((f) => f.slot === p.slot && timeMs(f.failedAt) != null);
    if (optionalDash) {
      if (failedBefore && shotHeldAfterFailedCheck(p.slot, failures, changed)) {
        held.push(p.slot);
        continue;
      }
      if (!failedBefore) continue;
    }
    retry.push(p.slot);
  }
  return { retry, held };
}

/** Complete exterior set, and every live shot (interiors included) passed identity. */
export function carReadyToPublish(shots: FleetShot[]): boolean {
  const live = liveShots(shots);
  if (!live.every((s) => shotPassedIdentity(s.check))) return false;
  return EXTERIOR_SLOTS.every((slot) => live.some((s) => s.slot === slot));
}

export function fleetCarLabel(car: { unitNumber?: string | null; year?: number | null; make?: string | null; model?: string | null }): string {
  const name = [car.year, car.make, car.model].filter(Boolean).join(" ");
  return car.unitNumber ? `${car.unitNumber} · ${name}` : name || "Car";
}

export function fleetRow(car: FleetCarInput, dailyBlocked: boolean): FleetRow | null {
  if (!isStudioFleetCar(car)) return null;
  const live = liveShots(car.shots);
  const labeled = car.originals.filter((o) => !isUnlabeledClass(o.photoClass)).length;
  const unknown = car.originals.length - labeled;
  const generated = live.length;
  const approved = live.filter((s) => s.status === "approved").length;
  const published = live.filter((s) => s.published).length;
  const ready = carReadyToPublish(car.shots);
  const gaps = classifyStudioGaps(car.originals, car.shots, car.failedChecks ?? []);
  const needsShots = car.originals.length > 0 && (unknown > 0 || gaps.retry.length > 0);
  const allLivePublished = live.length > 0 && live.every((s) => s.published);
  let state: FleetRow["state"];
  if (car.originals.length === 0) state = "No Photos";
  else if (ready && allLivePublished) state = "Published";
  else if (ready) state = "Ready";
  else if (unknown === 0 && gaps.retry.length === 0 && gaps.held.length > 0) state = FAILED_CHECK_ATTENTION;
  else if (dailyBlocked && needsShots) state = "Continues Tomorrow";
  else state = "Needs Shots";
  return {
    vehicleId: car.id,
    label: fleetCarLabel(car),
    year: car.year ?? null,
    make: car.make ?? null,
    model: car.model ?? null,
    plate: car.plate ?? null,
    vin: car.vin ?? null,
    labeled, unknown, generated, approved, published, ready,
    needsWork: needsShots,
    state,
  };
}

export function fleetProgress(cars: FleetCarInput[], dailyBlocked: boolean): FleetRow[] {
  return cars.map((c) => fleetRow(c, dailyBlocked)).filter((r): r is FleetRow => !!r);
}

export type StudioLabelCounts = { labeled: number; lowConfidence: number; failed: number };

export type StudioRunHold = "continues_tomorrow" | "monthly_cap" | null;

/** What Run All Cars says when a pass ends. Failures lead, so a finished fleet is not a plain success. */
export function describeStudioRun(cars: number, labels: StudioLabelCounts, held: StudioRunHold = null): string {
  const parts: string[] = [];
  if (labels.failed > 0) {
    parts.push(`${labels.failed} ${labels.failed === 1 ? "photo" : "photos"} could not be labeled.`);
  }
  if (held === "continues_tomorrow") {
    parts.push("Continues Tomorrow. The daily limit was reached. Run this again tomorrow.");
  } else if (held === "monthly_cap") {
    parts.push("The monthly cap was reached.");
  } else if (cars > 0) {
    parts.push(`Photo Studio finished ${cars} ${cars === 1 ? "car" : "cars"}.`);
  } else if (labels.failed === 0) {
    parts.push("Every car in the fleet already has its shots.");
  }
  if (labels.labeled > 0) parts.push(`${labels.labeled} labeled.`);
  if (labels.lowConfidence > 0) parts.push(`${labels.lowConfidence} low confidence.`);
  return parts.join(" ");
}

export function studioRunToast(
  cars: number,
  labels: StudioLabelCounts,
  held: StudioRunHold = null,
): { level: "error" | "message" | "success"; text: string } {
  const text = describeStudioRun(cars, labels, held);
  if (labels.failed > 0) return { level: "error", text };
  if (held) return { level: "message", text };
  return { level: "success", text };
}

/** Next car the Run All Cars button should pick, skipping ones already tried this click. */
export function nextFleetCar<T extends { id: string; status?: string | null; archivedAt?: string | null; needsWork: boolean }>(cars: T[], skipIds: string[]): T | null {
  const skip = new Set(skipIds);
  return cars.find((c) => !skip.has(c.id) && isStudioFleetCar(c) && c.needsWork) ?? null;
}

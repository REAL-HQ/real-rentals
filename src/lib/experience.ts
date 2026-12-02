// Experience = which UI a signed-in person is looking at. It is a VIEW choice
// only: it never changes the auth token, roles, RLS or server checks. A
// Manager in "Admin" is still a Manager; an Owner in "Admin" or "Driver" is
// still an Owner on every request.
import type { StaffTier } from "@/lib/roles";

export type Experience = "owner" | "admin" | "driver" | "partner";

export const EXPERIENCE_LABELS: Record<Experience, string> = {
  owner: "Owner",
  admin: "Admin",
  driver: "Driver",
  partner: "Vehicle Owner",
};

/** Previews open their portal; staff views stay in /admin. */
export function experienceHref(e: Experience): string {
  if (e === "driver") return "/portal?preview=1";
  if (e === "partner") return "/partner?preview=1";
  return "/admin";
}

/** Experiences that are a portal preview, not a staff view. */
export function isPortalPreview(e: Experience | null | undefined): boolean {
  return e === "driver" || e === "partner";
}

/** Which experiences this account may open (driver and partner previews for Owner/Manager only). */
export function availableExperiences(tier: StaffTier | null, isDriver: boolean): Experience[] {
  if (tier === "owner") return ["owner", "admin", "driver", "partner"];
  if (tier === "manager") return ["admin", "driver", "partner"];
  if (tier === "coordinator") return ["admin"];
  return isDriver ? ["driver"] : [];
}

export function defaultExperience(tier: StaffTier | null, isDriver: boolean): Experience | null {
  return availableExperiences(tier, isDriver)[0] ?? null;
}

const KEY = "rr-experience";
export function readStoredExperience(): Experience | null {
  if (typeof window === "undefined") return null;
  const v = window.localStorage.getItem(KEY);
  return v === "owner" || v === "admin" || v === "driver" || v === "partner" ? v : null;
}
export function storeExperience(e: Experience) {
  if (typeof window !== "undefined") window.localStorage.setItem(KEY, e);
}

/** Stored choice if still allowed, else the authorized default. */
export function resolveExperience(tier: StaffTier | null, isDriver: boolean): Experience | null {
  const allowed = availableExperiences(tier, isDriver);
  const s = readStoredExperience();
  return s && allowed.includes(s) ? s : allowed[0] ?? null;
}

/**
 * Tier used only to decide which navigation to DRAW. Owner in Admin view sees
 * the Manager-level layout. Never passed to servers; never broadens.
 */
export function navTierFor(tier: StaffTier | null, exp: Experience | null): StaffTier | null {
  if (tier === "owner" && exp === "admin") return "manager";
  return tier;
}

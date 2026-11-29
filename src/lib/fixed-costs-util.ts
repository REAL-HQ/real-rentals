import { CAR_OVERRIDES_SETTING, type CarOverride } from "./fixed-costs";

export const FETCH_LIMIT = 2000;

/** PostgREST / Postgres "relation does not exist" (migration not applied yet). */
export function isMissingTable(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /fixed_cost_items/.test(String(error.message ?? "")) && /(does not exist|could not find)/i.test(String(error.message ?? ""));
}

export function easternToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Read the stored per-car overrides, dropping anything that is not a non-negative number. */
export function cleanOverrides(value: unknown): Record<string, CarOverride> {
  const out: Record<string, CarOverride> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as { reserve?: unknown; goal?: unknown };
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100000 ? Math.round(x * 100) / 100 : null);
    const reserve = num(r.reserve);
    const goal = num(r.goal);
    if (reserve != null || goal != null) out[id] = { reserve, goal };
  }
  return out;
}


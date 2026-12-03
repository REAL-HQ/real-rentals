/**
 * Shared caps for Missing Items bulk email (follow-up, one-time backfill,
 * and auto-close). These jobs share one 40-email UTC-day budget so payment,
 * e-sign, sign-in, receipt and alert mail always have headroom on the Free
 * plan's 100/day Resend quota. Transactional senders never read this module
 * to block a send.
 */
import {
  MISSING_ITEMS_AUTOCLOSE_WORKFLOW,
  MISSING_ITEMS_BACKFILL_WORKFLOW,
  MISSING_ITEMS_EMAIL_WORKFLOW,
} from "@/lib/missing-items";

export const BULK_MISSING_ITEMS_WORKFLOWS = [
  MISSING_ITEMS_EMAIL_WORKFLOW,
  MISSING_ITEMS_BACKFILL_WORKFLOW,
  MISSING_ITEMS_AUTOCLOSE_WORKFLOW,
] as const;

export type BulkMissingItemsWorkflow = (typeof BULK_MISSING_ITEMS_WORKFLOWS)[number];

/** Combined cap for all three Missing Items email workflows in one UTC day. */
export const BULK_MISSING_ITEMS_DAILY_CAP = 40;

/** FLEET send-once backfill: one run may not ask for more than this. */
export const FLEET_BACKFILL_MAX_LIMIT = 50;

const COUNTED_STATES = new Set(["accepted", "delivered", "bounced"]);

export function isBulkMissingItemsWorkflow(workflow: string | undefined | null): boolean {
  return Boolean(workflow && (BULK_MISSING_ITEMS_WORKFLOWS as readonly string[]).includes(workflow));
}

/** Inclusive start, exclusive end of the UTC calendar day containing `at`. */
export function utcDayRange(at: Date): { start: string; end: string } {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  return { start: start.toISOString(), end: new Date(start.getTime() + 86_400_000).toISOString() };
}

/** Resend daily quota: HTTP 429, or a daily_quota_exceeded error body. */
export function isResendDailyQuotaError(status: number, body: string): boolean {
  if (status === 429) return true;
  return /daily_quota_exceeded/i.test(String(body ?? ""));
}

/** True when an email_deliveries.provider_reason is a daily-quota failure. */
export function isDailyQuotaProviderReason(reason: string | null | undefined): boolean {
  const s = String(reason ?? "");
  if (/daily_quota_exceeded/i.test(s)) return true;
  if (/\(429\)/.test(s) || /\bstatus\s*429\b/i.test(s)) return true;
  return false;
}

export function remainingBulkEmailSlots(sentToday: number, cap = BULK_MISSING_ITEMS_DAILY_CAP): number {
  if (!Number.isFinite(sentToday) || sentToday < 0) return cap;
  return Math.max(0, cap - Math.floor(sentToday));
}

function deliveryCountsAgainstQuota(row: { state?: string | null; created_at?: string | null }, start: string, end: string): boolean {
  const at = String(row.created_at ?? "");
  if (at < start || at >= end) return false;
  return COUNTED_STATES.has(String(row.state ?? ""));
}

/**
 * How many Missing Items emails Resend already accepted today (UTC).
 * Counted states match a used quota slot: accepted, delivered, or bounced.
 * Failed and sending rows do not count. Fails open to 0 if the table cannot be read.
 */
export async function countBulkMissingItemsSentToday(admin: any, now: Date = new Date()): Promise<number> {
  const { start, end } = utcDayRange(now);
  try {
    const { data, error } = await admin
      .from("email_deliveries")
      .select("id,state,workflow,created_at")
      .in("workflow", [...BULK_MISSING_ITEMS_WORKFLOWS])
      .in("state", [...COUNTED_STATES])
      .gte("created_at", start)
      .lt("created_at", end);
    if (error) throw new Error(error.message);
    return (data ?? []).filter((r: any) => deliveryCountsAgainstQuota(r, start, end)).length;
  } catch (err) {
    console.error("[bulk-email-cap] could not count today's Missing Items emails", err);
    return 0;
  }
}

/**
 * True when any Resend send today already hit the daily quota (429 or
 * daily_quota_exceeded). Bulk jobs stop for the rest of the UTC day.
 * Transactional mail does not call this. Fails open to false if unreadable.
 */
export async function bulkEmailQuotaStoppedToday(admin: any, now: Date = new Date()): Promise<boolean> {
  const { start, end } = utcDayRange(now);
  try {
    const { data, error } = await admin
      .from("email_deliveries")
      .select("id,state,provider_reason,created_at")
      .eq("state", "failed")
      .gte("created_at", start)
      .lt("created_at", end);
    if (error) throw new Error(error.message);
    return (data ?? []).some((r: any) => {
      const at = String(r.created_at ?? "");
      return at >= start && at < end && isDailyQuotaProviderReason(r.provider_reason);
    });
  } catch (err) {
    console.error("[bulk-email-cap] could not read daily-quota failures", err);
    return false;
  }
}

/** Per-run cap, already limited by today's remaining budget. 0 means send none. */
export function bulkEmailRunLimit(args: {
  perRun: number;
  remaining: number;
}): number {
  const perRun = Math.max(0, Math.floor(args.perRun));
  return Math.max(0, Math.min(perRun, args.remaining));
}

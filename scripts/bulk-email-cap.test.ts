import { describe, expect, test } from "bun:test";
import {
  BULK_MISSING_ITEMS_DAILY_CAP,
  BULK_MISSING_ITEMS_WORKFLOWS,
  FLEET_BACKFILL_MAX_LIMIT,
  bulkEmailRunLimit,
  isBulkMissingItemsWorkflow,
  isDailyQuotaProviderReason,
  isResendDailyQuotaError,
  remainingBulkEmailSlots,
  utcDayRange,
} from "@/lib/bulk-email-cap";

describe("bulk Missing Items email cap helpers", () => {
  test("constants: 40 per UTC day, FLEET backfill at most 50 per run", () => {
    expect(BULK_MISSING_ITEMS_DAILY_CAP).toBe(40);
    expect(FLEET_BACKFILL_MAX_LIMIT).toBe(50);
    expect(BULK_MISSING_ITEMS_WORKFLOWS).toEqual([
      "application_missing_items",
      "application_missing_items_once",
      "application_missing_items_closed",
    ]);
    expect(isBulkMissingItemsWorkflow("payment_receipt")).toBe(false);
    expect(isBulkMissingItemsWorkflow("esign_signing_request")).toBe(false);
    expect(isBulkMissingItemsWorkflow("portal_signin")).toBe(false);
    expect(isBulkMissingItemsWorkflow("lead_alert")).toBe(false);
    expect(isBulkMissingItemsWorkflow("application_missing_items")).toBe(true);
  });

  test("UTC day is midnight-to-midnight UTC, not ET", () => {
    const { start, end } = utcDayRange(new Date("2026-11-16T15:50:35.000Z"));
    expect(start).toBe("2026-11-16T00:00:00.000Z");
    expect(end).toBe("2026-11-17T00:00:00.000Z");
    const lateEt = utcDayRange(new Date("2026-11-17T03:00:00.000Z")); // 10 PM ET Nov 16
    expect(lateEt.start).toBe("2026-11-17T00:00:00.000Z");
  });

  test("remaining slots never go negative; a full day leaves 0", () => {
    expect(remainingBulkEmailSlots(0)).toBe(40);
    expect(remainingBulkEmailSlots(39)).toBe(1);
    expect(remainingBulkEmailSlots(40)).toBe(0);
    expect(remainingBulkEmailSlots(166)).toBe(0);
  });

  test("per-run cap is the remaining budget, on top of the 25-per-run cap", () => {
    expect(bulkEmailRunLimit({ perRun: 25, remaining: 40 })).toBe(25);
    expect(bulkEmailRunLimit({ perRun: 25, remaining: 10 })).toBe(10);
    expect(bulkEmailRunLimit({ perRun: 50, remaining: 0 })).toBe(0);
  });

  test("429 or daily_quota_exceeded is a quota error; other 4xx is not", () => {
    expect(isResendDailyQuotaError(429, '{"name":"daily_quota_exceeded"}')).toBe(true);
    expect(isResendDailyQuotaError(429, "rate_limit")).toBe(true);
    expect(isResendDailyQuotaError(403, '{"name":"daily_quota_exceeded"}')).toBe(true);
    expect(isResendDailyQuotaError(400, '{"message":"invalid"}')).toBe(false);
    expect(isResendDailyQuotaError(500, "server error")).toBe(false);
    expect(isDailyQuotaProviderReason("daily_quota_exceeded: Resend rejected the send (429): {}")).toBe(true);
    expect(isDailyQuotaProviderReason("Resend rejected the send (429): rate limited")).toBe(true);
    expect(isDailyQuotaProviderReason("Resend rejected the send (400): invalid")).toBe(false);
    expect(isDailyQuotaProviderReason("Not Sent: request ended before send")).toBe(false);
  });
});

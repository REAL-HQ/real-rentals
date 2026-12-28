/**
 * Browser cache for the Owner P&L view read (Earnings > Overview cards and chart).
 *
 * Coming back to Earnings Overview within 60 seconds shows the last read for the same
 * period, filters and Eastern Time day straight away instead of skeletons, then re-reads
 * in the background, the same 60 seconds useEarningsOutlook keeps its read fresh.
 *
 * An entry is only reused under the money refresh tick it was read on, so a payment
 * recorded, edited or refunded (or a focus refresh) never shows an older read. An expense
 * added or edited clears every entry. Only ready responses are kept.
 */
import type { OwnerPnlViewResponse } from "./owner-pnl.server";

export const OWNER_PNL_VIEW_STALE_MS = 60_000;
const MAX_ENTRIES = 24;

type Entry = { at: number; tick: number; value: OwnerPnlViewResponse };

const entries = new Map<string, Entry>();

export function rememberOwnerPnlView(key: string, tick: number, value: OwnerPnlViewResponse, now = Date.now()): void {
  if (value.status !== "ready") return;
  entries.delete(key);
  entries.set(key, { at: now, tick, value });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/** The cached read for this key, if it was read on the same money refresh tick. fresh is false after 60 seconds. */
export function cachedOwnerPnlView(key: string, tick: number, now = Date.now()): { value: OwnerPnlViewResponse; fresh: boolean } | null {
  const entry = entries.get(key);
  if (!entry || entry.tick !== tick) return null;
  return { value: entry.value, fresh: now - entry.at < OWNER_PNL_VIEW_STALE_MS };
}

export function clearOwnerPnlViewCache(): void {
  entries.clear();
}

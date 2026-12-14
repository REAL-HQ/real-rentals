/**
 * One refresh for both halves of the Earnings page (Dolmar t1113u, Dec 14 2026).
 *
 * Revenue, Expenses and Actual Net come from the Owner P&L read (Stripe charges,
 * fees, expenses). Upcoming and Overdue come from the rental ledger outlook. The
 * outlook used to refetch on its own (react-query, on tab focus once 60 seconds
 * stale, and on the shared ledger refresh) while the P&L read only ran when the
 * page opened, so a tab left open showed today's Upcoming next to this morning's
 * Revenue: Jayson's $350 left Upcoming at 12:31 PM and Projected Net looked $350
 * low until a reload.
 *
 * Now both halves refresh on the same tick, and the page shows them together:
 *   - the shared money refresh (ledger-refresh.ts: a payment recorded, edited or
 *     refunded here or in another tab), and
 *   - the tab coming back into view or focus, at most once a minute
 *     (FOCUS_REFRESH_MS), the same 60 seconds the outlook used.
 * No timer polls Stripe: an open tab nobody is looking at makes no reads.
 * While either half is refreshing the page keeps showing the last pair that
 * arrived together (pairToShow), then switches both at once.
 */
import { useEffect, useRef, useState } from "react";
import { useLedgerVersion } from "@/lib/ledger-refresh";

export const FOCUS_REFRESH_MS = 60_000;

/** A focus or visibility event refreshes only when the last refresh is at least FOCUS_REFRESH_MS old. */
export function focusShouldRefresh(lastAt: number, now: number, minMs = FOCUS_REFRESH_MS): boolean {
  return now - lastAt >= minMs;
}

// One clock for the whole page, so the cards and the chart refresh on the same focus.
let focusTick = 0;
let lastAt = Date.now();
const listeners = new Set<(tick: number) => void>();
let detach: (() => void) | null = null;

/** Mark a refresh as just made (also called when a ledger refresh lands, so focus right after does not read again). */
export function noteMoneyRefresh(now = Date.now()): void {
  lastAt = now;
}

function onFocus(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const now = Date.now();
  if (!focusShouldRefresh(lastAt, now)) return;
  lastAt = now;
  focusTick += 1;
  for (const l of listeners) l(focusTick);
}

function attach(): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onFocus);
  return () => {
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onFocus);
  };
}

/**
 * A number that changes whenever the Earnings page should re-read both halves:
 * a shared money refresh, or the tab regaining focus a minute or more after the last read.
 */
export function useMoneyRefreshTick(): number {
  const ledgerVersion = useLedgerVersion();
  const [tick, setTick] = useState(focusTick);
  useEffect(() => {
    listeners.add(setTick);
    if (!detach) detach = attach();
    return () => {
      listeners.delete(setTick);
      if (!listeners.size && detach) { detach(); detach = null; }
    };
  }, []);
  useEffect(() => { if (ledgerVersion) noteMoneyRefresh(); }, [ledgerVersion]);
  return tick + ledgerVersion;
}

export type ReadPair<A, B> = { key: string; pnl: A; outlook: B };

/**
 * What the page shows: the newest pair, except while a refresh is running, when the last
 * pair shown stays up so old and new numbers are never mixed. A new period or filter (a
 * different key) or a half that has not loaded yet always shows straight away, as before.
 */
export function pairToShow<A, B>(shown: ReadPair<A, B> | null, next: ReadPair<A, B>, refreshing: boolean): ReadPair<A, B> {
  if (!refreshing || !shown || shown.key !== next.key) return next;
  if (next.pnl == null || next.outlook == null || shown.pnl == null || shown.outlook == null) return next;
  return shown;
}

/** pairToShow as a hook: remembers the last pair it showed, and returns the same object while nothing changed. */
export function useShownPair<A, B>(next: ReadPair<A, B>, refreshing: boolean): ReadPair<A, B> {
  const shown = useRef<ReadPair<A, B> | null>(null);
  const out = pairToShow(shown.current, next, refreshing);
  const prev = shown.current;
  if (!prev || out.key !== prev.key || out.pnl !== prev.pnl || out.outlook !== prev.outlook) shown.current = out;
  return shown.current!;
}

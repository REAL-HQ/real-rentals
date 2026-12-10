/**
 * One Owner P&L read at a time per lane in this browser tab. A retry or a
 * filter change waits until the read already in flight in its lane settles
 * instead of starting a second full read beside it. The queue is taken
 * synchronously, before the task's first await.
 *
 * The page's cards and ledger share the "page" lane. The Earnings chart reads
 * its whole year on its own "chart" lane, so the cards no longer queue behind
 * the chart read (they used to start only after it finished, which doubled the
 * wait). The server shares the Stripe reads between the two (stripe-window-cache.ts).
 */

export type OwnerPnlLane = "page" | "chart";

const pending: Record<OwnerPnlLane, number> = { page: 0, chart: 0 };
const tails: Record<OwnerPnlLane, Promise<void>> = { page: Promise.resolve(), chart: Promise.resolve() };

export function ownerPnlReadInFlight(lane?: OwnerPnlLane): boolean {
  return lane ? pending[lane] > 0 : pending.page + pending.chart > 0;
}

export function withOwnerPnlFlight<T>(task: () => Promise<T>, lane: OwnerPnlLane = "page"): Promise<T> {
  pending[lane] += 1;
  const run = tails[lane].then(task);
  tails[lane] = run.then(
    () => { pending[lane] -= 1; },
    () => { pending[lane] -= 1; },
  );
  return run;
}

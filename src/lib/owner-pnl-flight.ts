/**
 * One Owner P&L read at a time in this browser tab. The Revenue cards and the
 * ledger share one server call, and a retry or a filter change waits until
 * the read already in flight settles instead of starting a second full
 * Stripe and table walk beside it. The queue is taken synchronously, before
 * the task's first await.
 */

let pending = 0;
let tail: Promise<void> = Promise.resolve();

export function ownerPnlReadInFlight(): boolean {
  return pending > 0;
}

export function withOwnerPnlFlight<T>(task: () => Promise<T>): Promise<T> {
  pending += 1;
  const run = tail.then(task);
  tail = run.then(
    () => { pending -= 1; },
    () => { pending -= 1; },
  );
  return run;
}

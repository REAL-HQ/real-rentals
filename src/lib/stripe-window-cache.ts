/**
 * Share one Stripe list read between Owner P&L calls whose created windows nest.
 *
 * The Earnings page makes two Owner P&L reads at once: the chart's whole year and
 * the cards' month. The month's window sits inside the year's, so listing it again
 * from Stripe is wasted work (charges and balance transactions are listed 100 per
 * page, one page after another). A read whose window is covered by a fresh or
 * still-running successful read waits for it and keeps the rows created inside its
 * own window, in the same order Stripe lists them, which is exactly what Stripe
 * would have returned for that window.
 *
 * Same freshness as the 60 second Stripe reader cache (STRIPE_READER_TTL_MS). A
 * covering read that failed is never reused: the caller then does its own read.
 */
import { STRIPE_READER_TTL_MS } from "./stripe-reader";

export type StripeWindow = { gte: number; lt: number };

type Entry<R> = { window: StripeWindow; at: number; result: Promise<R | null> };

export type WindowCache<R> = {
  read: (window: StripeWindow, load: (window: StripeWindow) => Promise<R>) => Promise<R>;
  clear: () => void;
};

/**
 * `rowsOf` returns the rows of an ok result, or null for a failed one. `narrow` rebuilds an ok
 * result around a subset of its rows. `createdOf` is the Stripe `created` second of a row.
 */
export function createWindowCache<Row, R>(options: {
  rowsOf: (result: R) => Row[] | null;
  narrow: (result: R, rows: Row[]) => R;
  createdOf: (row: Row) => number;
  ttlMs?: number;
  now?: () => number;
  maxEntries?: number;
}): WindowCache<R> {
  const ttl = options.ttlMs ?? STRIPE_READER_TTL_MS;
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 8;
  let entries: Entry<R>[] = [];

  const covers = (outer: StripeWindow, inner: StripeWindow) => outer.gte <= inner.gte && outer.lt >= inner.lt;

  return {
    clear() {
      entries = [];
    },
    async read(window, load) {
      const t = now();
      entries = entries.filter((entry) => t - entry.at < ttl);
      const hit = entries.find((entry) => covers(entry.window, window));
      if (hit) {
        const shared = await hit.result;
        const rows = shared ? options.rowsOf(shared) : null;
        if (shared && rows) {
          if (hit.window.gte === window.gte && hit.window.lt === window.lt) return shared;
          return options.narrow(shared, rows.filter((row) => {
            const created = options.createdOf(row);
            return created >= window.gte && created < window.lt;
          }));
        }
        // The covering read failed or was incomplete: forget it and read this window directly.
        entries = entries.filter((entry) => entry !== hit);
      }
      // This caller gets its own real result (or error). Callers that wait on it only ever get an ok result.
      const direct = Promise.resolve().then(() => load(window));
      const entry: Entry<R> = {
        window,
        at: now(),
        result: direct.then((result) => (options.rowsOf(result) ? result : null), () => null),
      };
      entries = [...entries, entry].slice(-maxEntries);
      try {
        return await direct;
      } finally {
        // A failed read is not kept for the next caller.
        void entry.result.then((ok) => { if (!ok) entries = entries.filter((e) => e !== entry); });
      }
    },
  };
}

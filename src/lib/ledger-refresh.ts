// One refresh for every money view. Bookings, Payments, Overview, the driver
// profile and the renter pages all read the shared ledger (rental-ledger.ts);
// a payment recorded, waived, refunded or edited on one page invalidates the
// common react-query key so the others reload instead of showing stale balances.
//
//   invalidateLedger(queryClient)   after any change to payments or rent
//   useLedgerVersion()              a number that changes when the ledger was invalidated
//   useInvalidateLedger()           the same as a hook, for components
//
// Pages that load through react-query put LEDGER_QUERY_KEY first in their key.
// Pages that still load in an effect add useLedgerVersion() to its dependencies.
// Other tabs of the same browser hear the change through a BroadcastChannel.
import { useCallback, useContext, useEffect, useState } from "react";
import { QueryClientContext, QueryObserver, type QueryClient } from "@tanstack/react-query";

export const LEDGER_QUERY_KEY = ["rental-ledger"] as const;
export const LEDGER_SNAPSHOT_KEY = [...LEDGER_QUERY_KEY, "snapshot"] as const;
const VERSION_KEY = [...LEDGER_QUERY_KEY, "version"] as const;
const CHANNEL = "rr-rental-ledger";
const EVENT = "rr:rental-ledger-changed";

function channel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
}

/** Mark every ledger read stale. Safe without a client (tests, previews): it then only signals this window. */
export function invalidateLedger(client?: QueryClient | null, opts?: { broadcast?: boolean }): void {
  if (client) void client.invalidateQueries({ queryKey: LEDGER_QUERY_KEY });
  else if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT));
  if (opts?.broadcast === false) return;
  const ch = channel();
  if (ch) {
    ch.postMessage({ at: Date.now() });
    ch.close();
  }
}

export function useInvalidateLedger(): () => void {
  const client = useContext(QueryClientContext) ?? null;
  return useCallback(() => invalidateLedger(client), [client]);
}

/** Changes each time the ledger is invalidated (here or in another tab). Starts at 0. */
export function useLedgerVersion(): number {
  const client = useContext(QueryClientContext) ?? null;
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const bump = () => setVersion((v) => v + 1);
    // A signal from code without a client (a dialog calling invalidateLedger()) also
    // marks the react-query ledger reads stale, so the snapshot reloads with the page.
    const onEvent = () => {
      if (client) void client.invalidateQueries({ queryKey: LEDGER_QUERY_KEY, predicate: (q) => q.queryKey[1] !== "version" });
      bump();
    };
    window.addEventListener(EVENT, onEvent);
    const ch = channel();
    if (ch) ch.onmessage = () => invalidateLedger(client, { broadcast: false });
    let unsubscribe = () => {};
    if (client) {
      const observer = new QueryObserver(client, {
        queryKey: VERSION_KEY,
        queryFn: async () => Date.now(),
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        refetchOnMount: false,
      });
      let first: number | null = null;
      unsubscribe = observer.subscribe((result) => {
        if (result.data === undefined) return;
        if (first === null) {
          first = result.dataUpdatedAt;
          return;
        }
        if (result.dataUpdatedAt !== first) {
          first = result.dataUpdatedAt;
          bump();
        }
      });
    }
    return () => {
      window.removeEventListener(EVENT, onEvent);
      ch?.close();
      unsubscribe();
    };
  }, [client]);
  return version;
}

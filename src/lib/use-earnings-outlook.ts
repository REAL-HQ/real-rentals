// Upcoming and Overdue for the Earnings hub through react-query, under the
// shared ledger key so a payment change anywhere reloads it (ledger-refresh.ts).
// Renders without a QueryClient (previews and tests) and then returns nothing.
//
// It no longer refetches on tab focus by itself: the page passes refreshTick
// (money-refresh.ts), the same tick that re-reads Revenue and Expenses, so both
// halves of the page refresh together (Dolmar t1113u, Dec 14 2026).
import { useContext, useEffect, useRef, useState } from "react";
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LEDGER_QUERY_KEY } from "@/lib/ledger-refresh";
import { getEarningsOutlook } from "@/lib/earnings-outlook.functions";
import type { EarningsOutlook } from "@/lib/earnings-outlook";

/** refreshing: a re-read is running while the last data is still shown. */
export type EarningsOutlookState = { data: EarningsOutlook | null; loading: boolean; failed: boolean; refreshing: boolean };

export function useEarningsOutlook(enabled: boolean, day: string, refreshTick = 0): EarningsOutlookState {
  const client = useContext(QueryClientContext) ?? null;
  const load = useServerFn(getEarningsOutlook);
  const [state, setState] = useState<EarningsOutlookState>({ data: null, loading: enabled, failed: false, refreshing: false });
  const observerRef = useRef<QueryObserver<EarningsOutlook> | null>(null);
  useEffect(() => {
    if (!enabled || !client) {
      observerRef.current = null;
      setState({ data: null, loading: false, failed: false, refreshing: false });
      return;
    }
    const observer = new QueryObserver<EarningsOutlook>(client, {
      queryKey: [...LEDGER_QUERY_KEY, "earnings-outlook", day],
      queryFn: () => load({ data: {} }) as Promise<EarningsOutlook>,
      staleTime: 60_000,
      // Focus is handled by refreshTick, together with the P&L read.
      refetchOnWindowFocus: false,
      retry: 1,
    });
    observerRef.current = observer;
    const apply = (r: ReturnType<typeof observer.getCurrentResult>) => setState({ data: r.data ?? null, loading: r.isPending, failed: r.isError && !r.data, refreshing: r.isFetching && !!r.data });
    apply(observer.getCurrentResult());
    const unsubscribe = observer.subscribe(apply);
    return () => {
      unsubscribe();
      if (observerRef.current === observer) observerRef.current = null;
    };
  }, [client, enabled, load, day]);
  // A new tick re-reads (joining a read already running, such as the one a ledger refresh started).
  const firstTick = useRef(refreshTick);
  useEffect(() => {
    if (refreshTick === firstTick.current) return;
    void observerRef.current?.refetch({ cancelRefetch: false });
  }, [refreshTick]);
  return state;
}

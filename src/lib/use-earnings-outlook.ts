// Upcoming and Overdue for the Earnings hub through react-query, under the
// shared ledger key so a payment change anywhere reloads it (ledger-refresh.ts).
// Renders without a QueryClient (previews and tests) and then returns nothing.
import { useContext, useEffect, useState } from "react";
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LEDGER_QUERY_KEY } from "@/lib/ledger-refresh";
import { getEarningsOutlook } from "@/lib/earnings-outlook.functions";
import type { EarningsOutlook } from "@/lib/earnings-outlook";

export type EarningsOutlookState = { data: EarningsOutlook | null; loading: boolean; failed: boolean };

export function useEarningsOutlook(enabled: boolean, day: string): EarningsOutlookState {
  const client = useContext(QueryClientContext) ?? null;
  const load = useServerFn(getEarningsOutlook);
  const [state, setState] = useState<EarningsOutlookState>({ data: null, loading: enabled, failed: false });
  useEffect(() => {
    if (!enabled || !client) {
      setState({ data: null, loading: false, failed: false });
      return;
    }
    const observer = new QueryObserver<EarningsOutlook>(client, {
      queryKey: [...LEDGER_QUERY_KEY, "earnings-outlook", day],
      queryFn: () => load({ data: {} }) as Promise<EarningsOutlook>,
      staleTime: 60_000,
      retry: 1,
    });
    const apply = (r: ReturnType<typeof observer.getCurrentResult>) => setState({ data: r.data ?? null, loading: r.isPending, failed: r.isError && !r.data });
    apply(observer.getCurrentResult());
    return observer.subscribe(apply);
  }, [client, enabled, load, day]);
  return state;
}

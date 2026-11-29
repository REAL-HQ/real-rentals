// The fleet ledger snapshot through react-query (LEDGER_SNAPSHOT_KEY), shared by
// Payments and Overview: one cache entry, one refresh. invalidateLedger() reloads
// it on every page. Renders without a QueryClient (previews and tests) and then
// simply returns no snapshot.
import { useContext, useEffect, useState } from "react";
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LEDGER_SNAPSHOT_KEY } from "@/lib/ledger-refresh";
import { getLedgerSnapshot } from "@/lib/rental-ledger.functions";
import type { LedgerSnapshot } from "@/lib/rental-ledger";

export type LedgerSnapshotState = { data: LedgerSnapshot | null; loading: boolean; failed: boolean; updatedAt: number };

export function useLedgerSnapshot(enabled: boolean): LedgerSnapshotState {
  const client = useContext(QueryClientContext) ?? null;
  const load = useServerFn(getLedgerSnapshot);
  const [state, setState] = useState<LedgerSnapshotState>({ data: null, loading: enabled, failed: false, updatedAt: 0 });
  useEffect(() => {
    if (!enabled || !client) {
      setState({ data: null, loading: false, failed: false, updatedAt: 0 });
      return;
    }
    const observer = new QueryObserver<LedgerSnapshot>(client, {
      queryKey: LEDGER_SNAPSHOT_KEY,
      queryFn: () => load({ data: {} }) as Promise<LedgerSnapshot>,
      staleTime: 30_000,
      retry: 2,
    });
    const apply = (r: ReturnType<typeof observer.getCurrentResult>) =>
      setState({ data: r.data ?? null, loading: r.isPending, failed: r.isError && !r.data, updatedAt: r.dataUpdatedAt });
    apply(observer.getCurrentResult());
    return observer.subscribe(apply);
  }, [client, enabled, load]);
  return state;
}

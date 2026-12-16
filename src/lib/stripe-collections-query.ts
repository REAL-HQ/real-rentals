import { collectionsRequestRange, type CollectionsReport } from "@/lib/stripe-collections";

export const STRIPE_COLLECTIONS_TIMEOUT_MS = 45_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Stripe check timed out")), ms); });
  return Promise.race([work, late]).finally(() => { if (timer !== undefined) clearTimeout(timer); });
}

/** One query definition for every Collections reader, so identical periods share one cache entry and one request. */
export function stripeCollectionsQuery(
  load: (args: { data: { environment: "live" | "sandbox"; from: string; to: string } }) => Promise<{ report: CollectionsReport } | { error: string }>,
  environment: "live" | "sandbox",
  from: string,
  to: string,
  enabled: boolean,
  /** A read that has not answered by then is an error ("could not be verified"), never an endless "still being verified". */
  timeoutMs = STRIPE_COLLECTIONS_TIMEOUT_MS,
) {
  const request = collectionsRequestRange(from, to);
  return {
    queryKey: ["stripe-collections", environment, from, to] as const,
    enabled: enabled && request !== null,
    queryFn: async (): Promise<CollectionsReport> => {
      if (!request) throw new Error("Invalid reporting range");
      const result = await withTimeout(load({ data: { environment, ...request } }), timeoutMs);
      if ("error" in result) throw new Error(result.error);
      return result.report;
    },
    retry: false as const, refetchOnWindowFocus: false, staleTime: 60000,
  };
}

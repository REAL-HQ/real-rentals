/**
 * Loading helpers for the Fixed Costs panel (Dolmar t906u). A publish can
 * drop one request mid flight and the browser reports "Failed to fetch".
 * Network errors retry once after a short wait; anything else (a real server
 * error, Unauthorized) fails at once so the panel can show Could Not Load
 * with a Retry button instead of the raw error.
 */

export const FIXED_COSTS_RETRY_DELAY_MS = 1500;

export const FIXED_COSTS_LOAD_ERROR = "Could Not Load";

const NETWORK_PATTERNS = [
  /failed to fetch/i,
  /networkerror/i,
  /network request failed/i,
  /load failed/i,
  /network connection was lost/i,
  /fetch failed/i,
  /err_network/i,
  /connection (reset|refused|closed)/i,
];

/** True for browser network failures (deploy blips, dropped connections), not server errors. */
export function isNetworkError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (!message) return false;
  return NETWORK_PATTERNS.some((p) => p.test(message));
}

/** Runs `fn`; on a network error waits `delayMs` and tries once more. */
export async function loadWithRetry<T>(
  fn: () => Promise<T>,
  opts: { delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const delayMs = opts.delayMs ?? FIXED_COSTS_RETRY_DELAY_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  try {
    return await fn();
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    await sleep(delayMs);
    return fn();
  }
}

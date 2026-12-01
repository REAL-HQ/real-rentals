// One rule for every period-filtered read (Dolmar t911u, Dec 1 2026): a result
// is shown only under the exact params it was read for. Before this, picking
// Last Month kept December's cards on screen under a "Last Month" label until
// the new read came back, and for good when it failed: the label read the URL
// while the cards kept the last response. Client-safe and pure.

/** A read result tagged with the params it was read for. */
export type KeyedRead<T> = { key: string; value: T };

/** Stable key for a set of read params. Undefined and empty values drop out, so equal filters give equal keys. */
export function readKey(params: Record<string, unknown>): string {
  const clean: Record<string, unknown> = {};
  for (const k of Object.keys(params).sort()) {
    const v = params[k];
    if (v === undefined || v === null || v === "") continue;
    clean[k] = v;
  }
  return JSON.stringify(clean);
}

/** The stored value when it was read for `key`, else null (the caller shows Loading or its error). */
export function readFor<T>(stored: KeyedRead<T> | null, key: string): T | null {
  return stored && stored.key === key ? stored.value : null;
}

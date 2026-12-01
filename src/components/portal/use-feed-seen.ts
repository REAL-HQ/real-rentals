import { useCallback, useEffect, useState } from "react";
import { feedSeenKey, readSeen, writeSeen, type PortalFeedKind } from "@/lib/portal-topbar";

const EVENT = "portal-feed-seen";

/**
 * "Last opened" time for the bell or the inbox, kept in this browser (like the
 * back office bell). Every bar and page reading the same list stays in step.
 * Never written to the server.
 */
export function useFeedSeen(portal: "partner" | "driver", feed: PortalFeedKind, id: string): [number, () => void] {
  const key = feedSeenKey(portal, feed, id || "me");
  const [seenAt, setSeenAt] = useState(() => readSeen(typeof window === "undefined" ? null : window.localStorage, key));
  useEffect(() => {
    setSeenAt(readSeen(typeof window === "undefined" ? null : window.localStorage, key));
    const sync = (e: Event) => {
      if ((e as CustomEvent<string>).detail === key) setSeenAt(readSeen(window.localStorage, key));
    };
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [key]);
  const mark = useCallback(() => {
    const now = Date.now();
    writeSeen(typeof window === "undefined" ? null : window.localStorage, key, now);
    setSeenAt(now);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
  }, [key]);
  return [seenAt, mark];
}

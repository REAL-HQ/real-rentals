import { useEffect, useState } from "react";
import { etToday } from "@/lib/money-rules";

/** Today's Eastern Time date (YYYY-MM-DD). The money day: periods like This Month start from it. */
export function easternDay(now: Date = new Date()): string {
  return etToday(now);
}

/**
 * The Eastern Time day, kept current while the page stays open. Re-checked every
 * `pollMs`, and right away when the tab comes back into view or gets focus, so a
 * page opened on Nov 30 moves to December at midnight ET instead of holding
 * November numbers under a "This Month" label (Dolmar t909u, Dec 1 2026).
 */
export function useEasternDay(pollMs = 30_000): string {
  const [day, setDay] = useState(() => easternDay());
  useEffect(() => {
    const check = () => setDay((prev) => {
      const next = easternDay();
      return next && next !== prev ? next : prev;
    });
    const onVisible = () => { if (document.visibilityState !== "hidden") check(); };
    const timer = window.setInterval(check, pollMs);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisible);
    check();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollMs]);
  return day;
}

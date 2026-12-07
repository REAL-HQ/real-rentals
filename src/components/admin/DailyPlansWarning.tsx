import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { checkDailyRentPlans } from "@/lib/daily-rent-plans.functions";
import { useInvalidateLedger } from "@/lib/ledger-refresh";
import { STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";

export const DAILY_PLANS_WARNING_TEXT = "Daily rent plans couldn't load, so amounts on this page may assume weekly billing.";

/** Presentational banner; renders nothing when ok. */
export function DailyPlansWarningView({ ok, onRetry, retrying }: { ok: boolean; onRetry: () => void; retrying?: boolean }) {
  if (ok) return null;
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      style={{ background: STATUS_TINT.yellow, color: STATUS_TEXT.yellow, borderColor: STATUS_TINT.yellow }}
    >
      <span className="min-w-0">{DAILY_PLANS_WARNING_TEXT}</span>
      <button type="button" onClick={onRetry} disabled={retrying} className="font-medium underline underline-offset-2 disabled:opacity-60">
        Retry
      </button>
    </div>
  );
}

export function DailyPlansWarning() {
  const check = useServerFn(checkDailyRentPlans);
  const invalidateLedger = useInvalidateLedger();
  const q = useQuery({ queryKey: ["daily-rent-plans-check"], queryFn: () => check(), staleTime: 60_000, retry: false });
  const ok = q.data ? q.data.ok : true;
  return (
    <DailyPlansWarningView
      ok={ok}
      retrying={q.isFetching}
      onRetry={() => { void q.refetch().then(() => invalidateLedger()); }}
    />
  );
}
